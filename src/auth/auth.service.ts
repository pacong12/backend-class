import { Injectable, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const DAY = 86_400_000;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
  ) {}

  hashPassword(pw: string) {
    return argon2.hash(pw);
  }

  async login(email: string, password: string, meta: { ip?: string; userAgent?: string }) {
    const user = await this.prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    // Pesan sama untuk email tak dikenal / password salah / akun nonaktif
    if (!user || !user.isActive || !(await argon2.verify(user.passwordHash, password))) {
      throw new UnauthorizedException('Email atau password belum cocok.');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    return this.issueTokens(user.id, user.role, meta);
  }

  async refresh(refreshToken: string, meta: { ip?: string; userAgent?: string }) {
    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: sha256(refreshToken) },
      include: { user: true },
    });
    if (!session || session.revokedAt || session.expiresAt < new Date() || !session.user.isActive) {
      throw new UnauthorizedException('Sesi sudah habis.');
    }
    // Rotasi: token lama dicabut, token baru diterbitkan
    await this.prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    return this.issueTokens(session.userId, session.user.role, meta);
  }

  async logout(refreshToken: string) {
    await this.prisma.session.updateMany({
      where: { refreshTokenHash: sha256(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async changePassword(userId: string, current: string, next: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await argon2.verify(user.passwordHash, current))) {
      throw new BadRequestException('Password lama salah.');
    }
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await this.hashPassword(next) } }),
      this.prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
  }

  /**
   * Lupa password. Pemanggil selalu mendapat respons yang sama, terdaftar atau tidak,
   * supaya endpoint ini tidak bisa dipakai menebak email siapa saja yang punya akun.
   */
  async requestPasswordReset(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    if (!user || !user.isActive) return;
    // Jeda 1 menit per akun: mencegah inbox pembeli dibanjiri email reset
    const recent = await this.prisma.passwordResetToken.count({
      where: { userId: user.id, usedAt: null, createdAt: { gt: new Date(Date.now() - 60_000) } },
    });
    if (recent > 0) return;
    const token = await this.createPasswordToken(user.id, 2);
    const link = `${this.config.get('FRONTEND_URL')?.split(',')[0]?.trim() ?? ''}/atur-password?token=${token}`;
    await this.mail.send(user.email, 'Atur ulang password',
      `Halo ${user.name}, klik tautan ini untuk membuat password baru (berlaku 2 jam): ${link}
` +
      'Abaikan email ini bila kamu tidak memintanya.');
  }

  /** Token sekali pakai untuk atur password pertama (setelah bayar) atau reset. Mengembalikan token mentah. */
  async createPasswordToken(userId: string, ttlHours = 72) {
    await this.prisma.passwordResetToken.deleteMany({
      where: { userId, OR: [{ expiresAt: { lt: new Date() } }, { usedAt: { not: null } }] },
    });
    const token = randomBytes(32).toString('base64url');
    await this.prisma.passwordResetToken.create({
      data: { userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + ttlHours * 3_600_000) },
    });
    return token;
  }

  async setPasswordWithToken(token: string, newPassword: string) {
    const rec = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!rec || rec.usedAt || rec.expiresAt < new Date()) {
      throw new BadRequestException('Tautan tidak valid atau sudah kedaluwarsa.');
    }
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: rec.userId }, data: { passwordHash: await this.hashPassword(newPassword) } }),
      this.prisma.passwordResetToken.update({ where: { id: rec.id }, data: { usedAt: new Date() } }),
      this.prisma.session.updateMany({ where: { userId: rec.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
  }

  private async issueTokens(userId: string, role: string, meta: { ip?: string; userAgent?: string }) {
    // Bersihkan sesi lama user ini supaya tabel Session tidak menumpuk:
    // yang sudah kedaluwarsa, atau sudah dicabut lebih dari 7 hari lalu (masih disimpan sebentar untuk penelusuran)
    const now = Date.now();
    await this.prisma.session.deleteMany({
      where: { userId, OR: [{ expiresAt: { lt: new Date(now) } }, { revokedAt: { lt: new Date(now - 7 * DAY) } }] },
    });
    const refreshToken = randomBytes(48).toString('base64url');
    const ttlDays = Number(this.config.get('REFRESH_TTL_DAYS') ?? 30);
    await this.prisma.session.create({
      data: {
        userId,
        refreshTokenHash: sha256(refreshToken),
        ip: meta.ip,
        userAgent: meta.userAgent?.slice(0, 250),
        expiresAt: new Date(Date.now() + ttlDays * DAY),
      },
    });
    const accessToken = await this.jwt.signAsync({ sub: userId, role });
    return { accessToken, refreshToken };
  }
}
