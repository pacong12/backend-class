import { Body, Controller, Get, HttpCode, Patch, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, Public, type AuthUser } from '../common/decorators.js';
import type { Request, Response } from 'express';
import { ChangePasswordDto, DeleteAccountDto, ForgotPasswordDto, RegisterDto, VerifyEmailDto, LoginDto, RefreshDto, SetPasswordDto, UpdateProfileDto } from './auth.dto.js';
import { PrivacyService } from '../privacy/privacy.service.js';
import { AccountService } from './account.service.js';
import { AuthService } from './auth.service.js';
import { RegistrationService } from './registration.service.js';
import { clearRefreshCookie, readRefreshToken, setRefreshCookie } from './refresh-cookie.js';

/** IP & perangkat untuk dicatat di sesi login */
const meta = (req: Request) => ({ ip: req.ip, userAgent: req.headers['user-agent'] });

/** Refresh token ke cookie httpOnly; body hanya berisi access token. */
function respondWithTokens(res: Response, t: { accessToken: string; refreshToken: string; expiresIn: number; refreshTtlDays: number }) {
  setRefreshCookie(res, t.refreshToken, t.refreshTtlDays);
  return { accessToken: t.accessToken, expiresIn: t.expiresIn };
}

@ApiTags('Auth & akun member')
@ApiBearerAuth()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly account: AccountService,
    private readonly privacy: PrivacyService,
    private readonly registration: RegistrationService,
  ) {}

  /**
   * Daftar akun baru → 202. Respons sama walau email sudah terdaftar (tidak membocorkan email terdaftar).
   * Setelah itu langsung login dengan email & password yang sama; email verifikasi dikirim terpisah.
   */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(202)
  @Post('register')
  async register(@Body() dto: RegisterDto) {
    await this.registration.register(dto);
    return { message: 'Bila email ini belum terdaftar, akun dibuat dan email verifikasi dikirim. Silakan masuk.' };
  }

  /** Verifikasi email lewat token dari tautan email (sekali pakai, berlaku 24 jam) */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(204)
  @Post('verify-email')
  async verifyEmail(@Body() dto: VerifyEmailDto) {
    await this.registration.verify(dto.token);
  }

  /** Kirim ulang email verifikasi (jeda 1 menit; 409 bila sudah terverifikasi) */
  @HttpCode(204)
  @Post('resend-verification')
  async resendVerification(@CurrentUser() user: AuthUser) {
    await this.registration.resend(user.id);
  }

  /** Login → `{ accessToken, expiresIn }`; refresh token dipasang sebagai cookie httpOnly (pakai `credentials: 'include'`) */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return respondWithTokens(res, await this.auth.login(dto.email, dto.password, meta(req)));
  }

  /** Access token baru dari cookie refresh (dirotasi: cookie lama langsung tidak berlaku). Body boleh kosong */
  @Public()
  @HttpCode(200)
  @Post('refresh')
  async refresh(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = readRefreshToken(req, dto.refreshToken);
    if (!token) throw new UnauthorizedException('Sesi sudah habis.');
    try {
      return respondWithTokens(res, await this.auth.refresh(token, meta(req)));
    } catch (e) {
      clearRefreshCookie(res); // cookie yang sudah tidak berlaku dibuang dari browser
      throw e;
    }
  }

  /** Logout di perangkat ini: sesi dicabut & cookie dihapus */
  @Public()
  @HttpCode(204)
  @Post('logout')
  async logout(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = readRefreshToken(req, dto.refreshToken);
    if (token) await this.auth.logout(token);
    clearRefreshCookie(res);
  }

  /** Atur password lewat token dari email (atur pertama kali / reset); semua sesi lama dicabut */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(204)
  @Post('set-password')
  async setPassword(@Body() dto: SetPasswordDto) {
    await this.auth.setPasswordWithToken(dto.token, dto.newPassword);
  }

  /** Kirim email reset password. Selalu 204, terdaftar atau tidak */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(204)
  @Post('forgot-password')
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.auth.requestPasswordReset(dto.email);
  }

  /** Ganti password dengan password lama; semua sesi dicabut (perlu login ulang) */
  @HttpCode(204)
  @Post('change-password')
  async changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto, @Res({ passthrough: true }) res: Response) {
    await this.auth.changePassword(user.id, dto.currentPassword, dto.newPassword);
    clearRefreshCookie(res); // semua sesi dicabut, termasuk yang ini → login ulang
  }

  /** Profil + kelas yang aksesnya aktif */
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.account.profile(user);
  }

  /** Ubah nama/nomor HP sendiri */
  @Patch('me')
  updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    return this.account.updateProfile(user, dto);
  }

  /** Riwayat pembelian; payUrl untuk melanjutkan pembayaran yang belum selesai */
  @Get('me/orders')
  myOrders(@CurrentUser() user: AuthUser) {
    return this.account.orders(user);
  }

  /** Unduh salinan seluruh data pribadi (UU PDP): profil, akses, order, progres, perangkat login */
  @Get('me/data')
  exportData(@CurrentUser() user: AuthUser) {
    return this.privacy.exportData(user.id);
  }

  /**
   * Hapus akun sendiri (UU PDP), konfirmasi dengan password. Data pribadi dihapus; catatan transaksi
   * tetap ada tanpa identitas. Tidak bisa dibatalkan.
   */
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(204)
  @Post('me/delete')
  async deleteAccount(@CurrentUser() user: AuthUser, @Body() dto: DeleteAccountDto, @Res({ passthrough: true }) res: Response) {
    await this.privacy.deleteOwnAccount(user.id, dto.password);
    clearRefreshCookie(res);
  }
}
