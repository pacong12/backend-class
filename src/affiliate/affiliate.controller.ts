import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../common/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';

@ApiTags('Affiliate')
@ApiBearerAuth()
@Controller('affiliate')
export class AffiliateController {
  constructor(private readonly prisma: PrismaService) {}

  /** Dashboard is scoped by the authenticated account; no user-supplied affiliate id is accepted. */
  @Get('me')
  async dashboard(@CurrentUser() user: AuthUser) {
    const coupons = await this.prisma.coupon.findMany({
      where: { affiliateUserId: user.id },
      orderBy: { code: 'asc' },
      select: {
        id: true, code: true, affiliateName: true, commissionPercent: true, isActive: true,
        orders: {
          orderBy: { createdAt: 'desc' },
          select: {
            orderNo: true, status: true, total: true, createdAt: true, paidAt: true,
            bundle: { select: { title: true } },
            items: { take: 1, select: { product: { select: { title: true } } } },
          },
        },
      },
    });
    return {
      coupons: coupons.map(({ orders, ...coupon }) => ({
        ...coupon,
        paidCount: orders.filter((o) => o.status === 'PAID').length,
        paidRevenue: orders.filter((o) => o.status === 'PAID').reduce((sum, o) => sum + o.total, 0),
        commissionDue: orders.filter((o) => o.status === 'PAID').reduce((sum, o) => sum + Math.floor(o.total * coupon.commissionPercent / 100), 0),
        // Yang terjual: satu kelas atau satu paket bundel
        orders: orders.map(({ bundle, items, ...o }) => ({
          ...o,
          item: bundle ? { kind: 'BUNDLE' as const, title: bundle.title } : { kind: 'COURSE' as const, title: items[0]?.product.title ?? null },
        })),
      })),
    };
  }
}
