/**
 * Data dummy untuk SETIAP tabel, dengan variasi yang menunjukkan bentuk data sebenarnya (semua status order,
 * beberapa percobaan bayar, refund, kupon persen/tetap/kedaluwarsa, kelas draf, progres belajar, sesi, token,
 * audit log, kunci login). Untuk frontend memahami skema dan mengisi halaman member maupun admin.
 *   npm run seed:dummy
 * Semua data diberi penanda (email @dummy.local, slug dummy-*, kupon DUMMY*, invoice INVDUMMY*) sehingga aman
 * dijalankan ulang: data dummy lama dihapus lalu dibuat ulang; data lain tidak disentuh. Menolak berjalan di produksi.
 * Data pribadi dienkripsi seperti di aplikasi (nomor HP, IP & perangkat sesi, respons/notifikasi DOKU).
 */
import 'dotenv/config';
import { createHash, randomBytes } from 'node:crypto';
import * as argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { encryptField, encryptJson } from '../src/common/field-crypto.js';
import { Prisma, PrismaClient } from '../src/generated/prisma/client.js';
import { sealedPayload } from '../src/payments/webhook-payload.js';
import { r2Configured, sampleJpeg, samplePdf, sampleVideo, sampleZip, uploadToR2 } from './seed-r2.js';

if (process.env.NODE_ENV === 'production') throw new Error('seed:dummy tidak boleh dijalankan di produksi.');

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const DOMAIN = '@dummy.local';
const PASSWORD = process.env.DUMMY_PASSWORD || `Dummy-${randomBytes(6).toString('hex')}7`;
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const DAY = 86_400_000;
const ago = (days: number, hours = 0) => new Date(Date.now() - days * DAY - hours * 3_600_000);
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
let invoiceSeq = 0;
const invoice = () => `INVDUMMY${String(++invoiceSeq).padStart(4, '0')}${randomBytes(3).toString('hex').toUpperCase()}`;

// ── Bersihkan data dummy lama (urutan mengikuti foreign key) ──
await prisma.order.deleteMany({ where: { buyerEmail: { endsWith: DOMAIN } } }); // item, payment, refund ikut
await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } }); // sesi, token, progres, akses ikut
await prisma.bundle.deleteMany({ where: { slug: { startsWith: 'dummy-' } } });
await prisma.product.deleteMany({ where: { slug: { startsWith: 'dummy-' } } }); // modul, lesson, perpustakaan ikut
await prisma.mediaAsset.deleteMany({ where: { ref: { startsWith: 'dummy/' } } });
await prisma.mediaAsset.deleteMany({ where: { provider: 'YOUTUBE', filename: 'dummy' } });
await prisma.coupon.deleteMany({ where: { code: { startsWith: 'DUMMY' } } });
await prisma.paymentWebhookEvent.deleteMany({ where: { eventKey: { contains: 'dummy-' } } }); // termasuk 'invalid:dummy-…'
await prisma.$executeRaw`DELETE FROM "AuditLog" WHERE meta->>'seed' = 'dummy'`;
await prisma.loginThrottle.deleteMany({ where: { key: { endsWith: DOMAIN } } });

// ── User: semua variasi status akun ──
const passwordHash = await argon2.hash(PASSWORD);
const user = (email: string, data: Partial<Prisma.UserCreateInput> = {}) =>
  prisma.user.create({ data: { email: `${email}${DOMAIN}`, name: email, passwordHash, emailVerifiedAt: ago(20), ...data } });
const admin = await user('admin', { name: 'Admin Dummy', role: 'SUPERADMIN', lastLoginAt: ago(0, 1) });
const budi = await user('budi', { name: 'Budi Santoso', phone: encryptField('6281234500001'), lastLoginAt: ago(0, 2), createdAt: ago(25) });
const siti = await user('siti', { name: 'Siti Rahma', phone: encryptField('6281234500002'), lastLoginAt: ago(1), createdAt: ago(18) });
const andi = await user('andi', { name: 'Andi Pratama', emailVerifiedAt: null, createdAt: ago(0, 5) }); // daftar sendiri, belum verifikasi
const rina = await user('rina', { name: 'Rina Wulan', isActive: false, credentialsChangedAt: ago(3), createdAt: ago(28) }); // dinonaktifkan admin
const dewi = await user('dewi', { name: 'Dewi Lestari', createdAt: ago(40) });
const eko = await user('eko', { name: 'Eko Saputra', createdAt: ago(12) });
const affiliate = await user('affiliate', { name: 'Affiliate Dummy', role: 'AFFILIATE', createdAt: ago(30) }); // pemilik kupon DUMMY10

