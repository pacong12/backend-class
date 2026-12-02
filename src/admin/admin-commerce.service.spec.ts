import { BadRequestException, ConflictException, NotFoundException, ValidationPipe, type Type } from '@nestjs/common';
import { ROLES_KEY } from '../common/decorators.js';
import { AdminCommerceController } from './admin-commerce.controller.js';
import { AdminCommerceService } from './admin-commerce.service.js';
import { AdminWriter } from './admin-writer.service.js';
import * as D from './admin-commerce.dto.js';

const actor = { id: 'admin-1', email: 'admin@a.com', role: 'SUPERADMIN' as const };

function setup() {
  const prisma = {
    order: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), aggregate: vi.fn().mockResolvedValue({ _sum: { total: null } }), findUnique: vi.fn(), groupBy: vi.fn() },
    coupon: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(async ({ data }: any) => ({ id: 'c1', ...data })), update: vi.fn(async ({ data }: any) => ({ id: 'c1', ...data })), delete: vi.fn() },
    auditLog: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
  };
  const audit = { log: vi.fn() };
  return { svc: new AdminCommerceService(prisma as any, new AdminWriter(audit as any)), prisma, audit };
}

describe('AdminCommerceService', () => {
  it('dibatasi untuk SUPERADMIN', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminCommerceController)).toEqual(['SUPERADMIN']);
  });

  describe('orders', () => {
    it('detail order tanpa viewTokenHash dan header tanda tangan DOKU', async () => {
      const { svc, prisma } = setup();
      prisma.order.findUnique.mockResolvedValue({ id: 'o1', buyerPhone: null, viewTokenHash: 'abc', items: [], payments: [{ id: 'p1', rawResponse: { headers: { signature: 'HMACSHA256=x' }, response: { ok: 1 } } }] });
      const o: any = await svc.order('o1');
      expect(o).not.toHaveProperty('viewTokenHash');
      expect(o.payments[0].rawResponse).toEqual({ response: { ok: 1 } });
    });

    it('menyusun filter dan omzet hanya dari order PAID', async () => {
      const s = setup();
      s.prisma.order.aggregate.mockResolvedValue({ _sum: { total: 250000 } });
      const from = new Date('2026-11-01');
      const res = await s.svc.orders({ status: 'PAID' as any, productId: 'p1', from, search: 'inv' });

      const where = s.prisma.order.findMany.mock.calls[0][0].where;
      expect(where).toMatchObject({ status: 'PAID', items: { some: { productId: 'p1' } }, createdAt: { gte: from } });
      expect(where.OR).toHaveLength(3);
      expect(s.prisma.order.aggregate.mock.calls[0][0].where.status).toBe('PAID');
      expect(res.paidRevenue).toBe(250000);
    });

    it('filter affiliateUserId dan field afiliasi ikut dipilih', async () => {
      const s = setup();
      await s.svc.orders({ affiliateUserId: 'a1' });
      const arg = s.prisma.order.findMany.mock.calls[0][0];
      expect(arg.where.affiliateUserId).toBe('a1');
      expect(arg.select.affiliate).toEqual({ select: { id: true, name: true, email: true } });
      expect(arg.select.affiliateCommission).toBe(true);
    });

    it('omzet 0 bila belum ada order PAID', async () => {
      const s = setup();
      await expect(s.svc.orders({})).resolves.toMatchObject({ paidRevenue: 0, total: 0 });
    });

    it('404 untuk order yang tidak ada', async () => {
      const s = setup();
      s.prisma.order.findUnique.mockResolvedValue(null);
      await expect(s.svc.order('x')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('kupon', () => {
    const base = { code: 'HEMAT', type: 'PERCENT' as any, value: 20 };

    it('menampilkan jumlah dan nilai order lunas per kode affiliate', async () => {
      const { svc, prisma } = setup();
      prisma.coupon.findMany.mockResolvedValue([
        { id: 'c1', code: 'KREATOR', affiliateName: 'Kreator A' },
        { id: 'c2', code: 'BARU', affiliateName: 'Kreator B' },
      ]);
      prisma.order.groupBy.mockResolvedValue([{ couponId: 'c1', _count: { _all: 2 }, _sum: { total: 180000 } }]);
      expect(await svc.coupons()).toEqual([
        { id: 'c1', code: 'KREATOR', affiliateName: 'Kreator A', usedCount: 2, paidRevenue: 180000 },
        { id: 'c2', code: 'BARU', affiliateName: 'Kreator B', usedCount: 0, paidRevenue: 0 },
      ]);
      expect(prisma.order.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: { couponId: { not: null }, status: 'PAID' } }));
    });

    it('PERCENT lebih dari 100 ditolak saat dibuat', async () => {
      const s = setup();
      await expect(s.svc.createCoupon(actor, { ...base, value: 101 })).rejects.toBeInstanceOf(BadRequestException);
      expect(s.prisma.coupon.create).not.toHaveBeenCalled();
    });

    it('FIXED boleh lebih dari 100', async () => {
      const s = setup();
      await expect(s.svc.createCoupon(actor, { ...base, type: 'FIXED' as any, value: 50000 })).resolves.toMatchObject({ value: 50000 });
    });

    it('validFrom harus sebelum validUntil', async () => {
      const s = setup();
      await expect(s.svc.createCoupon(actor, { ...base, validFrom: new Date('2027-01-01'), validUntil: new Date('2026-01-01') }))
        .rejects.toBeInstanceOf(BadRequestException);
    });

    it('update menggabungkan nilai lama: ganti FIXED 25000 ke PERCENT ditolak', async () => {
      const s = setup();
      s.prisma.coupon.findUnique.mockResolvedValue({ id: 'c1', type: 'FIXED', value: 25000, validFrom: null, validUntil: null });
      await expect(s.svc.updateCoupon(actor, 'c1', { type: 'PERCENT' as any })).rejects.toThrow('maksimal 100');
    });

    it('update memeriksa rentang tanggal terhadap nilai lama', async () => {
      const s = setup();
      s.prisma.coupon.findUnique.mockResolvedValue({ id: 'c1', type: 'FIXED', value: 1, validFrom: new Date('2027-06-01'), validUntil: null });
      await expect(s.svc.updateCoupon(actor, 'c1', { validUntil: new Date('2027-01-01') })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('kupon yang sudah dipakai di order tidak bisa dihapus', async () => {
      const s = setup();
      s.prisma.coupon.findUnique.mockResolvedValue({ id: 'c1', code: 'HEMAT', _count: { orders: 3 } });
      await expect(s.svc.deleteCoupon(actor, 'c1')).rejects.toBeInstanceOf(ConflictException);
      expect(s.prisma.coupon.delete).not.toHaveBeenCalled();
    });

    it('kupon yang belum dipakai dihapus dan dicatat', async () => {
      const s = setup();
      s.prisma.coupon.findUnique.mockResolvedValue({ id: 'c1', code: 'HEMAT', _count: { orders: 0 } });
      await s.svc.deleteCoupon(actor, 'c1');
      expect(s.prisma.coupon.delete).toHaveBeenCalledWith({ where: { id: 'c1' } });
      expect(s.audit.log).toHaveBeenCalledWith('admin-1', 'coupon.delete', 'Coupon', 'c1', { code: 'HEMAT' });
    });
  });

  it('audit log: filter aksi memakai awalan', async () => {
    const s = setup();
    await s.svc.auditLogs({ action: 'order.', targetType: 'Order' });
    expect(s.prisma.auditLog.findMany.mock.calls[0][0].where).toEqual({ action: { startsWith: 'order.' }, targetType: 'Order' });
  });
});

describe('DTO commerce & users', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const validate = (metatype: Type, value: unknown, type: 'body' | 'query' = 'body') => pipe.transform(value, { type, metatype });

  it('kode kupon dinormalkan ke huruf besar', async () => {
    await expect(validate(D.CreateCouponDto, { code: ' hemat20 ', type: 'FIXED', value: 1000 })).resolves.toMatchObject({ code: 'HEMAT20' });
  });

  it.each([0, -5, 10.5])('nilai kupon FIXED %s ditolak (regresi bug ValidateIf)', async (value) => {
    await expect(validate(D.CreateCouponDto, { code: 'HEMAT', type: 'FIXED', value })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('query string diubah ke tipe yang benar', async () => {
    const U = await import('./admin-users.dto.js');
    await expect(validate(U.ListUsersQuery, { page: '2', pageSize: '50', isActive: 'false' }, 'query'))
      .resolves.toMatchObject({ page: 2, pageSize: 50, isActive: false });
    await expect(validate(U.ListUsersQuery, { pageSize: '101' }, 'query')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('email user baru dinormalkan', async () => {
    const U = await import('./admin-users.dto.js');
    await expect(validate(U.CreateUserDto, { email: '  Budi@Contoh.COM ', name: 'B' })).resolves.toMatchObject({ email: 'budi@contoh.com' });
  });

});
