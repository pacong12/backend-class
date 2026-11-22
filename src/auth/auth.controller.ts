import { Body, Controller, Get, HttpCode, Patch, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, Public, type AuthUser } from '../common/decorators.js';
import type { Request } from 'express';
import { ChangePasswordDto, ForgotPasswordDto, LoginDto, RefreshDto, SetPasswordDto, UpdateProfileDto } from './auth.dto.js';
import { AccountService } from './account.service.js';
import { AuthService } from './auth.service.js';

/** IP & perangkat untuk dicatat di sesi login */
const meta = (req: Request) => ({ ip: req.ip, userAgent: req.headers['user-agent'] });

@ApiTags('Auth & akun member')
@ApiBearerAuth()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly account: AccountService,
  ) {}

  /** Login dengan email & password → accessToken (15 menit) + refreshToken */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('login')
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.auth.login(dto.email, dto.password, meta(req));
  }

  /** Tukar refreshToken dengan pasangan token baru (token lama langsung tidak berlaku) */
  @Public()
  @HttpCode(200)
  @Post('refresh')
  refresh(@Body() dto: RefreshDto, @Req() req: Request) {
    return this.auth.refresh(dto.refreshToken, meta(req));
  }

  /** Cabut refreshToken (logout di perangkat ini) */
  @Public()
  @HttpCode(204)
  @Post('logout')
  async logout(@Body() dto: RefreshDto) {
    await this.auth.logout(dto.refreshToken);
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

  /** Ganti password dengan password lama; semua sesi lain dicabut */
  @HttpCode(204)
  @Post('change-password')
  async changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto) {
    await this.auth.changePassword(user.id, dto.currentPassword, dto.newPassword);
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
}