// ── Media: tiap provider & jenis ──
const media = (data: Prisma.MediaAssetCreateInput) => prisma.mediaAsset.create({ data });
const ytIntro = await media({ kind: 'VIDEO', provider: 'YOUTUBE', ref: '-xP4O_edpDA', filename: 'dummy', durationSec: 390 });
const bunny = await media({ kind: 'VIDEO', provider: 'BUNNY', ref: 'dummy/123456/0f8e7d6c-1111-2222-3333-444455556666', durationSec: 612 });
// File R2 sungguhan (dibuat kecil di sini & diunggah), supaya video/unduhan/gambar dummy benar-benar bisa dibuka.
// R2 belum diatur → baris tetap dibuat, tetapi link-nya tidak akan berfungsi.
const r2 = async (kind: 'VIDEO' | 'FILE' | 'IMAGE', ref: string, filename: string, mimeType: string, make: () => Promise<Buffer> | Buffer, durationSec?: number) => {
  let sizeBytes: bigint | undefined;
  if (r2Configured()) sizeBytes = BigInt(await uploadToR2(ref, mimeType, await make()));
  else console.warn(`R2 belum diatur: ${ref} hanya dicatat, file tidak diunggah.`);
  return media({ kind, provider: 'R2', ref, filename, mimeType, sizeBytes, durationSec });
};
const r2Video = await r2('VIDEO', 'dummy/video/grading.mp4', 'grading.mp4', 'video/mp4', () => sampleVideo(6), 6);
const r2File = await r2('FILE', 'dummy/file/preset-warna.zip', 'Preset Warna.zip', 'application/zip', () => sampleZip('preset-warna.txt', 'Contoh isi preset warna (data dummy).'));
const r2Pdf = await r2('FILE', 'dummy/file/cheatsheet.pdf', 'Cheatsheet Shortcut.pdf', 'application/pdf', () => samplePdf('Cheatsheet shortcut (data dummy)'));
const r2Image = await r2('IMAGE', 'dummy/image/sinematik.jpg', 'sinematik.jpg', 'image/jpeg', () => sampleJpeg());

// ── Produk 1: kelas lengkap dua paket ──
const maxPos = (await prisma.product.aggregate({ _max: { position: true } }))._max.position ?? 0;
const editing = await prisma.product.create({
  data: {
    slug: 'dummy-editing-video', position: maxPos + 1, title: 'Editing Video dengan AI (Dummy)',
    description: 'Kelas dummy lengkap: satu harga, lesson preview, prasyarat, perpustakaan.',
    coverUrl: 'https://picsum.photos/seed/dummy-editing/1200/630', compareAtPrice: 399_000, isPublished: true, createdAt: ago(35),
    plans: {
      create: [
        { code: 'kelas', name: 'Akses penuh', tier: 1, price: 299_000 },
        // Penawaran kedua di halaman jualan: harus tier sama & lebih murah dari paket reguler
        { code: 'pelajar', name: 'Paket Pelajar', tier: 1, price: 149_000 },
      ],
    },
  },
  include: { plans: true },
});
const plan = (code: string) => editing.plans.find((p) => p.code === code)!;

const m1 = await prisma.module.create({ data: { productId: editing.id, title: 'Mulai di Sini', summary: 'Gratis ditonton sebelum membeli.', position: 1, isPublished: true } });
const m2 = await prisma.module.create({ data: { productId: editing.id, title: 'Teknik Dasar', position: 2, isPublished: true } });
const m3 = await prisma.module.create({ data: { productId: editing.id, title: 'Teknik Lanjut', position: 3, isPublished: true } });
await prisma.module.create({ data: { productId: editing.id, title: 'Modul draf (hanya admin)', position: 4, isPublished: false } });

