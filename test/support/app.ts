import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import type { MailMessage } from '../../src/mail/templates.js';
import { MailService } from '../../src/mail/mail.service.js';
import { DokuClient } from '../../src/payments/doku.client.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';

/** Semua data uji memakai penanda ini supaya bisa dibersihkan tanpa menyentuh data lain. */
export const TAG = `e2e${randomBytes(3).toString('hex')}`;
export const email = (name: string) => `${name}.${TAG}@e2e.test`;
export const slug = (name: string) => `${TAG}-${name}`;

export interface TestApp {
  app: NestExpressApplication;
  /** Klien HTTP; tiap request memakai IP acak (X-Forwarded-For) agar rate limit per IP antar-tes tidak saling memengaruhi. */
  http: () => HttpClient;
  prisma: PrismaService;
  /** Email yang "terkirim" selama tes */
  mails: { to: string; msg: MailMessage }[];
  /** Panggilan checkout ke DOKU (dipalsukan) */
  dokuCheckouts: { invoiceNumber: string; amount: number; methods?: string[]; dueMinutes: number }[];
  close: () => Promise<void>;
}

/** Aplikasi lengkap (pipeline sama dengan produksi), dengan email & DOKU dipalsukan. */
export async function createTestApp(): Promise<TestApp> {
  const mails: TestApp['mails'] = [];
  const dokuCheckouts: TestApp['dokuCheckouts'] = [];
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true, logger: ['error'] });
  configureApp(app);
  await app.init();

  const mail = app.get(MailService);
  mail.send = async (to: string, msg: MailMessage) => (mails.push({ to, msg }), true);
  const doku = app.get(DokuClient);
  doku.createCheckout = async (i) => {
    dokuCheckouts.push({ invoiceNumber: i.invoiceNumber, amount: i.amount, methods: i.methods, dueMinutes: i.dueMinutes });
    return { url: `https://doku.test/pay/${i.invoiceNumber}`, tokenId: `tok-${i.invoiceNumber}`, raw: { ok: true } };
  };

  const server = app.getHttpServer();
  return { app, http: () => withRandomIp(request(server)), prisma: app.get(PrismaService), mails, dokuCheckouts, close: () => app.close() };
}

type Agent = ReturnType<typeof request>;
type HttpClient = Pick<Agent, 'get' | 'post' | 'put' | 'patch' | 'delete' | 'options' | 'head'>;
const randomIp = () => `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 254) + 1).join('.')}`;

/** IP acak sebagai bawaan; tes yang menguji rate limit boleh menimpanya dengan .set('X-Forwarded-For', …). */
function withRandomIp(agent: Agent): HttpClient {
  const wrap = (m: keyof HttpClient) => (url: string) => agent[m](url).set('X-Forwarded-For', randomIp());
  return { get: wrap('get'), post: wrap('post'), put: wrap('put'), patch: wrap('patch'), delete: wrap('delete'), options: wrap('options'), head: wrap('head') };
}

// ───────── Data uji ─────────
/** Password uji dibuat acak per run (tidak ada password tertulis di repo). */
/** Acak per run dan memenuhi aturan password (karakter berulang dirapatkan; huruf tetap "Qkx" menjamin ≥ 3 huruf). */
export const randomPassword = () => `${randomBytes(12).toString('hex').replace(/(.)\1+/g, '$1')}-Qk${randomBytes(2).readUInt16BE() % 10}x`;
export const PASSWORD = randomPassword();

/**
 * Akun hanya bisa masuk bila punya minimal satu kelas, jadi USER diberi satu kelas lain (di luar kelas yang diuji).
 * `withClass: false` → akun tanpa pembelian.
 */
export async function createUser(t: TestApp, name: string, role: 'USER' | 'SUPERADMIN' = 'USER', { withClass = true } = {}) {
  const user = await t.prisma.user.create({ data: { email: email(name), name, role, passwordHash: await argon2.hash(PASSWORD) } });
  if (withClass && role === 'USER') {
    const other = await t.prisma.product.upsert({ where: { slug: slug('kelas-lain') }, update: {}, create: { slug: slug('kelas-lain'), title: 'Kelas lain' } });
    await enroll(t, user.id, other.id);
  }
  return user;
}

/** Login → access token + cookie refresh (header Set-Cookie). */
export async function login(t: TestApp, userEmail: string, password = PASSWORD) {
  const res = await t.http().post('/api/auth/login').send({ email: userEmail, password }).expect(200);
  const cookie = (res.headers['set-cookie'] as unknown as string[] | undefined)?.find((c) => c.startsWith('refresh_token='));
  return { token: res.body.accessToken as string, cookie: cookie?.split(';')[0] ?? '' };
}

