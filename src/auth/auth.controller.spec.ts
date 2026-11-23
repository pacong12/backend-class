import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../common/decorators.js';
import { AccountService } from './account.service.js';
import { AuthController } from './auth.controller.js';
import { ForgotPasswordDto, UpdateProfileDto } from './auth.dto.js';

const user = { id: 'u1', email: 'budi@a.com', role: 'USER' as const };

function setup() {
  const prisma = { user: { update: vi.fn(async ({ data }: any) => ({ id: 'u1', ...data })), findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'u1', emailVerifiedAt: null }) }, order: { findMany: vi.fn().mockResolvedValue([]) } };
  const auth = { requestPasswordReset: vi.fn() };
  const account = new AccountService(prisma as any);
  return { ctrl: new AuthController(auth as any, account, {} as any, {} as any), account, prisma, auth };
}

describe('Akun member (AuthController + AccountService)', () => {
  it('forgot-password terbuka tanpa login; profil & riwayat butuh login', () => {
    const isPublic = (m: keyof AuthController) => Reflect.getMetadata(IS_PUBLIC_KEY, AuthController.prototype[m]);
    expect(isPublic('forgotPassword')).toBe(true);
    expect(isPublic('updateMe')).toBeUndefined();
    expect(isPublic('myOrders')).toBeUndefined();
  });

  it('forgot-password selalu sukses tanpa membedakan email terdaftar atau tidak', async () => {
    const { ctrl, auth } = setup();
    await expect(ctrl.forgotPassword({ email: 'siapa@saja.com' })).resolves.toBeUndefined();
    expect(auth.requestPasswordReset).toHaveBeenCalledWith('siapa@saja.com');
  });

  describe('PATCH /auth/me', () => {
    it('hanya mengubah akun sendiri, nama di-trim', async () => {
      const { account, prisma } = setup();
      await account.updateProfile(user, { name: '  Budi Baru ' });
      expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { name: 'Budi Baru' }, select: expect.any(Object) });
    });

    it('phone null menghapus nomor HP', async () => {
      const { account, prisma } = setup();
      await account.updateProfile(user, { phone: null });
      expect(prisma.user.update.mock.calls[0][0].data).toEqual({ phone: null });
    });

    it('tanpa perubahan → 400', async () => {
      const { account } = setup();
      await expect(account.updateProfile(user, {})).rejects.toBeInstanceOf(BadRequestException);
    });

    it('DTO: email & role tidak bisa diubah sendiri, nomor HP divalidasi', async () => {
      const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
      const v = (value: unknown) => pipe.transform(value, { type: 'body', metatype: UpdateProfileDto });
      await expect(v({ role: 'SUPERADMIN' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(v({ email: 'lain@a.com' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(v({ phone: '12ab' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(v({ name: '' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(v({ phone: '+6281234567890' })).resolves.toMatchObject({ phone: '+6281234567890' });
      await expect(pipe.transform({ email: 'bukan-email' }, { type: 'body', metatype: ForgotPasswordDto })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('GET /auth/me/orders', () => {
    const order = (over: Record<string, unknown>, payment: Record<string, unknown> | null) => ({
      orderNo: 'INV-1', status: 'PENDING', total: 150000, items: [], ...over,
      payments: payment ? [{ payUrl: 'https://pay.test/x', method: null, expiresAt: new Date(Date.now() + 60_000), ...payment }] : [],
    });

    it('email terverifikasi: order milik akun + order tamu dengan email yang sama (dibeli sebelum akun dibuat)', async () => {
      const { account, prisma } = setup();
      await account.orders({ ...user, emailVerified: true });
      expect(prisma.order.findMany.mock.calls[0][0].where).toEqual({ OR: [{ userId: 'u1' }, { buyerEmail: 'budi@a.com' }] });
    });

    it('email belum terverifikasi: hanya order milik akun (pendaftar email orang lain tidak melihat order pemiliknya)', async () => {
      const { account, prisma } = setup();
      await account.orders({ ...user, emailVerified: false });
      expect(prisma.order.findMany.mock.calls[0][0].where).toEqual({ OR: [{ userId: 'u1' }] });
    });

    it('link bayar hanya untuk order PENDING yang belum kedaluwarsa', async () => {
      const { account, prisma } = setup();
      prisma.order.findMany.mockResolvedValue([
        order({ orderNo: 'A' }, {}),
        order({ orderNo: 'B' }, { expiresAt: new Date(Date.now() - 1000) }),
        order({ orderNo: 'C', status: 'PAID' }, { method: 'QRIS' }),
        order({ orderNo: 'D' }, null),
      ]);
      const res = await account.orders(user);
      expect(res.map((o: any) => [o.orderNo, o.payUrl, o.paymentMethod])).toEqual([
        ['A', 'https://pay.test/x', null], ['B', null, null], ['C', null, 'QRIS'], ['D', null, null],
      ]);
      expect(res[0]).not.toHaveProperty('payments');
    });
  });
});
