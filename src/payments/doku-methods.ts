/**
 * Metode bayar yang ditawarkan di halaman DOKU Checkout: semua metode, kecuali PayLater (PEER_TO_PEER_*,
 * mis. Akulaku, Kredivo, Indodana, BRI Ceria — butuh alamat & data pembeli yang tidak dikumpulkan di sini).
 *
 * Daftar ini menimpa pilihan di DOKU Back Office. Metode yang belum aktif untuk merchant, atau kodenya tidak
 * dikenal, diabaikan DOKU (tidak membuat request gagal, diuji di sandbox) — jadi metode yang baru diaktifkan
 * di Back Office (mis. QRIS) langsung tampil. Sumber: developers.doku.com → DOKU Checkout → Supported Payment
 * Methods, ditambah kode yang dikembalikan sandbox tetapi tidak tercantum di dokumentasi.
 */
export const DOKU_PAYMENT_METHODS = [
  // QRIS
  'QRIS',
  // Virtual Account
  'VIRTUAL_ACCOUNT_BCA', 'VIRTUAL_ACCOUNT_BANK_MANDIRI', 'VIRTUAL_ACCOUNT_BANK_SYARIAH_MANDIRI', 'VIRTUAL_ACCOUNT_BRI',
  'VIRTUAL_ACCOUNT_BNI', 'VIRTUAL_ACCOUNT_DOKU', 'VIRTUAL_ACCOUNT_BANK_PERMATA', 'VIRTUAL_ACCOUNT_BANK_CIMB',
  'VIRTUAL_ACCOUNT_BANK_DANAMON', 'VIRTUAL_ACCOUNT_BTN', 'VIRTUAL_ACCOUNT_BNC', 'VIRTUAL_ACCOUNT_BSS', 'VIRTUAL_ACCOUNT_BJB',
  'VIRTUAL_ACCOUNT_BANK_BJB', 'VIRTUAL_ACCOUNT_SINARMAS', 'VIRTUAL_ACCOUNT_MAYBANK', 'VIRTUAL_ACCOUNT_BPD_BALI',
  'VIRTUAL_ACCOUNT_BANK_OCBC',
  // E-wallet
  'EMONEY_OVO', 'EMONEY_SHOPEE_PAY', 'EMONEY_DANA', 'EMONEY_LINKAJA', 'EMONEY_DOKU', 'EMONEY_ISAKU',
  // Kartu
  'CREDIT_CARD', 'GOOGLE_PAY', 'KARTU_KREDIT_INDONESIA',
  // Gerai retail
  'ONLINE_TO_OFFLINE_ALFA', 'ONLINE_TO_OFFLINE_INDOMARET',
  // Direct debit & internet banking
  'DIRECT_DEBIT_BRI', 'DIRECT_DEBIT_MANDIRI', 'DIRECT_DEBIT_CIMB', 'DIRECT_DEBIT_ALLO',
  'JENIUS_PAY', 'OCTO_CLICKS', 'PERMATA_NET', 'EPAY_BRI', 'KLIKPAY_BCA', 'DANAMON_ONLINE_BANKING',
] as const;
