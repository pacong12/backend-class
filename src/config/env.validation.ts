import { parseKey } from '../common/field-crypto.js';

/**
 * Dicek saat server start (ConfigModule.validate): konfigurasi yang salah membuat server
 * berhenti dengan pesan jelas, bukan error di tengah transaksi pembeli.
 */
export function validateEnv(env: Record<string, unknown>) {
  const get = (k: string) => (typeof env[k] === 'string' ? (env[k] as string).trim() : '');
  const errors: string[] = [];
  const isUrl = (v: string, https = false) => {
    try {
      const u = new URL(v);
      return https ? u.protocol === 'https:' : u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  };

  if (!/^postgres(ql)?:\/\//.test(get('DATABASE_URL'))) errors.push('DATABASE_URL wajib diisi (postgresql://...)');
  if (get('JWT_ACCESS_SECRET').length < 32) errors.push('JWT_ACCESS_SECRET minimal 32 karakter (buat dengan: openssl rand -hex 32)');
  for (const k of ['DATA_ENCRYPTION_KEY', 'DATA_ENCRYPTION_KEYS_OLD']) {
    const vals = get(k).split(',').map((s) => s.trim()).filter(Boolean);
    if (k === 'DATA_ENCRYPTION_KEY' && vals.length !== 1) errors.push('DATA_ENCRYPTION_KEY wajib diisi satu kunci (buat dengan: openssl rand -base64 32)');
    for (const v of vals) {
      try {
        parseKey(v, k);
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
  }
  if (get('REFRESH_REUSE_GRACE_SEC') && !/^\d{1,3}$/.test(get('REFRESH_REUSE_GRACE_SEC'))) errors.push('REFRESH_REUSE_GRACE_SEC harus bilangan bulat 0–999 (detik)');
  if (get('REFRESH_TTL_DAYS') && !/^[1-9]\d*$/.test(get('REFRESH_TTL_DAYS'))) errors.push('REFRESH_TTL_DAYS harus bilangan bulat positif');
  if (get('PORT') && !/^\d{2,5}$/.test(get('PORT'))) errors.push('PORT tidak valid');
  // https wajib di produksi; di development boleh http (mis. server DOKU tiruan untuk uji lokal)
  const prod = get('NODE_ENV') === 'production';
  if (get('DOKU_BASE_URL') && !isUrl(get('DOKU_BASE_URL'), prod)) errors.push(prod ? 'DOKU_BASE_URL harus URL https' : 'DOKU_BASE_URL harus URL yang valid');
  for (const k of ['APP_URL', 'CHECKOUT_RETURN_URL', 'R2_ENDPOINT']) if (get(k) && !isUrl(get(k))) errors.push(`${k} harus URL yang valid`);
  if (get('MAIL_LOGO_URL') && !isUrl(get('MAIL_LOGO_URL'), true)) errors.push('MAIL_LOGO_URL harus URL https publik (gambar di email)');
  for (const origin of get('FRONTEND_URL').split(',').map((s) => s.trim()).filter(Boolean)) {
    if (!isUrl(origin)) errors.push(`FRONTEND_URL berisi URL tidak valid: ${origin}`);
  }

  if (get('MAIL_FROM') && !/^(.+<)?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/.test(get('MAIL_FROM'))) {
    errors.push('MAIL_FROM harus alamat email, mis. "Nama <kelas@domain.com>"');
  }

  if (get('APP_TIMEZONE')) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: get('APP_TIMEZONE') });
    } catch {
      errors.push(`APP_TIMEZONE tidak dikenal: ${get('APP_TIMEZONE')} (contoh: Asia/Jakarta)`);
    }
  }

  const r2 = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'];
  const r2Filled = r2.filter((k) => get(k));
  if (r2Filled.length && r2Filled.length < r2.length) {
    errors.push(`Konfigurasi R2 belum lengkap, kurang: ${r2.filter((k) => !get(k)).join(', ')}`);
  }

  if (get('NODE_ENV') === 'production') {
    if (!get('FRONTEND_URL')) errors.push('FRONTEND_URL wajib di produksi (dipakai untuk CORS)');
    if (!isUrl(get('APP_URL'), true)) errors.push('APP_URL wajib URL https di produksi (dipakai untuk notifikasi DOKU)');
    if (!get('DOKU_CLIENT_ID') || !get('DOKU_SECRET_KEY')) errors.push('DOKU_CLIENT_ID dan DOKU_SECRET_KEY wajib di produksi');
    if (get('DOKU_BASE_URL').includes('sandbox')) errors.push('DOKU_BASE_URL masih sandbox di produksi');
    if (!get('RESEND_API_KEY') || !get('MAIL_FROM')) errors.push('RESEND_API_KEY dan MAIL_FROM wajib di produksi (email akses pembeli)');
    if (!r2Filled.length) errors.push('Konfigurasi R2 wajib di produksi (video & unduhan)');
  }

  if (errors.length) throw new Error(`Konfigurasi .env tidak valid:\n  - ${errors.join('\n  - ')}`);
  return env;
}

/** Nilai `trust proxy` Express dari TRUST_PROXY: "true", jumlah hop ("1"), atau daftar alamat/subnet. */
export function parseTrustProxy(v: string | undefined): boolean | number | string | undefined {
  const s = v?.trim();
  if (!s || s === 'false') return undefined;
  if (s === 'true') return true;
  if (/^\d+$/.test(s)) return Number(s);
  return s;
}

/** Origin CORS dari FRONTEND_URL. Kosong: diizinkan semua hanya di luar produksi. */
export function corsOrigins(frontendUrl: string | undefined, nodeEnv: string | undefined): string[] | boolean {
  const list = (frontendUrl ?? '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  if (list.length) return list;
  return nodeEnv !== 'production';
}
