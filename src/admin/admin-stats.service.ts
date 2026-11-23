import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY = 86_400_000;
const STATUSES = ['PENDING', 'PAID', 'EXPIRED', 'FAILED', 'REFUNDED'] as const;

/** Tanggal kalender (YYYY-MM-DD) dari sebuah waktu, menurut zona waktu bisnis. */
export function localDate(d: Date, timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

@Injectable()
export class AdminStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  get timeZone() {
    return this.config.get<string>('APP_TIMEZONE')?.trim() || 'Asia/Jakarta';
  }

  async summary(q: { from?: Date; to?: Date }) {
    const to = q.to ?? new Date();
    const from = q.from ?? new Date(to.getTime() - 30 * DAY);
    if (from >= to) throw new BadRequestException('"from" harus sebelum "to".');
    if (to.getTime() - from.getTime() > 366 * DAY) throw new BadRequestException('Rentang maksimal 366 hari.');
    const tz = this.timeZone;
    const paidInRange: Prisma.OrderWhereInput = { paidAt: { gte: from, lt: to } };

    const [byStatus, paid, refunded, newUsers, activeMembers, daily, top] = await Promise.all([
      this.prisma.order.groupBy({ by: ['status'], where: { createdAt: { gte: from, lt: to } }, _count: { _all: true } }),
      this.prisma.order.aggregate({ where: { ...paidInRange, status: { in: ['PAID', 'REFUNDED'] } }, _sum: { total: true, discount: true }, _count: { _all: true } }),
      // Nominal yang benar-benar dikembalikan (refund bisa sebagian), untuk order yang lunas di rentang ini
      this.prisma.refund.aggregate({ where: { order: paidInRange }, _sum: { amount: true }, _count: { _all: true } }),
      this.prisma.user.count({ where: { role: 'USER', createdAt: { gte: from, lt: to } } }),
      this.prisma.enrollment
        .findMany({ where: { status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, distinct: ['userId'], select: { userId: true } })
        .then((r) => r.length),
      // Kolom waktu disimpan UTC tanpa zona; dikonversi ke zona bisnis sebelum dikelompokkan per hari
      this.prisma.$queryRaw<{ day: string; orders: bigint; revenue: bigint | null }[]>`
        SELECT to_char(date_trunc('day', ("paidAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS day,
               count(*) AS orders, sum(total) AS revenue
        FROM "Order"
        WHERE status = 'PAID' AND "paidAt" >= ${from} AND "paidAt" < ${to}
        GROUP BY 1 ORDER BY 1`,
      this.prisma.$queryRaw<{ slug: string; title: string; orders: bigint; revenue: bigint | null }[]>`
        SELECT p.slug, p.title, count(DISTINCT o.id) AS orders, sum(o.total) AS revenue
        FROM "Order" o JOIN "OrderItem" i ON i."orderId" = o.id JOIN "Product" p ON p.id = i."productId"
        WHERE o.status = 'PAID' AND o."paidAt" >= ${from} AND o."paidAt" < ${to}
        GROUP BY p.id ORDER BY revenue DESC NULLS LAST, orders DESC LIMIT 10`,
    ]);

    const counts = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<(typeof STATUSES)[number], number>;
    for (const row of byStatus) counts[row.status] = row._count._all;
    const created = Object.values(counts).reduce((a, b) => a + b, 0);

    const gross = paid._sum.total ?? 0;
    const refundedTotal = refunded._sum.amount ?? 0;
    const paidCount = paid._count._all;
    const netCount = paidCount - refunded._count._all;

    return {
      range: { from, to, timeZone: tz },
      revenue: { gross, refunded: refundedTotal, net: gross - refundedTotal, couponDiscount: paid._sum.discount ?? 0 },
      orders: {
        created,
        byStatus: counts,
        paid: paidCount,
        // Order gratis (kupon 100%) ikut dihitung lunas
        conversionRate: created ? Math.round((counts.PAID / created) * 1000) / 10 : 0,
        averageOrderValue: netCount > 0 ? Math.round((gross - refundedTotal) / netCount) : 0,
      },
      users: { newBuyers: newUsers, activeMembers },
      topProducts: top.map((t) => ({ slug: t.slug, title: t.title, orders: Number(t.orders), revenue: Number(t.revenue ?? 0) })),
      daily: this.fillDays(from, to, tz, daily),
    };
  }

  /** Seri harian lengkap (hari tanpa penjualan bernilai 0) supaya grafik tidak bolong. */
  private fillDays(from: Date, to: Date, tz: string, rows: { day: string; orders: bigint; revenue: bigint | null }[]) {
    const byDay = new Map(rows.map((r) => [r.day, r]));
    const out: { date: string; orders: number; revenue: number }[] = [];
    const last = localDate(new Date(to.getTime() - 1), tz);
    // Melangkah setengah hari lalu buang tanggal kembar: aman untuk zona waktu dengan pergeseran jam
    for (let t = from.getTime(); out.length < 400; t += DAY / 2) {
      const d = localDate(new Date(t), tz);
      if (out.at(-1)?.date === d) continue;
      const r = byDay.get(d);
      out.push({ date: d, orders: Number(r?.orders ?? 0), revenue: Number(r?.revenue ?? 0) });
      if (d === last) break;
    }
    return out;
  }
}
