import { randomBytes } from 'node:crypto';

// Kunci enkripsi data acak per run unit test (kode yang menulis data pribadi membutuhkannya)
process.env.DATA_ENCRYPTION_KEY ||= randomBytes(32).toString('base64');
