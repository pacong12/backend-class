import { Prisma } from '../generated/prisma/client.js';
import { EXPIRED_BUYER_NAME, expiredBuyerEmail, RETENTION, RetentionService } from './retention.service.js';
import { RetentionJobs } from './retention.jobs.js';

const NOW = new Date('2026-12-01T02:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

function setup() {
  const tx = { order: { update: vi.fn() }, payment: { updateMany: vi.fn() }, $executeRaw: vi.fn() };
  const prisma = {
    order: { findMany: vi.fn().mockResolvedValue([]) },
    session: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
    userToken: { deleteMany: vi.fn().mockResolvedValue({ count: 3 }) },
    auditLog: { updateMany: vi.fn().mockResolvedValue({ count: 4 }) },
    $executeRaw: vi.fn().mockResolvedValue(5),
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return { service: new RetentionService(prisma as any), prisma, tx };
}

describe('RetentionService', () => {
  it('order tak dibayar melewati masa simpan: identitas & catatan DOKU dihapus, nominal tetap', async () => {
    const s = setup();
    s.prisma.order.findMany
      .mockResolvedValueOnce([{ id: 'o1', payments: [{ invoiceNo: 'INV-1' }, { invoiceNo: 'INV-1M1' }] }])
      .mockResolvedValueOnce([]);
    const r = await s.service.run(NOW);
    expect(s.prisma.order.findMany.mock.calls[0][0].where).toEqual({
      status: { in: ['EXPIRED', 'FAILED'] }, createdAt: { lt: daysAgo(RETENTION.unpaidOrderDays) }, NOT: { buyerEmail: { endsWith: '@deleted.invalid' } },
    });
    expect(s.tx.order.update).toHaveBeenCalledWith({ where: { id: 'o1' }, data: { buyerEmail: expiredBuyerEmail('o1'), buyerName: EXPIRED_BUYER_NAME, buyerPhone: null } });
    expect(s.tx.payment.updateMany).toHaveBeenCalledWith({ where: { orderId: { in: ['o1'] } }, data: { rawResponse: Prisma.DbNull, payUrl: null } });
    expect(s.tx.$executeRaw.mock.calls[0][1]).toEqual(['INV-1', 'INV-1M1']);
    expect(r.unpaidOrders).toBe(1);
  });

  it('order lunas & refund tidak pernah disentuh', async () => {
    const s = setup();
    await s.service.run(NOW);
    expect(s.prisma.order.findMany.mock.calls[0][0].where.status).toEqual({ in: ['EXPIRED', 'FAILED'] });
  });

  it('sesi kedaluwarsa/dicabut & tautan email lama dihapus', async () => {
    const s = setup();
    const r = await s.service.run(NOW);
    expect(s.prisma.session.deleteMany).toHaveBeenCalledWith({ where: { OR: [{ expiresAt: { lt: NOW } }, { revokedAt: { lt: daysAgo(7) } }] } });
    expect(s.prisma.userToken.deleteMany).toHaveBeenCalledWith({ where: { OR: [{ expiresAt: { lt: NOW } }, { usedAt: { lt: daysAgo(1) } }] } });
    expect(r).toMatchObject({ sessions: 2, tokens: 3 });
  });

  it('isi webhook lama dihapus (nomor invoice tetap) & meta audit lama dikosongkan', async () => {
    const s = setup();
    const r = await s.service.run(NOW);
    const [sql, cutoff] = s.prisma.$executeRaw.mock.calls[0];
    expect(sql.join('?')).toMatch(/jsonb_build_object\('redacted', true, 'invoice_number'.*NOT \("payload" \? 'redacted'\)/s);
    expect(cutoff).toEqual(daysAgo(RETENTION.webhookPayloadDays));
    expect(s.prisma.auditLog.updateMany).toHaveBeenCalledWith({
      where: { createdAt: { lt: daysAgo(RETENTION.auditMetaDays) }, NOT: { meta: { equals: Prisma.AnyNull } } }, data: { meta: Prisma.DbNull },
    });
    expect(r).toMatchObject({ webhookPayloads: 5, auditMeta: 4 });
  });
});

describe('RetentionJobs', () => {
  it('error tidak menghentikan aplikasi', async () => {
    const retention = { run: vi.fn().mockRejectedValue(new Error('db down')) };
    await expect(new RetentionJobs(retention as any).applyRetention()).resolves.toBeUndefined();
  });
});
