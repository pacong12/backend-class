/**
 * Mengenkripsi data pribadi yang tersimpan sebelum enkripsi diaktifkan, dan mengenkripsi ulang data
 * yang masih memakai kunci lama (rotasi kunci). Aman dijalankan berulang kali; hanya baris yang perlu
 * yang diubah.
 *   npm run data:encrypt            → jalankan
 *   npm run data:encrypt -- --dry   → hitung saja, tanpa mengubah
 * Setelah selesai tanpa sisa, kunci lama boleh dihapus dari DATA_ENCRYPTION_KEYS_OLD.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { needsEncryption, reencryptField, reencryptJson } from '../src/common/field-crypto.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { openPayload, payloadNeedsSealing, sealedPayload } from '../src/payments/webhook-payload.js';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const dry = process.argv.includes('--dry');
const BATCH = 500;

/** Menelusuri tabel per halaman (urut id) dan memperbarui baris yang perlu. */
async function each<T extends { id: string }>(name: string, page: (cursor?: string) => Promise<T[]>, fix: (row: T) => Promise<boolean>) {
  let cursor: string | undefined;
  let changed = 0;
  for (;;) {
    const rows = await page(cursor);
    for (const r of rows) if (await fix(r)) changed++;
    if (rows.length < BATCH) break;
    cursor = rows.at(-1)!.id;
  }
  console.log(`${name}: ${changed} baris ${dry ? 'perlu dienkripsi' : 'dienkripsi'}`);
  return changed;
}
const pageArgs = (cursor?: string) => ({ take: BATCH, orderBy: { id: 'asc' as const }, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}) });
const write = async (fn: () => Promise<unknown>) => (dry ? true : (await fn(), true));

let total = 0;
total += await each('User.phone', (c) => prisma.user.findMany({ ...pageArgs(c), where: { phone: { not: null } }, select: { id: true, phone: true } }), (u) =>
  needsEncryption(u.phone) ? write(() => prisma.user.update({ where: { id: u.id }, data: { phone: reencryptField(u.phone) } })) : Promise.resolve(false));
total += await each('Order.buyerPhone', (c) => prisma.order.findMany({ ...pageArgs(c), where: { buyerPhone: { not: null } }, select: { id: true, buyerPhone: true } }), (o) =>
  needsEncryption(o.buyerPhone) ? write(() => prisma.order.update({ where: { id: o.id }, data: { buyerPhone: reencryptField(o.buyerPhone) } })) : Promise.resolve(false));
total += await each('Session.ip/userAgent', (c) => prisma.session.findMany({ ...pageArgs(c), select: { id: true, ip: true, userAgent: true } }), (s) =>
  needsEncryption(s.ip) || needsEncryption(s.userAgent)
    ? write(() => prisma.session.update({ where: { id: s.id }, data: { ip: reencryptField(s.ip), userAgent: reencryptField(s.userAgent) } }))
    : Promise.resolve(false));
total += await each('Payment.rawResponse', (c) => prisma.payment.findMany({ ...pageArgs(c), select: { id: true, rawResponse: true } }), (p) =>
  p.rawResponse != null && needsEncryption(p.rawResponse) || (p.rawResponse != null && typeof p.rawResponse === 'object')
    ? write(() => prisma.payment.update({ where: { id: p.id }, data: { rawResponse: reencryptJson(p.rawResponse) } }))
    : Promise.resolve(false));
total += await each('PaymentWebhookEvent.payload', (c) => prisma.paymentWebhookEvent.findMany({ ...pageArgs(c), select: { id: true, payload: true } }), (e) =>
  payloadNeedsSealing(e.payload)
    ? write(() => prisma.paymentWebhookEvent.update({ where: { id: e.id }, data: { payload: sealedPayload(openPayload(e.payload)) } }))
    : Promise.resolve(false));

console.log(dry ? `Total ${total} baris perlu dienkripsi (mode --dry, tidak ada yang diubah).` : `Selesai: ${total} baris dienkripsi.`);
await prisma.$disconnect();
