import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { TooManyAttemptsException } from '../common/too-many-attempts.exception.js';
import { frontendUrl } from '../common/urls.js';
import { MailService } from '../mail/mail.service.js';
import { registrationAttempt, verifyEmail } from '../mail/templates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertNotPersonal } from './password-policy.js';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
export const VERIFY_TTL_HOURS = 24;
/** Akun daftar-sendiri yang tidak diverifikasi selama ini (dan tanpa transaksi) dihapus. */
export const UNVERIFIED_RETENTION_DAYS = 7;
const RESEND_COOLDOWN_MS = 60_000;

/**
 * Daftar sendiri + verifikasi email. Member boleh langsung login sebelum verifikasi (frontend menampilkan
 * pengingat dari `emailVerified` di /auth/me); verifikasi membuktikan email itu miliknya.
 */
@Injectable()
export class RegistrationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Respons selalu sama, terdaftar atau tidak, supaya pendaftaran tidak bisa dipakai menebak email.
   * Email sudah terdaftar → pemiliknya mendapat pemberitahuan (masuk / atur ulang password), akun tidak diubah.
   */
  async register(dto: { name: string; email: string; password: string }) {
    const email = dto.email.trim().toLowerCase();
    // Dicek sebelum melihat apakah email terdaftar, supaya penolakan ini tidak membocorkan apa pun
    assertNotPersonal(dto.password, { email, name: dto.name });
    const existing = await this.prisma.user.findUnique({ where: { email }, select: { name: true } });
    const app = frontendUrl(this.config);
    if (existing) {
      await this.mail.send(email, registrationAttempt({ brand: this.mail.brand, name: existing.name, loginUrl: `${app}/masuk`, forgotUrl: `${app}/lupa-password` }));
      return;
    }
    const user = await this.prisma.user
      .create({ data: { email, name: dto.name.trim(), passwordHash: await argon2.hash(dto.password) } })
      .catch((e: { code?: string }) => {
        if (e.code === 'P2002') return null; // pendaftaran bersamaan dengan email sama: perlakukan seperti sudah terdaftar
        throw e;
      });
    if (user) await this.sendVerification(user.id, user.email, user.name);
  }

  /** Kirim ulang tautan verifikasi untuk user yang sedang login. Jeda 1 menit. */
  async resend(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, name: true, emailVerifiedAt: true } });
    if (user.emailVerifiedAt) throw new ConflictException('Email sudah terverifikasi.');
    const last = await this.prisma.userToken.findFirst({ where: { userId, purpose: 'EMAIL_VERIFICATION' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    const wait = last ? last.createdAt.getTime() + RESEND_COOLDOWN_MS - Date.now() : 0;
    if (wait > 0) throw new TooManyAttemptsException(Math.ceil(wait / 1000), 'Tunggu sebentar sebelum meminta email verifikasi lagi.');
    await this.sendVerification(userId, user.email, user.name);
  }

  /** Tautan dari email: tandai email terverifikasi. Sekali pakai, juga bila diklik bersamaan. */
  async verify(token: string) {
    const rec = await this.prisma.userToken.findUnique({ where: { tokenHash: sha256(token) } });
    // purpose dicek: token reset password tidak bisa dipakai untuk verifikasi email
    if (!rec || rec.purpose !== 'EMAIL_VERIFICATION' || rec.usedAt || rec.expiresAt < new Date()) throw new BadRequestException('Tautan verifikasi tidak valid atau sudah kedaluwarsa.');
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.userToken.updateMany({ where: { id: rec.id, usedAt: null }, data: { usedAt: new Date() } });
      if (claimed.count === 0) throw new BadRequestException('Tautan verifikasi tidak valid atau sudah kedaluwarsa.');
      await tx.user.updateMany({ where: { id: rec.userId, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });
    });
  }

  /**
   * Hapus akun daftar-sendiri yang tidak pernah diverifikasi dalam 7 hari dan tidak punya order/akses,
   * supaya email orang lain tidak bisa "dikuasai" lewat pendaftaran palsu. Hanya akun yang pernah
   * menerima email verifikasi (penanda daftar sendiri) — akun dari pembelian atau admin tidak tersentuh.
   */
  async removeStaleUnverified() {
    const r = await this.prisma.user.deleteMany({
      where: {
        role: 'USER',
        emailVerifiedAt: null,
        createdAt: { lt: new Date(Date.now() - UNVERIFIED_RETENTION_DAYS * 86_400_000) },
        tokens: { some: { purpose: 'EMAIL_VERIFICATION' } },
        orders: { none: {} },
        enrollments: { none: {} },
      },
    });
    return r.count;
  }

  private async sendVerification(userId: string, email: string, name: string) {
    const token = randomBytes(32).toString('base64url');
    await this.prisma.$transaction([
      // Hanya tautan terbaru yang berlaku
      this.prisma.userToken.deleteMany({ where: { userId, purpose: 'EMAIL_VERIFICATION', usedAt: null } }),
      this.prisma.userToken.create({
        data: { userId, purpose: 'EMAIL_VERIFICATION', tokenHash: sha256(token), expiresAt: new Date(Date.now() + VERIFY_TTL_HOURS * 3_600_000) },
      }),
    ]);
    const url = `${frontendUrl(this.config)}/verifikasi-email?token=${token}`;
    await this.mail.send(email, verifyEmail({ brand: this.mail.brand, name, url, hours: VERIFY_TTL_HOURS }));
  }
}
