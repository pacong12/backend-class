import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Enkripsi data pribadi per kolom (AES-256-GCM) sebelum masuk database. Kebocoran database, backup,
 * atau dump tidak membuka nomor HP, IP, atau data transaksi tanpa kunci di DATA_ENCRYPTION_KEY.
 *
 * Format nilai: `enc:v1:<id kunci>:<iv>:<ciphertext+tag>` (base64url). Id kunci = 8 hex pertama SHA-256
 * dari kunci, sehingga kunci bisa dirotasi: kunci baru di DATA_ENCRYPTION_KEY, kunci lama dipindah ke
 * DATA_ENCRYPTION_KEYS_OLD (dipisah koma) sampai `npm run data:encrypt` selesai mengenkripsi ulang.
 * Nilai tanpa awalan `enc:` (data lama sebelum enkripsi) dibaca apa adanya.
 */
const PREFIX = 'enc:v1:';

type Keyring = { current: { id: string; key: Buffer }; byId: Map<string, Buffer> };
let keyring: Keyring | undefined;

export function parseKey(raw: string, name = 'DATA_ENCRYPTION_KEY') {
  const v = raw.trim();
  const key = /^[0-9a-f]{64}$/i.test(v) ? Buffer.from(v, 'hex') : Buffer.from(v, 'base64');
  if (key.length !== 32) throw new Error(`${name} harus 32 byte (buat dengan: openssl rand -base64 32)`);
  return key;
}

const keyId = (key: Buffer) => createHash('sha256').update(key).digest('hex').slice(0, 8);

/** Dibaca sekali dari environment saat pertama dipakai. Dipanggil ulang di tes untuk mengganti kunci. */
export function loadKeys(env: NodeJS.ProcessEnv = process.env): Keyring {
  if (!env.DATA_ENCRYPTION_KEY?.trim()) throw new Error('DATA_ENCRYPTION_KEY belum diisi (buat dengan: openssl rand -base64 32)');
  const current = parseKey(env.DATA_ENCRYPTION_KEY);
  const old = (env.DATA_ENCRYPTION_KEYS_OLD ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => parseKey(s, 'DATA_ENCRYPTION_KEYS_OLD'));
  keyring = { current: { id: keyId(current), key: current }, byId: new Map([current, ...old].map((k) => [keyId(k), k])) };
  return keyring;
}

const keys = () => keyring ?? loadKeys();

export const isEncrypted = (v: unknown): v is string => typeof v === 'string' && v.startsWith(PREFIX);

/** Apakah nilai perlu (di)enkripsi ulang: belum terenkripsi, atau memakai kunci lama. */
export function needsEncryption(v: unknown) {
  return typeof v === 'string' && (!isEncrypted(v) || v.split(':')[2] !== keys().current.id);
}

export function encryptField(plain: string): string;
export function encryptField(plain: string | null | undefined): string | null | undefined;
export function encryptField(plain: string | null | undefined) {
  if (plain == null) return plain;
  if (isEncrypted(plain)) return plain; // tidak dienkripsi dua kali
  const { id, key } = keys().current;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final(), c.getAuthTag()]);
  return `${PREFIX}${id}:${iv.toString('base64url')}:${body.toString('base64url')}`;
}

export function decryptField(value: string): string;
export function decryptField(value: string | null | undefined): string | null | undefined;
export function decryptField(value: string | null | undefined) {
  if (value == null || !isEncrypted(value)) return value;
  const [, , id, ivB64, bodyB64] = value.split(':');
  const key = keys().byId.get(id);
  if (!key) throw new Error(`Kunci enkripsi ${id} tidak tersedia (tambahkan ke DATA_ENCRYPTION_KEYS_OLD)`);
  const body = Buffer.from(bodyB64, 'base64url');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
  d.setAuthTag(body.subarray(-16)); // data yang diubah di database gagal diverifikasi, bukan dibaca salah
  return Buffer.concat([d.update(body.subarray(0, -16)), d.final()]).toString('utf8');
}

/** Kolom JSON: disimpan sebagai string terenkripsi di dalam kolom Json. */
export const encryptJson = (v: unknown): string | undefined => (v == null ? undefined : encryptField(JSON.stringify(v)));
export const decryptJson = (v: unknown): unknown => (isEncrypted(v) ? JSON.parse(decryptField(v)) : v);

/** Salinan baris dengan kolom terenkripsi yang disebut sudah didekripsi (untuk respons API). */
export function decryptProps<T extends object>(row: T, ...props: (keyof T)[]): T {
  const out = { ...row };
  for (const p of props) if (typeof out[p] === 'string') (out as Record<keyof T, unknown>)[p] = decryptField(out[p] as string);
  return out;
}

/** Enkripsi ulang dengan kunci saat ini (data lama tanpa enkripsi, atau rotasi kunci). */
export const reencryptField = (v: string | null) => (v == null ? v : encryptField(decryptField(v)));
export const reencryptJson = (v: unknown) => (v == null ? undefined : encryptJson(decryptJson(v)));
