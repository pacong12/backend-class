import { ForbiddenException, Injectable, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { frontendUrl } from '../common/urls.js';
import { MailService } from '../mail/mail.service.js';
import { passwordReset } from '../mail/templates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LoginThrottleService } from './login-throttle.service.js';
import { assertNotPersonal } from './password-policy.js';
import { encryptField } from '../common/field-crypto.js';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const DAY = 86_400_000;
/** Hash pembanding untuk email yang tidak terdaftar (lihat login). */
let dummyHash: Promise<string> | undefined;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
    private readonly loginThrottle: LoginThrottleService,
  ) {}

  hashPassword(pw: string) {
    return argon2.hash(pw);
  }

  async login(email: string, password: string, meta: { ip?: string; userAgent?: string }) {
    const key = email.trim().toLowerCase();
    await this.loginThrottle.registerAttempt(key);
    const user = await this.prisma.user.findUnique({ where: { email: key } });
    // Email tak terdaftar tetap menjalankan argon2.verify, supaya waktu respons tidak membocorkan
    // email mana yang terdaftar. Pesan juga sama untuk semua kasus.
    const hash = user?.passwordHash ?? (await (dummyHash ??= argon2.hash(randomBytes(16).toString('hex'))));
    const valid = await argon2.verify(hash, password);
    if (!user || !user.isActive || !valid) {
      throw new UnauthorizedException('Email atau password belum cocok.');
    }
    await this.loginThrottle.clear(key);
    // Akun hanya untuk pembeli: member yang belum pernah membeli kelas apa pun tidak bisa masuk.
    // Dicek setelah password cocok, jadi tidak membocorkan apa pun ke yang tidak tahu password-nya.
    if (user.role !== 'AFFILIATE' && !(await this.hasClass(user))) {
      throw new ForbiddenException('Akun ini belum punya kelas. Pilih kelas dulu: akun framix aktif setelah pembelian pertama.');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    return this.issueTokens(user.id, user.role, meta);
  }

  async refresh(refreshToken: string, meta: { ip?: string; userAgent?: string }) {
    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: sha256(refreshToken) },
      include: { user: true },
    });
    if (!session || session.expiresAt < new Date() || !session.user.isActive) {
      throw new UnauthorizedException('Sesi sudah habis.');
    }
    // Sesi lama milik akun tanpa kelas (mis. hasil daftar mandiri dulu) tidak bisa diperpanjang
    if (session.user.role !== 'AFFILIATE' && !(await this.hasClass(session.user))) throw new UnauthorizedException('Sesi sudah habis.');
    if (!session.revokedAt) {
      // Rotasi: token lama dicabut (ditandai rotatedAt), token baru diterbitkan
      const now = new Date();
      const claimed = await this.prisma.session.updateMany({ where: { id: session.id, revokedAt: null }, data: { revokedAt: now, rotatedAt: now } });
      if (claimed.count === 1) return this.issueTokens(session.userId, session.user.role, meta);
    }
    // Token sudah dirotasi (mis. refresh bersamaan dari dua tab, atau respons sebelumnya tidak sampai ke
    // browser): masih diterima sebentar. Token yang dicabut karena logout, ganti password, atau
    // dinonaktifkan admin (tanpa rotatedAt, atau sebelum credentialsChangedAt) tetap ditolak.
    const current = await this.prisma.session.findUnique({ where: { id: session.id }, select: { rotatedAt: true } });
    if (!this.withinRotationGrace(current?.rotatedAt ?? null, session.user.credentialsChangedAt)) {
      throw new UnauthorizedException('Sesi sudah habis.');
    }
    return this.issueTokens(session.userId, session.user.role, meta);
  }

  /** Pernah punya minimal satu kelas (dibeli atau diberikan admin). Admin selalu boleh. */
  private async hasClass(user: { id: string; role: string }) {
    return user.role === 'SUPERADMIN' || (await this.prisma.enrollment.count({ where: { userId: user.id } })) > 0;
  }

  private withinRotationGrace(rotatedAt: Date | null, credentialsChangedAt: Date | null) {
    if (!rotatedAt) return false;
    if (credentialsChangedAt && credentialsChangedAt >= rotatedAt) return false;
    const graceMs = Number(this.config.get('REFRESH_REUSE_GRACE_SEC') ?? 30) * 1000;
    return Date.now() - rotatedAt.getTime() <= graceMs;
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
    assertNotPersonal(next, user);
    if (await argon2.verify(user.passwordHash, next)) throw new BadRequestException('Password baru harus berbeda dari password lama.');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await this.hashPassword(next), credentialsChangedAt: new Date() } }),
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
    const recent = await this.prisma.userToken.count({
      where: { userId: user.id, purpose: 'PASSWORD_RESET', usedAt: null, createdAt: { gt: new Date(Date.now() - 60_000) } },
    });
    if (recent > 0) return;
    const token = await this.createPasswordToken(user.id, 2);
    const url = `${frontendUrl(this.config)}/atur-password?token=${token}`;
    await this.mail.send(user.email, passwordReset({ brand: this.mail.brand, name: user.name, url, hours: 2 }));
  }

  /** Token sekali pakai untuk atur password pertama (setelah bayar) atau reset. Mengembalikan token mentah. */
  async createPasswordToken(userId: string, ttlHours = 72) {
    await this.prisma.userToken.deleteMany({
      where: { userId, purpose: 'PASSWORD_RESET', OR: [{ expiresAt: { lt: new Date() } }, { usedAt: { not: null } }] },
    });
    const token = randomBytes(32).toString('base64url');
    await this.prisma.userToken.create({
      data: { userId, purpose: 'PASSWORD_RESET', tokenHash: sha256(token), expiresAt: new Date(Date.now() + ttlHours * 3_600_000) },
    });
    return token;
  }

  async setPasswordWithToken(token: string, newPassword: string) {
    const rec = await this.prisma.userToken.findUnique({ where: { tokenHash: sha256(token) } });
    // purpose dicek: token verifikasi email tidak bisa dipakai untuk mengganti password
    if (!rec || rec.purpose !== 'PASSWORD_RESET' || rec.usedAt || rec.expiresAt < new Date()) {
      throw new BadRequestException('Tautan tidak valid atau sudah kedaluwarsa.');
    }
    // Dicek sebelum tautan dipakai: password yang ditolak tidak menghanguskan tautan
    assertNotPersonal(newPassword, await this.prisma.user.findUniqueOrThrow({ where: { id: rec.userId }, select: { email: true, name: true } }));
    const passwordHash = await this.hashPassword(newPassword);
    const user = await this.prisma.$transaction(async (tx) => {
      // Klaim bersyarat: tautan yang diklik bersamaan hanya berhasil sekali
      const claimed = await tx.userToken.updateMany({ where: { id: rec.id, usedAt: null }, data: { usedAt: new Date() } });
      if (claimed.count === 0) throw new BadRequestException('Tautan tidak valid atau sudah kedaluwarsa.');
      await tx.session.updateMany({ where: { userId: rec.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      // Tautan dikirim ke email akun → membukanya membuktikan email itu milik pemiliknya
      await tx.user.updateMany({ where: { id: rec.userId, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });
      return tx.user.update({ where: { id: rec.userId }, data: { passwordHash, credentialsChangedAt: new Date() }, select: { email: true } });
    });
    // Pemilik email terbukti lewat tautan → kunci login (bila ada) dibuka
    await this.loginThrottle.clear(user.email);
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
        ip: encryptField(meta.ip),
        userAgent: encryptField(meta.userAgent?.slice(0, 250)),
        expiresAt: new Date(Date.now() + ttlDays * DAY),
      },
    });
    // iatMs: waktu terbit dalam milidetik (iat standar hanya detik) untuk membandingkan dengan credentialsChangedAt
    const accessToken = await this.jwt.signAsync({ sub: userId, role, iatMs: Date.now() });
    const { exp } = this.jwt.decode<{ exp: number }>(accessToken);
    // expiresIn (detik): frontend bisa me-refresh sebelum access token habis
    return { accessToken, refreshToken, expiresIn: exp - Math.floor(Date.now() / 1000), refreshTtlDays: ttlDays };
  }
}