const lesson = (data: Prisma.LessonUncheckedCreateInput) => prisma.lesson.create({ data: { isPublished: true, ...data } });
const lIntro = await lesson({
  moduleId: m1.id, slug: 'selamat-datang', title: 'Selamat datang', position: 1, isPreview: true, videoAssetId: ytIntro.id,
  summary: 'Lesson preview (bisa ditonton tanpa membeli).',
  blocks: {
    create: [
      { position: 1, type: 'MARKDOWN', content: { text: '## Apa yang akan dipelajari\n\nAlur editing dengan bantuan AI, dari ide sampai unggah.' } },
      { position: 2, type: 'CALLOUT', content: { tone: 'info', text: 'Lesson ini gratis sebagai contoh isi kelas.' } },
      { position: 3, type: 'CODE', content: { language: 'text', code: 'Prompt: "Buat 5 ide video 30 detik tentang {topik}"' } },
      { position: 4, type: 'IMAGE', content: { assetId: r2Image.id, alt: 'Contoh hasil grading sinematik', caption: 'Hasil akhir' } },
      { position: 5, type: 'LINK', content: { url: 'https://example.com/panduan', label: 'Panduan lengkap' } },
    ],
  },
  resources: { create: [{ title: 'Template proyek', url: 'https://example.com/template', type: 'link', position: 0 }] },
});
const lSetup = await lesson({ moduleId: m2.id, slug: 'menyiapkan-proyek', title: 'Menyiapkan proyek', position: 1, videoAssetId: bunny.id,
  blocks: { create: [{ position: 1, type: 'MARKDOWN', content: { text: 'Siapkan folder proyek dan impor footage.' } }] },
  resources: { create: [{ title: 'Daftar pintasan keyboard', url: 'https://example.com/pintasan', type: 'pdf', position: 0 }] } });
const lCut = await lesson({ moduleId: m2.id, slug: 'potong-dan-transisi', title: 'Potong & transisi', position: 2, videoAssetId: ytIntro.id, unlockAfterLessonId: lSetup.id,
  summary: 'Terbuka setelah "Menyiapkan proyek" selesai.' });
const lText = await lesson({ moduleId: m2.id, slug: 'checklist-export', title: 'Checklist sebelum export', position: 3, type: 'TEXT', durationSec: 300,
  blocks: { create: [{ position: 1, type: 'MARKDOWN', content: { text: '1. Cek audio\n2. Cek warna\n3. Export 1080p' } }] } });
await lesson({ moduleId: m2.id, slug: 'draf', title: 'Lesson draf (hanya admin)', position: 4, isPublished: false });
const lGrade = await lesson({ moduleId: m3.id, slug: 'color-grading', title: 'Color grading otomatis', position: 1, videoAssetId: r2Video.id });

// Perpustakaan
const catIde = await prisma.promptCategory.create({ data: { productId: editing.id, name: 'Ide & naskah', position: 1 } });
const catEdit = await prisma.promptCategory.create({ data: { productId: editing.id, name: 'Editing', position: 2 } });
await prisma.prompt.createMany({
  data: [
    { categoryId: catIde.id, title: 'Ide konten 30 detik', description: 'Untuk Reels/TikTok', content: 'Buatkan 5 ide video 30 detik tentang {topik} untuk {audiens}.', position: 1, isPublished: true },
    { categoryId: catIde.id, title: 'Hook pembuka', content: 'Tulis kalimat pembuka 2 detik untuk video tentang {topik}.', position: 2, isPublished: true, lessonId: lIntro.id },
    { categoryId: catEdit.id, title: 'Daftar potongan', content: 'Dari transkrip berikut, tandai bagian yang bisa dipotong: {transkrip}', position: 1, isPublished: true, lessonId: lCut.id },
    { categoryId: catEdit.id, title: 'Grading sinematik', content: 'Sarankan pengaturan warna untuk footage {kondisi_cahaya}.', position: 2, isPublished: true, lessonId: lGrade.id },
    { categoryId: catEdit.id, title: 'Prompt draf (hanya admin)', content: 'Belum selesai.', position: 3, isPublished: false },
  ],
});
const grpAset = await prisma.downloadGroup.create({ data: { productId: editing.id, name: 'Aset', position: 1 } });
const grpPro = await prisma.downloadGroup.create({ data: { productId: editing.id, name: 'Bonus', position: 2 } });
await prisma.download.createMany({
  data: [
    { groupId: grpAset.id, assetId: r2Pdf.id, title: 'Cheatsheet shortcut', description: 'PDF 1 halaman', position: 1, isPublished: true },
    { groupId: grpPro.id, assetId: r2File.id, title: 'Preset warna', position: 1, isPublished: true },
  ],
});
const sheet = await prisma.styleSheet.create({ data: { productId: editing.id, title: 'Gaya editing populer', description: 'Resep gaya siap pakai', position: 1, isPublished: true } });
await prisma.styleEntry.createMany({
  data: [
    { sheetId: sheet.id, name: 'Vlog hangat', promptText: 'warna hangat, potongan cepat, teks besar', settings: { temperature: 12, cutPerMinute: 18 }, position: 1 },
    { sheetId: sheet.id, name: 'Sinematik', previewAssetId: r2Image.id, promptText: 'kontras rendah, letterbox', settings: { contrast: -10, letterbox: true, lut: 'Teal & Orange' }, position: 2 },
  ],
});
await prisma.styleSheet.create({ data: { productId: editing.id, title: 'Lembar gaya draf', position: 2, isPublished: false } });
const ckWatch = await prisma.checklistItem.create({ data: { productId: editing.id, label: 'Tonton lesson pembuka', position: 1, lessonId: lIntro.id } });
const ckSetup = await prisma.checklistItem.create({ data: { productId: editing.id, label: 'Siapkan footage pertama', position: 2, lessonId: lSetup.id } });
await prisma.checklistItem.create({ data: { productId: editing.id, label: 'Unggah video pertama', position: 3 } });

