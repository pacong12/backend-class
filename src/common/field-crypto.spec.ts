import { randomBytes } from 'node:crypto';
import { decryptField, decryptJson, encryptField, encryptJson, isEncrypted, loadKeys, needsEncryption } from './field-crypto.js';

const key = () => randomBytes(32).toString('base64');
const k1 = key();

describe('field-crypto', () => {
  beforeEach(() => loadKeys({ DATA_ENCRYPTION_KEY: k1 }));

  it('enkripsi → dekripsi kembali utuh; ciphertext berbeda tiap kali (IV acak)', () => {
    const a = encryptField('6281234567890');
    const b = encryptField('6281234567890');
    expect(a).toMatch(/^enc:v1:[0-9a-f]{8}:/);
    expect(a).not.toContain('6281234567890');
    expect(a).not.toBe(b);
    expect(decryptField(a)).toBe('6281234567890');
  });

  it('null/undefined dibiarkan; nilai lama tanpa awalan dibaca apa adanya; tidak dienkripsi dua kali', () => {
    expect(encryptField(null)).toBeNull();
    expect(decryptField(undefined)).toBeUndefined();
    expect(decryptField('teks lama')).toBe('teks lama');
    const once = encryptField('x');
    expect(encryptField(once)).toBe(once);
  });

  it('data yang diubah di database ditolak (auth tag GCM)', () => {
    const v = encryptField('rahasia pembeli');
    const parts = v.split(':');
    const body = Buffer.from(parts[4], 'base64url');
    body[0] ^= 1;
    parts[4] = body.toString('base64url');
    expect(() => decryptField(parts.join(':'))).toThrow();
  });

  it('rotasi kunci: data lama tetap terbaca lewat DATA_ENCRYPTION_KEYS_OLD dan ditandai perlu dienkripsi ulang', () => {
    const old = encryptField('lama');
    const k2 = key();
    loadKeys({ DATA_ENCRYPTION_KEY: k2, DATA_ENCRYPTION_KEYS_OLD: k1 });
    expect(decryptField(old)).toBe('lama');
    expect(needsEncryption(old)).toBe(true);
    expect(needsEncryption(encryptField('baru'))).toBe(false);
    expect(needsEncryption('belum terenkripsi')).toBe(true);
    loadKeys({ DATA_ENCRYPTION_KEY: k2 });
    expect(() => decryptField(old)).toThrow('DATA_ENCRYPTION_KEYS_OLD');
  });

  it('kolom JSON', () => {
    const v = encryptJson({ customer: { phone: '628123' } });
    expect(isEncrypted(v)).toBe(true);
    expect(decryptJson(v)).toEqual({ customer: { phone: '628123' } });
    expect(decryptJson({ lama: true })).toEqual({ lama: true });
    expect(encryptJson(null)).toBeUndefined(); // kolom tidak diubah
  });

  it('kunci harus 32 byte (base64 atau hex)', () => {
    expect(() => loadKeys({ DATA_ENCRYPTION_KEY: 'pendek' })).toThrow('32 byte');
    expect(() => loadKeys({ DATA_ENCRYPTION_KEY: randomBytes(32).toString('hex') })).not.toThrow();
    expect(() => loadKeys({})).toThrow('belum diisi');
  });
});
