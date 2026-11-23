/**
 * Lingkungan tes e2e — dimuat sebelum aplikasi. Layanan luar dimatikan/dipalsukan sehingga tes tidak
 * pernah mengirim email, upload file, atau memanggil DOKU sungguhan, walau .env lokal berisi kredensial asli.
 * Nilai yang sudah ada di lingkungan (mis. dari CI) tidak ditimpa, kecuali kredensial layanan luar.
 */
const forced: Record<string, string> = {
  NODE_ENV: 'test',
  RESEND_API_KEY: '', // email hanya ditangkap oleh tes
  R2_ACCOUNT_ID: '', R2_ACCESS_KEY_ID: '', R2_SECRET_ACCESS_KEY: '', R2_BUCKET: '', R2_ENDPOINT: '',
  DOKU_CLIENT_ID: 'E2E-CLIENT',
  DOKU_SECRET_KEY: 'e2e-secret',
  DOKU_BASE_URL: 'http://doku.invalid', // checkout DOKU dipalsukan di tes; alamat ini tidak pernah dihubungi
  APP_URL: 'http://localhost:3000',
  FRONTEND_URL: 'http://localhost:5173',
  TRUST_PROXY: '1', // tes bisa mensimulasikan IP berbeda lewat X-Forwarded-For
  OBSERVE_APP_KEY: '', OBSERVE_APP_SECRET: '',
};
Object.assign(process.env, forced);
// DATABASE_URL & JWT_ACCESS_SECRET: dari lingkungan (CI) atau .env lokal (dotenv tidak menimpa nilai di atas)
await import('dotenv/config');
// Kunci enkripsi data: dari .env lokal; di CI dibuat acak per run
process.env.DATA_ENCRYPTION_KEY ||= (await import('node:crypto')).randomBytes(32).toString('base64');