// ── Produk 2: satu harga, tanpa harga coret ──
const foto = await prisma.product.create({
  data: {
    slug: 'dummy-fotografi-hp', position: maxPos + 2, title: 'Fotografi dengan HP (Dummy)',
    description: 'Dari komposisi, cahaya, sampai editing foto di HP.',
    isPublished: true, createdAt: ago(30),
    plans: { create: [{ code: 'kelas', name: 'Akses penuh', tier: 1, price: 199_000 }] },
  },
  include: { plans: true },
});
const fm = await prisma.module.create({ data: { productId: foto.id, title: 'Dasar komposisi', position: 1, isPublished: true } });
await lesson({ moduleId: fm.id, slug: 'aturan-sepertiga', title: 'Aturan sepertiga', position: 1, videoAssetId: ytIntro.id, isPreview: true });
await lesson({ moduleId: fm.id, slug: 'sudut-pengambilan', title: 'Sudut pengambilan', position: 2, videoAssetId: ytIntro.id });
const fm2 = await prisma.module.create({ data: { productId: foto.id, title: 'Cahaya & warna', position: 2, isPublished: true } });
await lesson({ moduleId: fm2.id, slug: 'golden-hour', title: 'Memanfaatkan golden hour', position: 1, videoAssetId: ytIntro.id });
const fm3 = await prisma.module.create({
  data: { productId: foto.id, title: 'Editing foto lanjutan', position: 3, isPublished: true },
});
await lesson({ moduleId: fm3.id, slug: 'color-grading-hp', title: 'Color grading di HP', position: 1, videoAssetId: ytIntro.id });
await lesson({ moduleId: fm3.id, slug: 'retouch-potret', title: 'Retouch potret natural', position: 2, videoAssetId: ytIntro.id });

// ── Paket bundel promo: Editing + Fotografi, lebih hemat dari beli satuan ──
await prisma.bundle.create({
  data: {
    slug: 'dummy-kreator-lengkap', title: 'Paket Kreator Lengkap', position: 1, isActive: true,
    description: 'Editing video + fotografi. Sekali bayar, dua kelas langsung terbuka.',
    price: 349_000,
    items: { create: [{ planId: editing.plans.find((p) => p.code === 'kelas')!.id }, { planId: foto.plans.find((p) => p.code === 'kelas')!.id }] },
  },
});

// ── Produk 3: draf, belum terbit (hanya terlihat di admin) ──
await prisma.product.create({
  data: { slug: 'dummy-kelas-draf', position: maxPos + 3, title: 'Kelas Draf (Dummy)', isPublished: false,
    plans: { create: [{ code: 'dasar', name: 'Dasar', tier: 1, price: 199_000 }, { code: 'lama', name: 'Paket lama (nonaktif)', tier: 2, price: 249_000, isActive: false }] } },
});