/** Kelas uji: 2 paket (dasar tier 1, pro tier 2), modul 1 (preview, dasar, lanjut→prasyarat dasar, draf), modul 2 khusus Pro. */
export async function createCourse(t: TestApp, name = 'kelas') {
  const product = await t.prisma.product.create({
    data: {
      slug: slug(name), title: `Kelas ${name}`, isPublished: true,
      plans: { create: [{ code: 'dasar', name: 'Dasar', tier: 1, price: 100_000 }, { code: 'pro', name: 'Pro', tier: 2, price: 250_000 }] },
    },
  });
  const m1 = await t.prisma.module.create({ data: { productId: product.id, title: 'Bab 1', position: 1, isPublished: true } });
  const m2 = await t.prisma.module.create({ data: { productId: product.id, title: 'Bab Pro', position: 2, minTier: 2, isPublished: true } });
  const mk = (moduleId: string, s: string, position: number, extra: Record<string, unknown> = {}) =>
    t.prisma.lesson.create({ data: { moduleId, slug: s, title: s, position, isPublished: true, ...extra } });
  const preview = await mk(m1.id, 'preview', 1, { isPreview: true });
  const dasar = await mk(m1.id, 'dasar', 2, { blocks: { create: [{ position: 1, type: 'MARKDOWN', content: { text: `RAHASIA-${TAG}` } }] } });
  const lanjut = await mk(m1.id, 'lanjut', 3, { unlockAfterLessonId: dasar.id });
  const draf = await mk(m1.id, 'draf', 4, { isPublished: false });
  const pro = await mk(m2.id, 'pro', 1);
  return { product, lessons: { preview, dasar, lanjut, draf, pro } };
}

export function enroll(t: TestApp, userId: string, productId: string, planCode = 'dasar', tier = 1) {
  return t.prisma.enrollment.create({ data: { userId, productId, planCode, tier } });
}

/** Notifikasi DOKU bertanda tangan valid (algoritma non-SNAP: HMAC-SHA256 atas komponen header + Digest). */
export function dokuNotify(t: TestApp, body: object, opts: { secret?: string; requestId?: string } = {}) {
  const raw = JSON.stringify(body);
  const requestId = opts.requestId ?? randomBytes(8).toString('hex');
  const ts = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const digest = createHash('sha256').update(raw).digest('base64');
  const component = `Client-Id:E2E-CLIENT\nRequest-Id:${requestId}\nRequest-Timestamp:${ts}\nRequest-Target:/api/payments/doku/notify\nDigest:${digest}`;
  const signature = 'HMACSHA256=' + createHmac('sha256', opts.secret ?? 'e2e-secret').update(component).digest('base64');
  return t.http().post('/api/payments/doku/notify')
    .set({ 'Content-Type': 'application/json', 'Client-Id': 'E2E-CLIENT', 'Request-Id': requestId, 'Request-Timestamp': ts, Signature: signature })
    .send(raw);
}

/** User yang emailnya akan berubah (mis. dianonimkan) — dicatat agar tetap ikut dibersihkan. */
const trackedUserIds = new Set<string>();
export const trackUser = (id: string) => trackedUserIds.add(id);

/** Hapus semua data uji milik run ini. */
export async function cleanup(t: TestApp) {
  const p = t.prisma;
  // Pembayaran komisi menahan akun afiliasi (Restrict): hapus dulu
  await p.affiliatePayout.deleteMany({ where: { affiliate: { email: { contains: TAG } } } });
  await p.user.deleteMany({ where: { id: { in: [...trackedUserIds] } } });
  await p.order.deleteMany({ where: { OR: [{ buyerEmail: { endsWith: `${TAG}@e2e.test` } }, { items: { some: { product: { slug: { startsWith: TAG } } } } }, { items: { some: { otherProduct: { slug: { startsWith: TAG } } } } }] } });
  await p.user.deleteMany({ where: { email: { contains: TAG } } });
  await p.coupon.deleteMany({ where: { code: { startsWith: TAG.toUpperCase() } } });
  await p.bundle.deleteMany({ where: { slug: { startsWith: TAG } } });
  await p.otherProduct.deleteMany({ where: { slug: { startsWith: TAG } } });
  await p.mediaAsset.deleteMany({ where: { ref: { startsWith: TAG } } });
  await p.product.deleteMany({ where: { slug: { startsWith: TAG } } });
  await p.loginThrottle.deleteMany({ where: { key: { contains: TAG } } });
}
