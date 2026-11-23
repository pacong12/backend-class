import { BadRequestException } from '@nestjs/common';
import { ROLES_KEY } from '../common/decorators.js';
import { AdminStatsController } from './admin-stats.controller.js';
import { AdminStatsService, localDate } from './admin-stats.service.js';

function setup(tz?: string) {
  const prisma = {
    order: {
      groupBy: vi.fn().mockResolvedValue([{ status: 'PAID', _count: { _all: 3 } }, { status: 'EXPIRED', _count: { _all: 1 } }]),
      aggregate: vi.fn().mockResolvedValueOnce({ _sum: { total: 400000, discount: 50000 }, _count: { _all: 4 } }),
    },
    refund: { aggregate: vi.fn().mockResolvedValue({ _sum: { amount: 100000 }, _count: { _all: 1 } }) },
    user: { count: vi.fn().mockResolvedValue(2) },
    enrollment: { findMany: vi.fn().mockResolvedValue([{ userId: 'a' }, { userId: 'b' }]) },
    $queryRaw: vi.fn()
      .mockResolvedValueOnce([{ day: '2026-11-21', orders: 2n, revenue: 250000n }])
      .mockResolvedValueOnce([{ slug: 'k', title: 'K', orders: 3n, revenue: 300000n }]),
  };
  const config = { get: (k: string) => (k === 'APP_TIMEZONE' ? tz : undefined) };
  return { service: new AdminStatsService(prisma as any, config as any), prisma };
}

describe('AdminStatsService', () => {
  it('hanya untuk SUPERADMIN', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminStatsController)).toEqual(['SUPERADMIN']);
  });

  it('menghitung omzet bersih, konversi, rata-rata order, dan mengubah BigInt ke number', async () => {
    const { service } = setup();
    const r = await service.summary({ from: new Date('2026-11-19T17:00:00Z'), to: new Date('2026-11-22T17:00:00Z') });
    expect(r.revenue).toEqual({ gross: 400000, refunded: 100000, net: 300000, couponDiscount: 50000 });
    expect(r.orders).toMatchObject({ created: 4, paid: 4, conversionRate: 75, averageOrderValue: 100000 });
    expect(r.orders.byStatus).toEqual({ PENDING: 0, PAID: 3, EXPIRED: 1, FAILED: 0, REFUNDED: 0 });
    expect(r.users).toEqual({ newBuyers: 2, activeMembers: 2 });
    expect(r.topProducts).toEqual([{ slug: 'k', title: 'K', orders: 3, revenue: 300000 }]);
  });

  it('omzet bersih memakai nominal refund sebenarnya (refund sebagian)', async () => {
    const { service, prisma } = setup();
    prisma.refund.aggregate.mockResolvedValue({ _sum: { amount: 25000 }, _count: { _all: 1 } });
    const r = await service.summary({ from: new Date('2026-11-01'), to: new Date('2026-11-20') });
    expect(r.revenue).toMatchObject({ gross: 400000, refunded: 25000, net: 375000 });
    expect(prisma.refund.aggregate.mock.calls[0][0].where).toEqual({ order: { paidAt: { gte: expect.any(Date), lt: expect.any(Date) } } });
  });

  it('seri harian lengkap per hari WIB, hari kosong bernilai 0', async () => {
    const { service } = setup();
    const r = await service.summary({ from: new Date('2026-11-19T17:00:00Z'), to: new Date('2026-11-22T17:00:00Z') });
    expect(r.daily).toEqual([
      { date: '2026-11-20', orders: 0, revenue: 0 },
      { date: '2026-11-21', orders: 2, revenue: 250000 },
      { date: '2026-11-22', orders: 0, revenue: 0 },
    ]);
  });

  it('default 30 hari terakhir; zona waktu dari APP_TIMEZONE', async () => {
    const { service } = setup('Asia/Makassar');
    const r = await service.summary({});
    expect(r.range.to.getTime() - r.range.from.getTime()).toBe(30 * 86_400_000);
    expect(r.range.timeZone).toBe('Asia/Makassar');
    expect(r.daily.length).toBeGreaterThanOrEqual(30);
  });

  it.each([
    ['from setelah to', { from: new Date('2026-11-22'), to: new Date('2026-11-01') }],
    ['rentang lebih dari 366 hari', { from: new Date('2024-01-01'), to: new Date('2026-01-01') }],
  ])('400 bila %s', async (_, q) => {
    await expect(setup().service.summary(q)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('tanpa order: semua angka 0, tidak membagi dengan nol', async () => {
    const { service, prisma } = setup();
    prisma.order.groupBy.mockResolvedValue([]);
    prisma.order.aggregate.mockReset().mockResolvedValue({ _sum: { total: null, discount: null }, _count: { _all: 0 } });
    prisma.refund.aggregate.mockResolvedValue({ _sum: { amount: null }, _count: { _all: 0 } });
    prisma.$queryRaw.mockReset().mockResolvedValue([]);
    const r = await service.summary({});
    expect(r.revenue).toEqual({ gross: 0, refunded: 0, net: 0, couponDiscount: 0 });
    expect(r.orders).toMatchObject({ conversionRate: 0, averageOrderValue: 0 });
  });
});

describe('localDate', () => {
  it.each([
    ['2026-11-20T16:59:59Z', 'Asia/Jakarta', '2026-11-20'],
    ['2026-11-20T17:00:00Z', 'Asia/Jakarta', '2026-11-21'], // tengah malam WIB
    ['2026-11-20T16:00:00Z', 'Asia/Jayapura', '2026-11-21'], // WIT = UTC+9
    ['2026-11-20T16:00:00Z', 'UTC', '2026-11-20'],
  ])('%s di %s → %s', (iso, tz, out) => {
    expect(localDate(new Date(iso), tz)).toBe(out);
  });
});