// ── Kupon: tiap jenis & keadaan ──
await prisma.coupon.createMany({
  data: [
    { code: 'DUMMY10', type: 'PERCENT', value: 10, productId: editing.id, affiliateUserId: affiliate.id, affiliateName: 'Affiliate Dummy', commissionPercent: 15 },
    { code: 'DUMMYHEMAT', type: 'FIXED', value: 50_000, maxUses: 100, validFrom: ago(10), validUntil: later(30 * 24 * 60) },
    { code: 'DUMMYLAMA', type: 'PERCENT', value: 25, validUntil: ago(1) },
    { code: 'DUMMYOFF', type: 'FIXED', value: 20_000, isActive: false },
    { code: 'DUMMYGRATIS', type: 'PERCENT', value: 100, maxUses: 5, productId: foto.id },
  ],
});
const coupon = async (code: string) => (await prisma.coupon.findUniqueOrThrow({ where: { code } })).id;

// ── Order: semua status, termasuk ganti metode & refund ──
type Attempt = { method: string; status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'EXPIRED'; paidAt?: Date; payUrl?: boolean };
async function order(o: {
  buyer: string; name: string; phone?: string; userId?: string; product: typeof editing | typeof foto; planCode: string;
  status: 'PENDING' | 'PAID' | 'EXPIRED' | 'FAILED' | 'REFUNDED'; createdAt: Date; couponCode?: string; discount?: number;
  attempts: Attempt[]; expiresAt?: Date; viewToken?: string;
}) {
  const p = o.product.plans.find((x) => x.code === o.planCode)!;
  const discount = o.discount ?? 0;
  const total = Math.max(0, p.price - discount);
  const orderNo = invoice();
  const paid = o.attempts.find((a) => a.status === 'SUCCESS');
  const created = await prisma.order.create({
    data: {
      orderNo, userId: o.userId, buyerEmail: `${o.buyer}${DOMAIN}`, buyerName: o.name, buyerPhone: encryptField(o.phone),
      subtotal: p.price, discount, total, status: o.status, couponId: o.couponCode ? await coupon(o.couponCode) : undefined,
      paidAt: paid?.paidAt, expiresAt: o.expiresAt ?? new Date(o.createdAt.getTime() + 60 * 60_000),
      viewTokenHash: o.viewToken ? sha256(o.viewToken) : undefined, createdAt: o.createdAt,
      items: { create: { productId: o.product.id, planId: p.id, planCode: p.code, tier: p.tier, unitPrice: p.price } },
      payments: {
        create: o.attempts.map((a, i) => ({
          invoiceNo: i === 0 ? orderNo : `${orderNo}M${i}`, amount: total, method: a.method, status: a.status, paidAt: a.paidAt,
          expiresAt: o.expiresAt ?? new Date(o.createdAt.getTime() + 60 * 60_000), createdAt: new Date(o.createdAt.getTime() + i * 5 * 60_000),
          payUrl: a.payUrl === false || a.method === 'FREE' ? null : `https://staging.doku.com/checkout-link-v2/dummy${randomBytes(8).toString('hex')}`,
          providerRef: a.method === 'FREE' ? null : `tok-dummy-${randomBytes(4).toString('hex')}`,
          rawResponse: a.method === 'FREE' ? undefined : encryptJson({ message: ['SUCCESS'], response: { order: { invoice_number: i === 0 ? orderNo : `${orderNo}M${i}` } } }),
        })),
      },
    },
    include: { payments: true },
  });
  return { ...created, plan: p };
}

const oBudiPro = await order({ buyer: 'budi', name: 'Budi Santoso', phone: '6281234500001', userId: budi.id, product: editing, planCode: 'kelas', status: 'PAID',
  createdAt: ago(20), attempts: [{ method: 'VIRTUAL_ACCOUNT_BCA', status: 'SUCCESS', paidAt: new Date(ago(20).getTime() + 15 * 60_000) }] });
const oSiti = await order({ buyer: 'siti', name: 'Siti Rahma', userId: siti.id, product: editing, planCode: 'kelas', status: 'PAID', couponCode: 'DUMMY10', discount: 29_900,
  createdAt: ago(9), attempts: [{ method: 'EMONEY_OVO', status: 'SUCCESS', paidAt: new Date(ago(9).getTime() + 3 * 60_000) }] });
