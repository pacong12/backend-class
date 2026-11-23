import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import { paged, pageArgs } from '../common/pagination.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type * as D from './admin-commerce.dto.js';
import { AdminWriter } from './admin-writer.service.js';
import { decryptJson, decryptProps } from '../common/field-crypto.js';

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

  async order(id: string) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        items: { include: { product: { select: { slug: true, title: true } } } },
        payments: { orderBy: { createdAt: 'asc' } },
        enrollments: { select: { id: true, status: true, planCode: true, tier: true } },
        coupon: { select: { code: true, type: true, value: true } },
        user: { select: { id: true, email: true, name: true } },
        refund: { select: { amount: true, reason: true, createdAt: true, actor: { select: { email: true, name: true } } } },
      },
    });
    if (!order) throw new NotFoundException('Order tidak ditemukan.');
    // viewTokenHash & header tanda tangan DOKU tidak perlu di layar admin
    const { viewTokenHash: _token, ...rest } = order;
    return {
      ...decryptProps(rest, 'buyerPhone'),
      payments: order.payments.map((p) => ({ ...p, rawResponse: withoutHeaders(decryptJson(p.rawResponse)) })),
    };
  }

  // ───────── Kupon ─────────
  /** usedCount = jumlah order lunas yang memakai kupon (order yang di-refund tidak dihitung). */
  async coupons() {
    const rows = await this.prisma.coupon.findMany({
      orderBy: { code: 'asc' },
      include: { product: { select: { slug: true, title: true } }, _count: { select: { orders: { where: { status: 'PAID' } } } } },
    });
    return rows.map(({ _count, ...c }) => ({ ...c, usedCount: _count.orders }));
  }

  async createCoupon(actor: AuthUser, dto: D.CreateCouponDto) {
    assertCouponValue(dto.type, dto.value);
    assertWindow(dto.validFrom, dto.validUntil);
    return this.writer.save(actor, 'coupon.create', 'Coupon', () => this.prisma.coupon.create({ data: dto }), { code: dto.code });
  }

  /** Aturan nilai & rentang tanggal dicek terhadap gabungan nilai lama dan perubahan. */
  async updateCoupon(actor: AuthUser, id: string, dto: D.UpdateCouponDto) {
    const current = await this.prisma.coupon.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Kupon tidak ditemukan.');
    assertCouponValue(dto.type ?? current.type, dto.value ?? current.value);
    assertWindow(dto.validFrom !== undefined ? dto.validFrom : current.validFrom, dto.validUntil !== undefined ? dto.validUntil : current.validUntil);
    return this.writer.save(actor, 'coupon.update', 'Coupon', () => this.prisma.coupon.update({ where: { id }, data: dto }), { changes: dto });
  }

  /** Kupon yang sudah pernah dipakai tidak dihapus (riwayat order tetap utuh); nonaktifkan saja. */
  async deleteCoupon(actor: AuthUser, id: string) {
    const c = await this.prisma.coupon.findUnique({ where: { id }, include: { _count: { select: { orders: true } } } });
    if (!c) throw new NotFoundException('Kupon tidak ditemukan.');
    if (c._count.orders > 0) throw new ConflictException('Kupon sudah dipakai di order; nonaktifkan saja (isActive: false).');
    await this.writer.run(actor, 'coupon.delete', 'Coupon', id, () => this.prisma.coupon.delete({ where: { id } }), { code: c.code });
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
