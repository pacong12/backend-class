import type { ConfigService } from '@nestjs/config';

export type PaymentMethodGroup = 'VA' | 'QRIS' | 'EWALLET' | 'RETAIL' | 'CARD';
export type PaymentMethod = { code: string; group: PaymentMethodGroup; name: string };

/**
 * Metode yang bisa dipilih pembeli di halaman checkout kita. Pembeli memilih di sini, lalu diarahkan ke
 * halaman DOKU yang langsung membuka metode itu (Checkout dengan satu payment_method_types).
 * Urutan = urutan tampil. Kode = kode DOKU (lihat doku-methods.ts).
 */
export const PAYMENT_METHOD_CATALOG: readonly PaymentMethod[] = [
  { code: 'VIRTUAL_ACCOUNT_BCA', group: 'VA', name: 'BCA Virtual Account' },
  { code: 'VIRTUAL_ACCOUNT_BANK_MANDIRI', group: 'VA', name: 'Mandiri Virtual Account' },
  { code: 'VIRTUAL_ACCOUNT_BRI', group: 'VA', name: 'BRI Virtual Account' },
  { code: 'VIRTUAL_ACCOUNT_BNI', group: 'VA', name: 'BNI Virtual Account' },
  { code: 'VIRTUAL_ACCOUNT_BANK_PERMATA', group: 'VA', name: 'Permata Virtual Account' },
  { code: 'VIRTUAL_ACCOUNT_BANK_CIMB', group: 'VA', name: 'CIMB Niaga Virtual Account' },
  { code: 'VIRTUAL_ACCOUNT_BANK_SYARIAH_MANDIRI', group: 'VA', name: 'BSI Virtual Account' },
  { code: 'VIRTUAL_ACCOUNT_DOKU', group: 'VA', name: 'DOKU Virtual Account' },
  { code: 'QRIS', group: 'QRIS', name: 'QRIS' },
  { code: 'EMONEY_OVO', group: 'EWALLET', name: 'OVO' },
  { code: 'EMONEY_SHOPEE_PAY', group: 'EWALLET', name: 'ShopeePay' },
  { code: 'EMONEY_DANA', group: 'EWALLET', name: 'DANA' },
  { code: 'EMONEY_LINKAJA', group: 'EWALLET', name: 'LinkAja' },
  { code: 'ONLINE_TO_OFFLINE_ALFA', group: 'RETAIL', name: 'Alfamart' },
  { code: 'ONLINE_TO_OFFLINE_INDOMARET', group: 'RETAIL', name: 'Indomaret' },
  { code: 'CREDIT_CARD', group: 'CARD', name: 'Kartu Kredit / Debit' },
];

/** QRIS belum aktif di akun DOKU saat ini; aktifkan lewat DOKU_PAYMENT_METHODS setelah kredensial QRIS terpasang. */
const DEFAULT_DISABLED = new Set(['QRIS']);

/**
 * Metode yang ditawarkan. DOKU_PAYMENT_METHODS (kode dipisah koma) memilih & mengurutkan dari katalog;
 * kosong = semua katalog kecuali QRIS. Kode di luar katalog diabaikan.
 */
export function enabledPaymentMethods(config: ConfigService): PaymentMethod[] {
  const raw = (config.get<string>('DOKU_PAYMENT_METHODS') ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  if (!raw.length) return PAYMENT_METHOD_CATALOG.filter((m) => !DEFAULT_DISABLED.has(m.code));
  return raw.map((c) => PAYMENT_METHOD_CATALOG.find((m) => m.code === c)).filter((m): m is PaymentMethod => !!m);
}