// Pembeli ganti metode: VA BCA ditinggal (EXPIRED), bayar lewat VA BRI
const oBudiFoto = await order({ buyer: 'budi', name: 'Budi Santoso', userId: budi.id, product: foto, planCode: 'kelas', status: 'PAID', createdAt: ago(4),
  attempts: [{ method: 'VIRTUAL_ACCOUNT_BCA', status: 'EXPIRED' }, { method: 'VIRTUAL_ACCOUNT_BRI', status: 'SUCCESS', paidAt: new Date(ago(4).getTime() + 20 * 60_000) }] });
const oDewiFree = await order({ buyer: 'dewi', name: 'Dewi Lestari', userId: dewi.id, product: foto, planCode: 'kelas', status: 'PAID', couponCode: 'DUMMYGRATIS', discount: 199_000,
  createdAt: ago(15), attempts: [{ method: 'FREE', status: 'SUCCESS', paidAt: ago(15) }] });
const oEko = await order({ buyer: 'eko', name: 'Eko Saputra', userId: eko.id, product: editing, planCode: 'kelas', status: 'REFUNDED', createdAt: ago(11),
  attempts: [{ method: 'ONLINE_TO_OFFLINE_ALFA', status: 'SUCCESS', paidAt: new Date(ago(11).getTime() + 2 * 3_600_000) }] });
// Tamu (belum punya akun) — masih menunggu bayar; bisa dibuka di halaman bayar dengan token di bawah
const guestToken = randomBytes(24).toString('base64url');
const oGuest = await order({ buyer: 'tamu', name: 'Pembeli Tamu', phone: '6281234500009', product: editing, planCode: 'kelas', status: 'PENDING', createdAt: ago(0, 0.25),
  expiresAt: later(45), viewToken: guestToken, attempts: [{ method: 'VIRTUAL_ACCOUNT_BRI', status: 'PENDING' }] });
// Menunggu bayar setelah ganti metode (dua percobaan masih terbuka; yang terbaru dipakai halaman bayar)
const changeToken = randomBytes(24).toString('base64url');
const oChange = await order({ buyer: 'ganti-metode', name: 'Pembeli Ganti Metode', product: editing, planCode: 'kelas', status: 'PENDING', createdAt: ago(0, 0.2),
  expiresAt: later(48), viewToken: changeToken, attempts: [{ method: 'VIRTUAL_ACCOUNT_BCA', status: 'PENDING' }, { method: 'EMONEY_DANA', status: 'PENDING' }] });
await order({ buyer: 'kedaluwarsa', name: 'Pembeli Kedaluwarsa', product: editing, planCode: 'kelas', status: 'EXPIRED', createdAt: ago(6),
  attempts: [{ method: 'VIRTUAL_ACCOUNT_BNI', status: 'EXPIRED' }] });
await order({ buyer: 'gagal', name: 'Pembeli Gagal', product: foto, planCode: 'kelas', status: 'FAILED', createdAt: ago(2),
  attempts: [{ method: 'CREDIT_CARD', status: 'FAILED', payUrl: false }] }); // DOKU menolak saat membuat halaman bayar
// Andi (belum verifikasi email) membeli sebagai tamu dengan email akunnya: tidak terlihat di akunnya sampai verifikasi
await order({ buyer: 'andi', name: 'Andi Pratama', product: foto, planCode: 'kelas', status: 'PENDING', createdAt: ago(0, 0.5), expiresAt: later(30),
  attempts: [{ method: 'VIRTUAL_ACCOUNT_BANK_MANDIRI', status: 'PENDING' }] });
// Order lunas lain untuk statistik harian (tersebar 30 hari)
for (const [i, days] of [27, 24, 21, 17, 13, 8, 5, 3, 1].entries()) {
  await order({ buyer: `pembeli${i + 1}`, name: `Pembeli ${i + 1}`, product: i % 4 === 3 ? foto : editing, planCode: 'kelas', status: 'PAID',
    createdAt: ago(days, i), attempts: [{ method: ['VIRTUAL_ACCOUNT_BCA', 'EMONEY_SHOPEE_PAY', 'VIRTUAL_ACCOUNT_BANK_MANDIRI', 'ONLINE_TO_OFFLINE_INDOMARET'][i % 4], status: 'SUCCESS', paidAt: ago(days, i - 0.5) }] });
}

