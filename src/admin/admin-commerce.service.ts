import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import { paged, pageArgs } from '../common/pagination.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type * as D from './admin-commerce.dto.js';
import { AdminWriter } from './admin-writer.service.js';
import { decryptJson, decryptProps } from '../common/field-crypto.js';
import { itemView } from '../payments/order-item-view.js';

/** Order, kupon, dan audit log untuk panel admin. */
@Injectable()
export class AdminCommerceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly writer: AdminWriter,
  ) {}

  // ───────── Order ─────────
  async orders(q: D.ListOrdersQuery) {
    const p = pageArgs(q);
    const where: Prisma.OrderWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.productId ? { items: { some: { productId: q.productId } } } : {}),
      ...(q.affiliateUserId ? { affiliateUserId: q.affiliateUserId } : {}),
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
          affiliateCommission: true, affiliate: { select: { id: true, name: true, email: true } },
          items: { select: { planCode: true, otherProductId: true, product: { select: { title: true } }, otherProduct: { select: { title: true, kind: true } } } },
        },
      }),
      this.prisma.order.count({ where }),
      this.prisma.order.aggregate({ where: { ...where, status: 'PAID' }, _sum: { total: true } }),
    ]);
    return { ...paged(items.map((o) => ({ ...o, items: o.items.map(itemView) })), total, p), paidRevenue: revenue._sum.total ?? 0 };
  }

  async order(id: string) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        items: { include: { product: { select: { slug: true, title: true } }, otherProduct: { select: { id: true, slug: true, title: true, kind: true } } } },
        purchases: { select: { id: true, status: true, otherProductId: true } },
        payments: { orderBy: { createdAt: 'asc' } },
        enrollments: { select: { id: true, status: true, planCode: true, tier: true } },
        coupon: { select: { code: true, type: true, value: true } },
        user: { select: { id: true, email: true, name: true } },
        affiliate: { select: { id: true, name: true, email: true } },
        refund: { select: { amount: true, reason: true, createdAt: true, actor: { select: { email: true, name: true } } } },
      },
    });
    if (!order) throw new NotFoundException('Order tidak ditemukan.');
    // viewTokenHash & header tanda tangan DOKU tidak perlu di layar admin
    const { viewTokenHash: _token, ...rest } = order;
    return {
      ...decryptProps(rest, 'buyerPhone'),
      items: order.items.map(itemView),
      payments: order.payments.map((p) => ({ ...p, rawResponse: withoutHeaders(decryptJson(p.rawResponse)) })),
    };
  }

  // ───────── Kupon ─────────
  /** usedCount = jumlah order lunas yang memakai kupon (order yang di-refund tidak dihitung). */
  async coupons() {
    const [rows, paidOrders] = await Promise.all([
      this.prisma.coupon.findMany({
        orderBy: { code: 'asc' },
        include: { product: { select: { slug: true, title: true } }, requiresBundle: { select: { slug: true, title: true } } },
      }),
      this.prisma.order.groupBy({
        by: ['couponId'],
        where: { couponId: { not: null }, status: 'PAID' },
        _count: { _all: true },
        _sum: { total: true },
      }),
    ]);
    const totals = new Map(paidOrders.map((order) => [order.couponId, order]));
    return rows.map((coupon) => {
      const paid = totals.get(coupon.id);
      return { ...coupon, usedCount: paid?._count._all ?? 0, paidRevenue: paid?._sum.total ?? 0 };
    });
  }

  /** Syarat bundel hanya untuk kupon upgrade, dan bundelnya harus ada. */
  private async assertUpgradeScope(appliesTo: 'ANY' | 'UPGRADE', requiresBundleId?: string | null) {
    if (!requiresBundleId) return;
    if (appliesTo !== 'UPGRADE') throw new BadRequestException('Syarat bundel hanya untuk kupon upgrade (appliesTo UPGRADE).');
    if (!(await this.prisma.bundle.findUnique({ where: { id: requiresBundleId }, select: { id: true } }))) {
      throw new BadRequestException('Bundel untuk syarat kupon tidak ditemukan.');
    }
  }

  async createCoupon(actor: AuthUser, dto: D.CreateCouponDto) {
    assertCouponValue(dto.type, dto.value);
    assertWindow(dto.validFrom, dto.validUntil);
    await this.assertAffiliate(dto.affiliateUserId);
    await this.assertUpgradeScope(dto.appliesTo ?? 'ANY', dto.requiresBundleId);
    return this.writer.save(actor, 'coupon.create', 'Coupon', () => this.prisma.coupon.create({ data: dto }), { code: dto.code });
  }

  /** Aturan nilai & rentang tanggal dicek terhadap gabungan nilai lama dan perubahan. */
  async updateCoupon(actor: AuthUser, id: string, dto: D.UpdateCouponDto) {
    const current = await this.prisma.coupon.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Kupon tidak ditemukan.');
    assertCouponValue(dto.type ?? current.type, dto.value ?? current.value);
    assertWindow(dto.validFrom !== undefined ? dto.validFrom : current.validFrom, dto.validUntil !== undefined ? dto.validUntil : current.validUntil);
    await this.assertAffiliate(dto.affiliateUserId);
    await this.assertUpgradeScope(dto.appliesTo ?? current.appliesTo, dto.requiresBundleId !== undefined ? dto.requiresBundleId : current.requiresBundleId);
    return this.writer.save(actor, 'coupon.update', 'Coupon', () => this.prisma.coupon.update({ where: { id }, data: dto }), { changes: dto });
  }

  private async assertAffiliate(userId?: string | null) {
    if (!userId) return;
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (!user || user.role !== 'AFFILIATE') throw new BadRequestException('Akun yang dipilih harus memiliki peran Affiliate.');
  }

  /** Kupon yang sudah pernah dipakai tidak dihapus (riwayat order tetap utuh); nonaktifkan saja. */
  async deleteCoupon(actor: AuthUser, id: string) {
    const c = await this.prisma.coupon.findUnique({ where: { id }, include: { _count: { select: { orders: true } } } });
    if (!c) throw new NotFoundException('Kupon tidak ditemukan.');
    if (c._count.orders > 0) throw new ConflictException('Kupon sudah dipakai di order; nonaktifkan saja (isActive: false).');
    await this.writer.run(actor, 'coupon.delete', 'Coupon', id, () => this.prisma.coupon.delete({ where: { id } }), { code: c.code });
  }

  // ───────── Paket bundel ─────────
  async bundles() {
    const rows = await this.prisma.bundle.findMany({
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      include: {
        items: {
          include: {
            plan: { select: { id: true, code: true, name: true, tier: true, price: true, product: { select: { id: true, slug: true, title: true } } } },
            otherProduct: { select: { id: true, slug: true, kind: true, title: true, price: true } },
          },
        },
        _count: { select: { orders: { where: { status: 'PAID' } } } },
      },
    });
    return rows.map(({ _count, items, ...b }) => ({
      ...b,
      /** Kelas di dalam bundel (paketnya) */
      plans: items.flatMap((i) => (i.plan ? [i.plan] : [])),
      /** Produk lain (DOWNLOAD/SERVICE) di dalam bundel */
      otherProducts: items.flatMap((i) => (i.otherProduct ? [i.otherProduct] : [])),
      worth: items.reduce((t, i) => t + (i.plan?.price ?? i.otherProduct?.price ?? 0), 0),
      soldCount: _count.orders,
    }));
  }

  /** Paket harus ada dan masing-masing dari kelas yang berbeda. */
  private async assertBundlePlans(planIds: string[]) {
    const plans = await this.prisma.productPlan.findMany({ where: { id: { in: planIds } }, select: { id: true, productId: true } });
    if (plans.length !== planIds.length) throw new BadRequestException('Ada paket yang tidak ditemukan.');
    if (new Set(plans.map((p) => p.productId)).size !== plans.length) throw new BadRequestException('Satu kelas hanya boleh satu paket di dalam bundel.');
  }

  /** Produk lain harus ada dan berjenis DOWNLOAD (jasa butuh brief saat checkout, belum didukung di bundel). */
  private async assertBundleOthers(ids: string[]) {
    const rows = await this.prisma.otherProduct.findMany({ where: { id: { in: ids } }, select: { id: true, kind: true } });
    if (rows.length !== ids.length) throw new BadRequestException('Ada produk lain yang tidak ditemukan.');
    if (rows.some((r) => r.kind !== 'DOWNLOAD')) throw new BadRequestException('Hanya produk unduhan (DOWNLOAD) yang boleh masuk bundel.');
  }

  private assertBundleSize(planIds: string[], otherIds: string[]) {
    if (planIds.length + otherIds.length < 2) throw new BadRequestException('Bundel minimal berisi 2 item.');
  }

  async createBundle(actor: AuthUser, dto: D.CreateBundleDto) {
    const { planIds = [], otherProductIds = [], ...data } = dto;
    this.assertBundleSize(planIds, otherProductIds);
    if (planIds.length) await this.assertBundlePlans(planIds);
    if (otherProductIds.length) await this.assertBundleOthers(otherProductIds);
    return this.writer.save(actor, 'bundle.create', 'Bundle', () =>
      this.prisma.bundle.create({ data: { ...data, items: { create: bundleItems(planIds, otherProductIds) } } }), { slug: dto.slug });
  }

  async updateBundle(actor: AuthUser, id: string, dto: D.UpdateBundleDto) {
    const current = await this.prisma.bundle.findUnique({ where: { id }, select: { items: { select: { planId: true, otherProductId: true } } } });
    if (!current) throw new NotFoundException('Paket bundel tidak ditemukan.');
    const { planIds, otherProductIds, ...data } = dto;
    const touchItems = planIds !== undefined || otherProductIds !== undefined;
    // Yang tidak dikirim tetap seperti sekarang
    const plans = planIds ?? current.items.flatMap((i) => (i.planId ? [i.planId] : []));
    const others = otherProductIds ?? current.items.flatMap((i) => (i.otherProductId ? [i.otherProductId] : []));
    if (touchItems) {
      this.assertBundleSize(plans, others);
      if (planIds?.length) await this.assertBundlePlans(planIds);
      if (otherProductIds?.length) await this.assertBundleOthers(otherProductIds);
    }
    return this.writer.save(actor, 'bundle.update', 'Bundle', () =>
      this.prisma.bundle.update({
        where: { id },
        data: { ...data, ...(touchItems ? { items: { deleteMany: {}, create: bundleItems(plans, others) } } : {}) },
      }), { changes: dto });
  }

  /** Bundel yang sudah pernah dipesan tidak dihapus (riwayat order tetap utuh); nonaktifkan saja. */
  async deleteBundle(actor: AuthUser, id: string) {
    const b = await this.prisma.bundle.findUnique({ where: { id }, include: { _count: { select: { orders: true } } } });
    if (!b) throw new NotFoundException('Paket bundel tidak ditemukan.');
    if (b._count.orders > 0) throw new ConflictException('Bundel sudah pernah dipesan; nonaktifkan saja (isActive: false).');
    await this.writer.run(actor, 'bundle.delete', 'Bundle', id, () => this.prisma.bundle.delete({ where: { id } }), { slug: b.slug });
  }

  // ───────── Audit log ─────────
  async auditLogs(q: D.ListAuditQuery) {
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

function assertCouponValue(type: string, value: number) {
  if (type === 'PERCENT' && value > 100) throw new BadRequestException('Diskon persen maksimal 100.');
}

function assertWindow(from?: Date | null, until?: Date | null) {
  if (from && until && from >= until) throw new BadRequestException('validFrom harus sebelum validUntil.');
}

/** Respons DOKU tersimpan tanpa bagian `headers` (berisi tanda tangan request) */
function withoutHeaders(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const { headers: _headers, ...rest } = raw as Record<string, unknown>;
  return rest;
}

const bundleItems = (planIds: string[], otherProductIds: string[]) => [
  ...planIds.map((planId) => ({ planId })),
  ...otherProductIds.map((otherProductId) => ({ otherProductId })),
];
