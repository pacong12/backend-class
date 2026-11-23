import { randomBytes } from 'node:crypto';
import { corsOrigins, parseTrustProxy, validateEnv } from './env.validation.js';

const base = { DATABASE_URL: 'postgresql://u@localhost:5432/db', JWT_ACCESS_SECRET: 'x'.repeat(32), DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64') };
const prod = {
  ...base, NODE_ENV: 'production', FRONTEND_URL: 'https://kelas.id', APP_URL: 'https://api.kelas.id',
  DOKU_BASE_URL: 'https://api.doku.com', DOKU_CLIENT_ID: 'BRN-1', DOKU_SECRET_KEY: 'SK-1',
  RESEND_API_KEY: 're_123', MAIL_FROM: 'Brand Anda <kelas@domain-anda.com>',
  R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'b', R2_SECRET_ACCESS_KEY: 'c', R2_BUCKET: 'd',
};

describe('validateEnv', () => {
  it('menerima konfigurasi development minimal', () => {
    expect(validateEnv(base)).toBe(base);
  });

  it('menerima konfigurasi produksi lengkap', () => {
    expect(() => validateEnv(prod)).not.toThrow();
  });

  it.each([
    ['DATABASE_URL kosong', { ...base, DATABASE_URL: '' }, 'DATABASE_URL'],
    ['DATABASE_URL bukan postgres', { ...base, DATABASE_URL: 'mysql://x' }, 'DATABASE_URL'],
    ['JWT secret terlalu pendek', { ...base, JWT_ACCESS_SECRET: 'rahasia' }, 'JWT_ACCESS_SECRET'],
    ['tanpa kunci enkripsi data', { ...base, DATA_ENCRYPTION_KEY: '' }, 'DATA_ENCRYPTION_KEY wajib'],
    ['kunci enkripsi bukan 32 byte', { ...base, DATA_ENCRYPTION_KEY: 'pendek' }, '32 byte'],
    ['kunci lama rusak', { ...base, DATA_ENCRYPTION_KEYS_OLD: 'pendek' }, 'DATA_ENCRYPTION_KEYS_OLD'],
    ['REFRESH_TTL_DAYS bukan angka', { ...base, REFRESH_TTL_DAYS: '30d' }, 'REFRESH_TTL_DAYS'],
    ['PORT tidak valid', { ...base, PORT: 'abc' }, 'PORT'],
    ['DOKU_BASE_URL bukan URL', { ...base, DOKU_BASE_URL: 'api.doku.com' }, 'DOKU_BASE_URL'],
    ['FRONTEND_URL berisi URL rusak', { ...base, FRONTEND_URL: 'https://ok.id,bukan url' }, 'bukan url'],
    ['MAIL_FROM bukan email', { ...base, MAIL_FROM: 'Brand Anda' }, 'MAIL_FROM'],
    ['APP_TIMEZONE tidak dikenal', { ...base, APP_TIMEZONE: 'Jakarta' }, 'APP_TIMEZONE'],
    ['R2 setengah terisi', { ...base, R2_ACCOUNT_ID: 'a', R2_BUCKET: 'b' }, 'kurang: R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY'],
  ])('menolak %s', (_, env, msg) => {
    expect(() => validateEnv(env)).toThrow(msg);
  });

  it.each([
    ['tanpa FRONTEND_URL', { FRONTEND_URL: '' }, 'FRONTEND_URL'],
    ['APP_URL http', { APP_URL: 'http://api.kelas.id' }, 'APP_URL'],
    ['tanpa kredensial DOKU', { DOKU_SECRET_KEY: '' }, 'DOKU_CLIENT_ID dan DOKU_SECRET_KEY'],
    ['DOKU masih sandbox', { DOKU_BASE_URL: 'https://api-sandbox.doku.com' }, 'sandbox'],
    ['DOKU_BASE_URL http', { DOKU_BASE_URL: 'http://api.doku.com' }, 'DOKU_BASE_URL harus URL https'],
    ['tanpa API key Resend', { RESEND_API_KEY: '' }, 'RESEND_API_KEY'],
    ['tanpa R2', { R2_ACCOUNT_ID: '', R2_ACCESS_KEY_ID: '', R2_SECRET_ACCESS_KEY: '', R2_BUCKET: '' }, 'R2 wajib'],
  ])('produksi: menolak %s', (_, over, msg) => {
    expect(() => validateEnv({ ...prod, ...over })).toThrow(msg);
  });

  it('melaporkan semua masalah sekaligus', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL[\s\S]*JWT_ACCESS_SECRET/);
  });

  it('development: DOKU_BASE_URL http diizinkan (server tiruan lokal)', () => {
    expect(() => validateEnv({ ...base, DOKU_BASE_URL: 'http://127.0.0.1:3999' })).not.toThrow();
  });

  it('spasi di sekitar nilai tidak dianggap salah', () => {
    expect(() => validateEnv({ ...base, JWT_ACCESS_SECRET: `  ${'x'.repeat(32)}  ` })).not.toThrow();
  });
});

describe('parseTrustProxy', () => {
  it.each([
    [undefined, undefined], ['', undefined], ['false', undefined],
    ['true', true], ['1', 1], ['2', 2], ['loopback, 10.0.0.0/8', 'loopback, 10.0.0.0/8'],
  ])('%j → %j', (input, out) => {
    expect(parseTrustProxy(input as string | undefined)).toEqual(out);
  });
});

describe('corsOrigins', () => {
  it('daftar origin dari FRONTEND_URL, tanpa garis miring di akhir', () => {
    expect(corsOrigins('https://kelas.id/, https://admin.kelas.id', 'production')).toEqual(['https://kelas.id', 'https://admin.kelas.id']);
  });

  it('kosong: semua origin diizinkan di development, ditolak di produksi', () => {
    expect(corsOrigins('', 'development')).toBe(true);
    expect(corsOrigins(undefined, 'production')).toBe(false);
  });
});
