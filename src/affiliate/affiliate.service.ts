import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import { paged, pageArgs, type PageQueryDto } from '../common/pagination.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminWriter } from '../admin/admin-writer.service.js';

/** Order yang menghasilkan komisi: lunas, atau direfund sebagian (komisi sudah disesuaikan, refund penuh = 0). */
const EARNING = { status: { in: ['PAID' as const, 'REFUNDED' as const] } };

const ORDER_SELECT = {
  orderNo: true, status: true, total: true, createdAt: true, paidAt: true, affiliateCommission: true, couponId: true,
  bundle: { select: { title: true } },
  items: { take: 1, select: { product: { select: { title: true } }, otherProduct: { select: { title: true } } } },
} as const;

type OrderRow = {
  orderNo: string; status: string; total: number; createdAt: Date; paidAt: Date | null; affiliateCommission: number; couponId: string | null;
  bundle: { title: string } | null; items: { product: { title: string } | null; otherProduct: { title: string } | null }[];
};

/** Tanpa data pembeli: kreator hanya melihat nomor order, nominal, komisi, dan apa yang terjual. */
const orderView = ({ bundle, items, affiliateCommission, ...o }: OrderRow) => ({
  ...o,
  commission: affiliateCommission,
  item: bundle ? { kind: 'BUNDLE' as const, title: bundle.title } : items[0]?.otherProduct ? { kind: 'OTHER' as const, title: items[0].otherProduct.title } : { kind: 'COURSE' as const, title: items[0]?.product?.title ?? null },
});

/**
 * Komisi afiliasi. Komisi tiap order dibekukan saat lunas (Order.affiliateCommission, ikut disesuaikan saat
 * refund), jadi mengubah persen kupon tidak mengubah penjualan lama. Saldo = komisi didapat − pembayaran.
 */
