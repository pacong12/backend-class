import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles, type AuthUser } from '../common/decorators.js';
import * as D from './admin-commerce.dto.js';
import { AdminCommerceService } from './admin-commerce.service.js';

@ApiTags('Admin · order, kupon, audit')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@Controller('admin')
export class AdminCommerceController {
  constructor(private readonly commerce: AdminCommerceService) {}

  /** Daftar order (filter status/produk/tanggal/pencarian) + total omzet order PAID yang cocok */
  @Get('orders')
  orders(@Query() q: D.ListOrdersQuery) {
    return this.commerce.orders(q);
  }

  /** Detail order: item, pembayaran, enrollment, kupon, pembeli */
  @Get('orders/:id')
  order(@Param('id', ParseUUIDPipe) id: string) {
    return this.commerce.order(id);
  }

  @Get('coupons')
  coupons() {
    return this.commerce.coupons();
  }

  @Post('coupons')
  createCoupon(@CurrentUser() u: AuthUser, @Body() dto: D.CreateCouponDto) {
    return this.commerce.createCoupon(u, dto);
  }

  @Patch('coupons/:id')
  updateCoupon(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateCouponDto) {
    return this.commerce.updateCoupon(u, id, dto);
  }

  /** 409 bila kupon sudah dipakai di order — nonaktifkan saja dengan isActive=false */
  @Delete('coupons/:id')
  @HttpCode(204)
  async deleteCoupon(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.commerce.deleteCoupon(u, id);
  }

  /** Paket bundel promo + harga satuan (worth) dan jumlah terjual */
  @Get('bundles')
  bundles() {
    return this.commerce.bundles();
  }

  @Post('bundles')
  createBundle(@CurrentUser() u: AuthUser, @Body() dto: D.CreateBundleDto) {
    return this.commerce.createBundle(u, dto);
  }

  @Patch('bundles/:id')
  updateBundle(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateBundleDto) {
    return this.commerce.updateBundle(u, id, dto);
  }

  /** 409 bila bundel sudah pernah dipesan — nonaktifkan saja dengan isActive=false */
  @Delete('bundles/:id')
  @HttpCode(204)
  async deleteBundle(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.commerce.deleteBundle(u, id);
  }

  /** Riwayat perubahan oleh admin & sistem; `action` = awalan, mis. "order." */
  @Get('audit-logs')
  auditLogs(@Query() q: D.ListAuditQuery) {
    return this.commerce.auditLogs(q);
  }
}