// Refund sebagian untuk order Eko
await prisma.refund.create({ data: { orderId: oEko.id, amount: 100_000, reason: 'Pembeli salah pilih kelas (dummy)', actorId: admin.id, createdAt: ago(10) } });

// ── Akses kelas: tiap status ──
await prisma.enrollment.createMany({
  data: [
    { userId: budi.id, productId: editing.id, planCode: 'kelas', tier: 1, orderId: oBudiPro.id, grantedAt: oBudiPro.paidAt! },
    { userId: budi.id, productId: foto.id, planCode: 'kelas', tier: 1, orderId: oBudiFoto.id, grantedAt: oBudiFoto.paidAt! },
    { userId: siti.id, productId: editing.id, planCode: 'kelas', tier: 1, orderId: oSiti.id, grantedAt: oSiti.paidAt! },
    { userId: dewi.id, productId: foto.id, planCode: 'kelas', tier: 1, orderId: oDewiFree.id, status: 'EXPIRED', grantedAt: ago(15), expiresAt: ago(1) },
    { userId: eko.id, productId: editing.id, planCode: 'kelas', tier: 1, orderId: oEko.id, status: 'REVOKED', grantedAt: ago(11) },
    { userId: rina.id, productId: editing.id, planCode: 'kelas', tier: 1, grantedAt: ago(27) }, // diberikan admin (tanpa order); akunnya dinonaktifkan
  ],
});

// ── Progres belajar ──
await prisma.lessonProgress.createMany({
  data: [
    { userId: budi.id, lessonId: lIntro.id, lastPositionSec: 390, completedAt: ago(19) },
    { userId: budi.id, lessonId: lSetup.id, lastPositionSec: 612, completedAt: ago(18) },
    { userId: budi.id, lessonId: lCut.id, lastPositionSec: 210 }, // sedang ditonton
    { userId: budi.id, lessonId: lGrade.id, lastPositionSec: 95 },
    { userId: siti.id, lessonId: lIntro.id, lastPositionSec: 390, completedAt: ago(8) },
    { userId: siti.id, lessonId: lText.id, lastPositionSec: 0, completedAt: ago(7) },
  ],
});
await prisma.checklistProgress.createMany({
  data: [{ userId: budi.id, itemId: ckWatch.id, doneAt: ago(19) }, { userId: budi.id, itemId: ckSetup.id, doneAt: ago(18) }, { userId: siti.id, itemId: ckWatch.id, doneAt: ago(8) }],
});

// ── Sesi login: aktif, dicabut (logout), dirotasi, kedaluwarsa ──
const session = (userId: string, ua: string, ip: string, extra: Partial<Prisma.SessionUncheckedCreateInput> = {}) => ({
  userId, refreshTokenHash: sha256(randomBytes(32).toString('hex')), userAgent: encryptField(ua), ip: encryptField(ip), expiresAt: later(30 * 24 * 60), ...extra,
});
await prisma.session.createMany({
  data: [
    session(admin.id, 'Mozilla/5.0 (Macintosh) Chrome/131', '10.0.0.1', { createdAt: ago(0, 1) }),
    session(budi.id, 'Mozilla/5.0 (iPhone) Safari/18', '10.0.0.2', { createdAt: ago(0, 2) }),
    session(budi.id, 'Mozilla/5.0 (Windows) Firefox/133', '10.0.0.3', { createdAt: ago(5), revokedAt: ago(4) }), // logout
    session(budi.id, 'Mozilla/5.0 (iPhone) Safari/18', '10.0.0.2', { createdAt: ago(1), revokedAt: ago(0, 2), rotatedAt: ago(0, 2) }), // dirotasi saat refresh
    session(siti.id, 'Mozilla/5.0 (Android) Chrome/131', '10.0.0.4', { createdAt: ago(1) }),
    session(dewi.id, 'Mozilla/5.0 (Android) Chrome/120', '10.0.0.5', { createdAt: ago(40), expiresAt: ago(10) }), // kedaluwarsa
  ],
});

// ── Token email: verifikasi tertunda, reset terpakai, reset kedaluwarsa ──
await prisma.userToken.createMany({
  data: [
    { userId: andi.id, purpose: 'EMAIL_VERIFICATION', tokenHash: sha256(randomBytes(32).toString('hex')), expiresAt: later(23 * 60) },
    { userId: siti.id, purpose: 'PASSWORD_RESET', tokenHash: sha256(randomBytes(32).toString('hex')), expiresAt: ago(2), usedAt: ago(3), createdAt: ago(3) },
    { userId: budi.id, purpose: 'PASSWORD_RESET', tokenHash: sha256(randomBytes(32).toString('hex')), expiresAt: ago(5), createdAt: ago(6) },
  ],
});

