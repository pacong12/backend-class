import { BadRequestException, Body, Controller, Get, HttpCode, Patch, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, Public, type AuthUser } from '../common/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ChangePasswordDto, ForgotPasswordDto, LoginDto, RefreshDto, SetPasswordDto, UpdateProfileDto } from './auth.dto.js';
import { AuthService } from './auth.service.js';

const meta = (req: any) => ({ ip: req.ip, userAgent: req.headers['user-agent'] });

@ApiTags('Auth & akun member')
@ApiBearerAuth()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('login')
  login(@Body() dto: LoginDto, @Req() req: any) {
    return this.auth.login(dto.email, dto.password, meta(req));
  }

  @Public()
  @HttpCode(200)
  @Post('refresh')
  refresh(@Body() dto: RefreshDto, @Req() req: any) {
    return this.auth.refresh(dto.refreshToken, meta(req));
  }

  @Public()
  @HttpCode(204)
  @Post('logout')
  async logout(@Body() dto: RefreshDto) {
    await this.auth.logout(dto.refreshToken);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(204)
  @Post('set-password')
  async setPassword(@Body() dto: SetPasswordDto) {
    await this.auth.setPasswordWithToken(dto.token, dto.newPassword);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(204)
  @Post('forgot-password')
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.auth.requestPasswordReset(dto.email);
  }

  @HttpCode(204)
  @Post('change-password')
  async changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto) {
    await this.auth.changePassword(user.id, dto.currentPassword, dto.newPassword);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: {
        id: true, email: true, name: true, phone: true, role: true, createdAt: true,
        enrollments: {
          where: { status: 'ACTIVE' },
          select: { productId: true, planCode: true, tier: true, expiresAt: true, product: { select: { slug: true, title: true } } },
        },
      },
    });
  }

  @Patch('me')
  async updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    if (dto.name === undefined && dto.phone === undefined) throw new BadRequestException('Tidak ada perubahan.');
    return this.prisma.user.update({
      where: { id: user.id },
      data: { ...(dto.name !== undefined ? { name: dto.name.trim() } : {}), ...(dto.phone !== undefined ? { phone: dto.phone } : {}) },
      select: { id: true, email: true, name: true, phone: true },
    });
  }

  /** Riwayat pembelian. Termasuk order yang dibuat sebelum akun ada (dicocokkan lewat email pembeli). */
  @Get('me/orders')
  async myOrders(@CurrentUser() user: AuthUser) {
    const orders = await this.prisma.order.findMany({
      where: { OR: [{ userId: user.id }, { buyerEmail: user.email }] },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        orderNo: true, status: true, subtotal: true, discount: true, total: true, createdAt: true, paidAt: true, expiresAt: true,
        items: { select: { planCode: true, unitPrice: true, product: { select: { slug: true, title: true } } } },
        payments: { orderBy: { createdAt: 'desc' }, take: 1, select: { payUrl: true, method: true, expiresAt: true } },
      },
    });
    const now = new Date();
    return orders.map(({ payments, ...o }) => {
      const p = payments[0];
      // Link bayar hanya untuk order yang masih bisa dibayar
      const canPay = o.status === 'PENDING' && !!p?.payUrl && (!p.expiresAt || p.expiresAt > now);
      return { ...o, paymentMethod: p?.method ?? null, payUrl: canPay ? p.payUrl : null };
    });
  }
}
