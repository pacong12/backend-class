import { decryptJson, encryptField, isEncrypted, needsEncryption } from '../common/field-crypto.js';

type Sealed = { order: { invoice_number: string | null }; enc: string };

/**
 * Isi notifikasi DOKU (memuat nama, email, HP pembeli) disimpan terenkripsi. Nomor invoice dibiarkan
 * terbaca supaya catatan milik sebuah order bisa ditemukan (mis. saat menghapus data pembeli).
 */
export function sealedPayload(payload: any): Sealed {
  return { order: { invoice_number: payload?.order?.invoice_number ?? null }, enc: encryptField(JSON.stringify(payload ?? null)) };
}

const isSealed = (v: any): v is Sealed => v && typeof v === 'object' && isEncrypted(v.enc);

/** Isi asli notifikasi (untuk dibaca admin/rekonsiliasi). Catatan lama yang belum terenkripsi dikembalikan apa adanya. */
export const openPayload = (v: unknown) => (isSealed(v) ? decryptJson(v.enc) : v);

/** Untuk skrip data:encrypt: catatan yang belum terenkripsi, atau memakai kunci lama. Catatan yang sudah dihapus (redacted) dilewati. */
export function payloadNeedsSealing(v: any) {
  if (!v || typeof v !== 'object' || v.redacted) return false;
  return isSealed(v) ? needsEncryption(v.enc) : true;
}