// ── Notifikasi DOKU: sukses, gagal (diabaikan), signature salah ──
const notif = (orderNo: string, amount: number, status: string, channel: string) =>
  ({ order: { invoice_number: orderNo, amount }, transaction: { status, date: new Date().toISOString() }, channel: { id: channel }, customer: { name: 'Dummy', phone: '628123' } });
await prisma.paymentWebhookEvent.createMany({
  data: [
    { eventKey: 'dummy-1', payload: sealedPayload(notif(oBudiPro.orderNo, oBudiPro.total, 'SUCCESS', 'VIRTUAL_ACCOUNT_BCA')), signatureValid: true, processedAt: oBudiPro.paidAt, createdAt: oBudiPro.paidAt! },
    { eventKey: 'dummy-2', payload: sealedPayload(notif(oSiti.orderNo, oSiti.total, 'SUCCESS', 'EMONEY_OVO')), signatureValid: true, processedAt: oSiti.paidAt, createdAt: oSiti.paidAt! },
    { eventKey: 'dummy-3', payload: sealedPayload(notif(oChange.orderNo, oChange.total, 'FAILED', 'EMONEY_DANA')), signatureValid: true, processedAt: ago(0, 0.1) },
    { eventKey: 'invalid:dummy-4', payload: sealedPayload(notif(oGuest.orderNo, 1, 'SUCCESS', 'VIRTUAL_ACCOUNT_BRI')), signatureValid: false },
  ],
});

// ── Audit log aksi admin ──
const audit = (action: string, targetType: string, targetId: string, meta: object, createdAt: Date) =>
  ({ actorId: admin.id, action, targetType, targetId, meta: { ...meta, seed: 'dummy' }, createdAt });
await prisma.auditLog.createMany({
  data: [
    audit('product.create', 'Product', editing.id, { slug: editing.slug }, ago(35)),
    audit('product.reorder', 'Product', 'catalog', {}, ago(30)),
    audit('enrollment.grant', 'Enrollment', rina.id, { productId: editing.id, planCode: 'kelas' }, ago(27)),
    audit('order.refund', 'Order', oEko.id, { amount: 100_000, reason: 'Pembeli salah pilih kelas (dummy)' }, ago(10)),
    audit('user.update', 'User', rina.id, { changes: { isActive: false } }, ago(3)),
    audit('media.upload', 'MediaAsset', r2Video.id, { key: r2Video.ref, sizeBytes: 48_000_000 }, ago(33)),
  ],
});

// ── Kunci login: akun terkunci & email tak terdaftar dengan percobaan gagal ──
await prisma.loginThrottle.createMany({
  data: [
    { key: `rina${DOMAIN}`, failures: 5, windowStart: ago(0, 0.1), lockedUntil: later(14) },
    { key: `tidak-terdaftar${DOMAIN}`, failures: 2, windowStart: ago(0, 0.05) },
  ],
});

const app = (process.env.FRONTEND_URL ?? 'http://localhost:5173').split(',')[0].trim().replace(/\/$/, '');
console.log(`Data dummy siap. Password semua akun: ${PASSWORD}`);
console.log(`Akun: admin (SUPERADMIN), affiliate (AFFILIATE, pemilik kupon DUMMY10), budi (Editing + Fotografi), siti (Editing, kupon), andi (belum verifikasi), rina (nonaktif & terkunci), dewi (akses kedaluwarsa), eko (refund) — semua ${DOMAIN}`);
console.log(`Halaman bayar tamu: ${app}/checkout/pay/${oGuest.orderNo}?token=${guestToken}`);
console.log(`Halaman bayar ganti metode: ${app}/checkout/pay/${oChange.orderNo}?token=${changeToken}`);
console.log('Kupon: DUMMY10 (10%, kelas editing), DUMMYHEMAT (Rp50.000), DUMMYGRATIS (100%, fotografi), DUMMYLAMA (kedaluwarsa), DUMMYOFF (nonaktif)');
await prisma.$disconnect();
