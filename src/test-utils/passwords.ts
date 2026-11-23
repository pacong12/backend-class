import { randomBytes } from 'node:crypto';

/**
 * Password/hash palsu untuk tes, dibuat acak per run — tidak ada nilai mirip rahasia yang tertulis di repo.
 * Selalu memenuhi aturan password (huruf besar, kecil, angka, simbol; ≥ 10 karakter; karakter
 * berulang dirapatkan supaya tidak pernah ada yang sama 4× berturut-turut).
 */
export const testPassword = () => `${randomBytes(12).toString('hex').replace(/(.)\1+/g, '$1')}-Q${randomBytes(2).readUInt16BE() % 10}x`;
