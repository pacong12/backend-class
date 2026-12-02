import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Public, Roles, type AuthUser } from '../common/decorators.js';
import { AffiliateOrdersQuery, CreatePayoutDto } from './affiliate.dto.js';
import { AffiliateService } from './affiliate.service.js';

@ApiTags('Affiliate')
@ApiBearerAuth()
@Controller('affiliate')
export class AffiliateController {
  constructor(private readonly affiliate: AffiliateService) {}

  /** Dashboard kreator, dibatasi akun yang login (tidak menerima id afiliasi dari klien). */
  @Get('me')
  dashboard(@CurrentUser() user: AuthUser) {
    return this.affiliate.dashboard(user.id);
  }

  /** Semua order berkomisi, berhalaman (?page, ?pageSize, ?couponId) */
  @Get('me/orders')
  orders(@CurrentUser() user: AuthUser, @Query() q: AffiliateOrdersQuery) {
    return this.affiliate.orders(user.id, q);
  }

  /** Riwayat pembayaran komisi ke kreator */
  @Get('me/payouts')
  payouts(@CurrentUser() user: AuthUser) {
    return this.affiliate.payouts(user.id);
  }
}

@ApiTags('Referal')
@Controller('referral')
export class ReferralController {
  constructor(private readonly affiliate: AffiliateService) {}

  /** Info publik kode referal (?ref=KODE di tautan afiliasi); tanpa data pribadi afiliasi */
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':code')
  referral(@Param('code') code: string) {
    return this.affiliate.referral(code);
  }
}

@ApiTags('Admin · afiliasi')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@Controller('admin')
export class AdminAffiliateController {
  constructor(private readonly affiliate: AffiliateService) {}

  /** Akun afiliasi beserta komisi didapat, sudah dibayar, dan sisa yang harus dibayar */
  @Get('affiliates')
  affiliates() {
    return this.affiliate.affiliates();
  }

  @Get('affiliates/:userId/payouts')
  payouts(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.affiliate.payouts(userId);
  }

  /** Catat pembayaran komisi (per transfer); maksimal sebesar sisa saldo */
  @Post('affiliates/:userId/payouts')
  createPayout(@CurrentUser() u: AuthUser, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: CreatePayoutDto) {
    return this.affiliate.createPayout(u, userId, dto);
  }

  @Delete('affiliate-payouts/:id')
  @HttpCode(204)
  async deletePayout(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.affiliate.deletePayout(u, id);
  }
}