@Injectable()
export class AffiliateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly writer: AdminWriter,
  ) {}

  async balance(userId: string) {
    const [earned, paid] = await Promise.all([
      this.prisma.order.aggregate({ where: { affiliateUserId: userId, ...EARNING }, _sum: { affiliateCommission: true } }),
      this.prisma.affiliatePayout.aggregate({ where: { affiliateUserId: userId }, _sum: { amount: true } }),
    ]);
    const e = earned._sum.affiliateCommission ?? 0;
    const p = paid._sum.amount ?? 0;
    return { earned: e, paid: p, due: e - p };
  }

  /** Dashboard kreator: saldo, kupon miliknya dengan angka penjualan, dan 20 order terbaru per kupon. */
  async dashboard(userId: string) {
    const coupons = await this.prisma.coupon.findMany({
      where: { affiliateUserId: userId },
      orderBy: { code: 'asc' },
      select: { id: true, code: true, affiliateName: true, commissionPercent: true, isActive: true },
    });
    const couponIds = coupons.map((c) => c.id);
    const mine = { affiliateUserId: userId, couponId: { in: couponIds } };
    const [paid, earned, recent, summary] = await Promise.all([
      this.prisma.order.groupBy({ by: ['couponId'], where: { ...mine, status: 'PAID' }, _count: { _all: true }, _sum: { total: true } }),
      this.prisma.order.groupBy({ by: ['couponId'], where: { ...mine, ...EARNING }, _sum: { affiliateCommission: true } }),
      Promise.all(coupons.map((c) => this.prisma.order.findMany({
        where: { affiliateUserId: userId, couponId: c.id, ...EARNING }, orderBy: { paidAt: 'desc' }, take: 20, select: ORDER_SELECT,
      }))),
      this.balance(userId),
    ]);
    return {
      summary,
      coupons: coupons.map((c, i) => {
        const p = paid.find((x) => x.couponId === c.id);
        return {
          ...c,
          paidCount: p?._count._all ?? 0,
          paidRevenue: p?._sum.total ?? 0,
          /** Komisi yang didapat dari kupon ini (sebelum dikurangi pembayaran; saldo ada di summary) */
          commissionDue: earned.find((x) => x.couponId === c.id)?._sum.affiliateCommission ?? 0,
          orders: recent[i].map(orderView),
        };
      }),
    };
  }

  /** Semua order berkomisi milik kreator, terbaru dulu, berhalaman; opsional satu kupon. */
  async orders(userId: string, q: PageQueryDto & { couponId?: string }) {
    const p = pageArgs(q);
    const where = { affiliateUserId: userId, ...EARNING, ...(q.couponId ? { couponId: q.couponId } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({ where, orderBy: { paidAt: 'desc' }, skip: p.skip, take: p.take, select: ORDER_SELECT }),
      this.prisma.order.count({ where }),
    ]);
    return paged(rows.map(orderView), total, p);
  }

  payouts(userId: string) {
    return this.prisma.affiliatePayout.findMany({
      where: { affiliateUserId: userId },
      orderBy: { paidAt: 'desc' },
      select: { id: true, amount: true, paidAt: true, note: true, createdAt: true },
    });
  }

  /** Info publik kode referal: hanya kupon afiliasi yang aktif dan dalam masa berlaku. */
  async referral(code: string) {
    const now = new Date();
    const c = await this.prisma.coupon.findUnique({
      where: { code: code.trim().toUpperCase() },
      select: { code: true, type: true, value: true, appliesTo: true, productId: true, affiliateUserId: true, isActive: true, validFrom: true, validUntil: true },
    });
    if (!c || !c.isActive || !c.affiliateUserId || (c.validFrom && c.validFrom > now) || (c.validUntil && c.validUntil < now)) {
      throw new NotFoundException('Kode referal tidak ditemukan.');
    }
    return { code: c.code, type: c.type, value: c.value, appliesTo: c.appliesTo, productId: c.productId };
  }

  // ───────── Admin ─────────
  /** Semua akun afiliasi dengan saldo komisinya (dibayar & belum). */
  async affiliates() {
    const users = await this.prisma.user.findMany({
      where: { OR: [{ role: 'AFFILIATE' }, { affiliateOrders: { some: {} } }] },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, email: true, role: true, isActive: true },
    });
    const ids = users.map((u) => u.id);
    const [earned, paid] = await Promise.all([
      this.prisma.order.groupBy({ by: ['affiliateUserId'], where: { affiliateUserId: { in: ids }, ...EARNING }, _sum: { affiliateCommission: true }, _count: { _all: true } }),
      this.prisma.affiliatePayout.groupBy({ by: ['affiliateUserId'], where: { affiliateUserId: { in: ids } }, _sum: { amount: true } }),
    ]);
    return users.map((u) => {
      const e = earned.find((x) => x.affiliateUserId === u.id);
      const p = paid.find((x) => x.affiliateUserId === u.id)?._sum.amount ?? 0;
      const total = e?._sum.affiliateCommission ?? 0;
      return { ...u, orderCount: e?._count._all ?? 0, earned: total, paid: p, due: total - p };
    });
  }

  /** Catat satu pembayaran komisi (transfer); tidak boleh melebihi saldo yang belum dibayar. */
  async createPayout(actor: AuthUser, userId: string, dto: { amount: number; paidAt?: Date; note?: string | null }) {
    if (!(await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } }))) throw new NotFoundException('Akun afiliasi tidak ditemukan.');
    const { due } = await this.balance(userId);
    if (dto.amount > due) throw new BadRequestException(`Pembayaran melebihi saldo komisi yang belum dibayar (${due}).`);
    return this.writer.save(actor, 'affiliate.payout', 'AffiliatePayout', () =>
      this.prisma.affiliatePayout.create({
        data: { affiliateUserId: userId, amount: dto.amount, paidAt: dto.paidAt ?? new Date(), note: dto.note?.trim() || null, actorId: actor.id },
        select: { id: true, amount: true, paidAt: true, note: true, createdAt: true },
      }), { affiliateUserId: userId, amount: dto.amount });
  }

  /** Hapus pembayaran yang salah catat. */
  async deletePayout(actor: AuthUser, id: string) {
    const p = await this.prisma.affiliatePayout.findUnique({ where: { id }, select: { affiliateUserId: true, amount: true } });
    if (!p) throw new NotFoundException('Pembayaran tidak ditemukan.');
    await this.writer.run(actor, 'affiliate.payout.delete', 'AffiliatePayout', id, () => this.prisma.affiliatePayout.delete({ where: { id } }), p);
  }
}
