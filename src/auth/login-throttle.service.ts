import { Injectable } from '@nestjs/common';
import { TooManyAttemptsException } from '../common/too-many-attempts.exception.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** 5 password salah dalam 15 menit untuk satu email → email itu terkunci 15 menit. */
export const LOGIN_LIMIT = { maxFailures: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 } as const;

/**
 * Batas percobaan login per email (melengkapi rate limit per IP: penyerang yang berganti-ganti IP
 * tetap tertahan). Email tak terdaftar dihitung sama, jadi penguncian tidak membocorkan email terdaftar.
 * Catatan: orang lain bisa sengaja mengunci sebuah email; dampaknya dibatasi kunci 15 menit dan
 * pemiliknya tetap bisa masuk lewat "lupa password" (yang membuka kunci).
 */
@Injectable()
export class LoginThrottleService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Dipanggil SEBELUM password diperiksa. Percobaan dihitung secara atomik (INSERT … ON CONFLICT … RETURNING),
   * lalu hanya `maxFailures` percobaan pertama dalam satu jendela yang boleh lanjut ke pemeriksaan password —
   * berapa pun request yang dikirim bersamaan, dari IP mana pun dan ke instance API mana pun.
   * Lebih dari itu: 429 + Retry-After sampai kunci lewat. Login berhasil memanggil clear().
   */
  async registerAttempt(email: string) {
    const now = new Date();
    const windowCutoff = new Date(now.getTime() - LOGIN_LIMIT.windowMs);
    const lockUntil = new Date(now.getTime() + LOGIN_LIMIT.lockMs);
    const [row] = await this.prisma.$queryRaw<{ failures: number; lockedUntil: Date | null }[]>`
      INSERT INTO "LoginThrottle" AS t ("key", "failures", "windowStart", "lockedUntil")
      VALUES (${email}, 1, ${now}, NULL)
      ON CONFLICT ("key") DO UPDATE SET
        "failures"    = CASE WHEN t."windowStart" < ${windowCutoff} AND (t."lockedUntil" IS NULL OR t."lockedUntil" < ${now}) THEN 1 ELSE t."failures" + 1 END,
        "windowStart" = CASE WHEN t."windowStart" < ${windowCutoff} AND (t."lockedUntil" IS NULL OR t."lockedUntil" < ${now}) THEN ${now} ELSE t."windowStart" END,
        "lockedUntil" = CASE
          WHEN t."windowStart" < ${windowCutoff} AND (t."lockedUntil" IS NULL OR t."lockedUntil" < ${now}) THEN NULL
          WHEN t."failures" + 1 > ${LOGIN_LIMIT.maxFailures} THEN COALESCE(t."lockedUntil", ${lockUntil})
          ELSE t."lockedUntil" END
      RETURNING "failures", "lockedUntil"`;
    if (row && row.failures > LOGIN_LIMIT.maxFailures) {
      const wait = row.lockedUntil ? row.lockedUntil.getTime() - now.getTime() : LOGIN_LIMIT.lockMs;
      throw new TooManyAttemptsException(Math.max(1, Math.ceil(wait / 1000)), 'Terlalu banyak percobaan login. Coba lagi nanti atau atur ulang password.');
    }
  }

  /** Login berhasil atau password diatur ulang lewat email → kunci dibuka. */
  clear(email: string) {
    return this.prisma.loginThrottle.deleteMany({ where: { key: email } });
  }

  /** Hapus catatan lama (jendela & kunci sudah lewat) supaya tabel tidak menumpuk. */
  async cleanup() {
    const cutoff = new Date(Date.now() - 24 * 3_600_000);
    const r = await this.prisma.loginThrottle.deleteMany({
      where: { windowStart: { lt: cutoff }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }] },
    });
    return r.count;
  }
}
