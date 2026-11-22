import { BadRequestException, ConflictException, NotFoundException, ValidationPipe, type Type } from '@nestjs/common';
import { ROLES_KEY } from '../common/decorators.js';
import { AdminCommerceController } from './admin-commerce.controller.js';
import * as D from './admin-commerce.dto.js';

const actor = { id: 'admin-1', email: 'admin@a.com', role: 'SUPERADMIN' as const };

function setup() {
  const prisma = {
    order: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), aggregate: vi.fn().mockResolvedValue({ _sum: { total: null } }), findUnique: vi.fn() },
    coupon: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(async ({ data }: any) => ({ id: 'c1', ...data })), update: vi.fn(async ({ data }: any) => ({ id: 'c1', ...data })), delete: vi.fn() },
    auditLog: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
  };
  const audit = { log: vi.fn() };
  return { ctrl: new AdminCommerceController(prisma as any, audit as any), prisma, audit };
}

describe('AdminCommerceController', () => {
  it('dibatasi untuk SUPERADMIN', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminCommerceController)).toEqual(['SUPERADMIN']);
  });

  describe('orders', () => {
    it('menyusun filter dan omzet hanya dari order PAID', async () => {
      const s = setup();
      s.prisma.order.aggregate.mockResolvedValue({ _sum: { total: 250000 } });
      const from = new Date('2026-11-01');
      const res = await s.ctrl.orders({ status: 'PAID' as any, productId: 'p1', from, search: 'inv' });

      const where = s.prisma.order.findMany.mock.calls[0][0].where;
      expect(where).toMatchObject({ status: 'PAID', items: { some: { productId: 'p1' } }, createdAt: { gte: from } });
      expect(where.OR).toHaveLength(3);
      expect(s.prisma.order.aggregate.mock.calls[0][0].where.status).toBe('PAID');
      expect(res.paidRevenue).toBe(250000);
    });

    it('omzet 0 bila belum ada order PAID', async () => {
      const s = setup();
      await expect(s.ctrl.orders({})).resolves.toMatchObject({ paidRevenue: 0, total: 0 });
    });

    it('404 untuk order yang tidak ada', async () => {
      const s = setup();
      s.prisma.order.findUnique.mockResolvedValue(null);
      await expect(s.ctrl.order('x')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('kupon', () => {
    const base = { code: 'HEMAT', type: 'PERCENT' as any, value: 20 };

    it('PERCENT lebih dari 100 ditolak saat dibuat', async () => {
      const s = setup();
      await expect(s.ctrl.createCoupon(actor, { ...base, value: 101 })).rejects.toBeInstanceOf(BadRequestException);
      expect(s.prisma.coupon.create).not.toHaveBeenCalled();
    });

    it('FIXED boleh lebih dari 100', async () => {
      const s = setup();
      await expect(s.ctrl.createCoupon(actor, { ...base, type: 'FIXED' as any, value: 50000 })).resolves.toMatchObject({ value: 50000 });
    });

    it('validFrom harus sebelum validUntil', async () => {
      const s = setup();
      await expect(s.ctrl.createCoupon(actor, { ...base, validFrom: new Date('2027-01-01'), validUntil: new Date('2026-01-01') }))
        .rejects.toBeInstanceOf(BadRequestException);
    });

    it('update menggabungkan nilai lama: ganti FIXED 25000 ke PERCENT ditolak', async () => {
      const s = setup();
      s.prisma.coupon.findUnique.mockResolvedValue({ id: 'c1', type: 'FIXED', value: 25000, validFrom: null, validUntil: null });
      await expect(s.ctrl.updateCoupon(actor, 'c1', { type: 'PERCENT' as any })).rejects.toThrow('maksimal 100');
    });

    it('update memeriksa rentang tanggal terhadap nilai lama', async () => {
      const s = setup();
      s.prisma.coupon.findUnique.mockResolvedValue({ id: 'c1', type: 'FIXED', value: 1, validFrom: new Date('2027-06-01'), validUntil: null });
      await expect(s.ctrl.updateCoupon(actor, 'c1', { validUntil: new Date('2027-01-01') })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('kupon yang sudah dipakai di order tidak bisa dihapus', async () => {
      const s = setup();
      s.prisma.coupon.findUnique.mockResolvedValue({ id: 'c1', code: 'HEMAT', _count: { orders: 3 } });
      await expect(s.ctrl.deleteCoupon(actor, 'c1')).rejects.toBeInstanceOf(ConflictException);
      expect(s.prisma.coupon.delete).not.toHaveBeenCalled();
    });

    it('kupon yang belum dipakai dihapus dan dicatat', async () => {
      const s = setup();
      s.prisma.coupon.findUnique.mockResolvedValue({ id: 'c1', code: 'HEMAT', _count: { orders: 0 } });
      await s.ctrl.deleteCoupon(actor, 'c1');
      expect(s.prisma.coupon.delete).toHaveBeenCalledWith({ where: { id: 'c1' } });
      expect(s.audit.log).toHaveBeenCalledWith('admin-1', 'coupon.delete', 'Coupon', 'c1', { code: 'HEMAT' });
    });
  });

  it('audit log: filter aksi memakai awalan', async () => {
    const s = setup();
    await s.ctrl.auditLogs({ action: 'order.', targetType: 'Order' });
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

  it('enum DTO sama dengan enum Prisma', async () => {
    const E = await import('../generated/prisma/enums.js');
    const U = await import('./admin-users.dto.js');
    expect(Object.values(D.OrderStatusDto).sort()).toEqual(Object.values(E.OrderStatus).sort());
    expect(Object.values(D.CouponTypeDto).sort()).toEqual(Object.values(E.CouponType).sort());
    expect(Object.values(U.RoleDto).sort()).toEqual(Object.values(E.Role).sort());
    expect(Object.values(U.EnrollmentStatusDto).sort()).toEqual(Object.values(E.EnrollmentStatus).sort());
  });
});
