import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles, type AuthUser } from '../common/decorators.js';
import { paged, pageArgs } from '../common/pagination.js';
import { mapPrismaErrors } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import * as D from './admin-commerce.dto.js';
import { AuditService } from './audit.service.js';

@ApiTags('Admin · order, kupon, audit')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@Controller('admin')
export class AdminCommerceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ───────── Order ─────────
  @Get('orders')
  async orders(@Query() q: D.ListOrdersQuery) {
    const p = pageArgs(q);
    const where: Prisma.OrderWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.productId ? { items: { some: { productId: q.productId } } } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
      ...(q.search
        ? {
            OR: [
              { orderNo: { contains: q.search, mode: 'insensitive' } },
              { buyerEmail: { contains: q.search, mode: 'insensitive' } },
              { buyerName: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [items, total, revenue] = await Promise.all([
      this.prisma.order.findMany({
        where, orderBy: { createdAt: 'desc' }, skip: p.skip, take: p.take,
        select: {
          id: true, orderNo: true, buyerEmail: true, buyerName: true, total: true, discount: true, status: true, createdAt: true, paidAt: true,
          items: { select: { planCode: true, product: { select: { title: true } } } },
        },
      }),
      this.prisma.order.count({ where }),
      this.prisma.order.aggregate({ where: { ...where, status: 'PAID' }, _sum: { total: true } }),
    ]);
    return { ...paged(items, total, p), paidRevenue: revenue._sum.total ?? 0 };
  }

  @Get('orders/:id')
  async order(@Param('id', ParseUUIDPipe) id: string) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        items: { include: { product: { select: { slug: true, title: true } } } },
        payments: { orderBy: { createdAt: 'asc' } },
        enrollments: { select: { id: true, status: true, planCode: true, tier: true } },
        coupon: { select: { code: true, type: true, value: true } },
        user: { select: { id: true, email: true, name: true } },
      },
    });
    if (!order) throw new NotFoundException('Order tidak ditemukan.');
    return order;
  }

  // ───────── Kupon ─────────
  @Get('coupons')
  coupons() {
    return this.prisma.coupon.findMany({ orderBy: { code: 'asc' }, include: { product: { select: { slug: true, title: true } } } });
  }

  @Post('coupons')
  async createCoupon(@CurrentUser() u: AuthUser, @Body() dto: D.CreateCouponDto) {
    this.assertValue(dto.type, dto.value);
    this.assertWindow(dto.validFrom, dto.validUntil);
    const c = await mapPrismaErrors(() => this.prisma.coupon.create({ data: dto }));
    await this.audit.log(u.id, 'coupon.create', 'Coupon', c.id, { code: c.code });
    return c;
  }

  @Patch('coupons/:id')
  async updateCoupon(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateCouponDto) {
    const current = await this.prisma.coupon.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Kupon tidak ditemukan.');
    this.assertValue(dto.type ?? current.type, dto.value ?? current.value);
    this.assertWindow(dto.validFrom !== undefined ? dto.validFrom : current.validFrom, dto.validUntil !== undefined ? dto.validUntil : current.validUntil);
    const c = await mapPrismaErrors(() => this.prisma.coupon.update({ where: { id }, data: dto }));
    await this.audit.log(u.id, 'coupon.update', 'Coupon', id, { changes: dto });
    return c;
  }

  /** Kupon yang sudah pernah dipakai tidak dihapus (riwayat order tetap utuh); nonaktifkan saja. */
  @Delete('coupons/:id')
  @HttpCode(204)
  async deleteCoupon(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const c = await this.prisma.coupon.findUnique({ where: { id }, include: { _count: { select: { orders: true } } } });
    if (!c) throw new NotFoundException('Kupon tidak ditemukan.');
    if (c._count.orders > 0) throw new ConflictException('Kupon sudah dipakai di order; nonaktifkan saja (isActive: false).');
    await this.prisma.coupon.delete({ where: { id } });
    await this.audit.log(u.id, 'coupon.delete', 'Coupon', id, { code: c.code });
  }

  private assertValue(type: string, value: number) {
    if (type === 'PERCENT' && value > 100) throw new BadRequestException('Diskon persen maksimal 100.');
  }

  private assertWindow(from?: Date | null, until?: Date | null) {
    if (from && until && from >= until) throw new BadRequestException('validFrom harus sebelum validUntil.');
  }

  // ───────── Audit log ─────────
  @Get('audit-logs')
  async auditLogs(@Query() q: D.ListAuditQuery) {
    const p = pageArgs(q);
    const where: Prisma.AuditLogWhereInput = {
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.targetType ? { targetType: q.targetType } : {}),
      ...(q.targetId ? { targetId: q.targetId } : {}),
      ...(q.action ? { action: { startsWith: q.action } } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where, orderBy: { createdAt: 'desc' }, skip: p.skip, take: p.take,
        include: { actor: { select: { email: true, name: true } } },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return paged(items, total, p);
  }
}
