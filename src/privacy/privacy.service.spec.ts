import { ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { Prisma } from '../generated/prisma/client.js';
import { ANONYMIZED_NAME, anonymizedEmail, PrivacyService } from './privacy.service.js';
import { testPassword } from '../test-utils/passwords.js';
import { encryptField } from '../common/field-crypto.js';

const RIGHT = testPassword();

const user = (over: Record<string, unknown> = {}) => ({ id: 'u1', email: 'budi@a.com', name: 'Budi', role: 'USER', ...over });

function setup() {
  const del = () => ({ deleteMany: vi.fn() });
  const tx = {
    order: { findMany: vi.fn().mockResolvedValue([{ id: 'o1', payments: [{ invoiceNo: 'INV-1' }, { invoiceNo: 'INV-1M1' }] }, { id: 'o2', payments: [{ invoiceNo: 'INV-2' }] }]), updateMany: vi.fn() },
    payment: { updateMany: vi.fn() },
    orderItem: { updateMany: vi.fn() },
    refund: { updateMany: vi.fn() },
    session: del(), userToken: del(), lessonProgress: del(), checklistProgress: del(), enrollment: del(), loginThrottle: del(), brandProfile: del(), promptFavorite: del(),
    auditLog: { updateMany: vi.fn(), create: vi.fn() },
    coupon: { updateMany: vi.fn() }, affiliatePayout: { updateMany: vi.fn() },
    user: { update: vi.fn() },
    $executeRaw: vi.fn(),
  };
  const prisma = {
    user: { findUnique: vi.fn().mockResolvedValue(user()), count: vi.fn().mockResolvedValue(1) },
    order: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const mail = { send: vi.fn().mockResolvedValue(true), brand: 'Kelas' };
  return { service: new PrivacyService(prisma as any, mail as any), prisma, tx, mail };
}

describe('PrivacyService.anonymize', () => {
  it('identitas di akun & order diganti; transaksi tetap ada', async () => {
    const s = setup();
    await s.service.anonymize('u1', { actorId: 'admin-1', by: 'admin' });
    expect(s.tx.order.findMany.mock.calls[0][0].where).toEqual({ OR: [{ userId: 'u1' }, { buyerEmail: 'budi@a.com' }] });
    expect(s.tx.order.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['o1', 'o2'] } }, data: { buyerEmail: anonymizedEmail('u1'), buyerName: ANONYMIZED_NAME, buyerPhone: null },
    });
    expect(s.tx.user.update.mock.calls[0][0].data).toMatchObject({ email: 'deleted+u1@deleted.invalid', name: ANONYMIZED_NAME, phone: null, isActive: false });
    expect(s.tx.user.update.mock.calls[0][0].data.passwordHash).toMatch(/^\$argon2/);
  });

  it('data pembeli di catatan DOKU dibersihkan', async () => {
    const s = setup();
    await s.service.anonymize('u1', { actorId: 'u1', by: 'self' });
    expect(s.tx.payment.updateMany).toHaveBeenCalledWith({ where: { orderId: { in: ['o1', 'o2'] } }, data: { rawResponse: Prisma.DbNull, payUrl: null } });
    expect(s.tx.orderItem.updateMany).toHaveBeenCalledWith({ where: { orderId: { in: ['o1', 'o2'] } }, data: { brief: null, deliveryNote: null } });
    expect(s.tx.refund.updateMany).toHaveBeenCalledWith({ where: { orderId: { in: ['o1', 'o2'] } }, data: { reason: '[dihapus: permintaan pemilik data]' } });
    const sql = s.tx.$executeRaw.mock.calls[0];
    expect(sql[0].join('?')).toMatch(/UPDATE "PaymentWebhookEvent".*jsonb_build_object\('redacted', true/s);
    // Termasuk percobaan bayar setelah ganti metode (<orderNo>M1)
    expect(sql[1]).toEqual(['INV-1', 'INV-1M1', 'INV-2']);
  });

  it('aktivitas, sesi, akses, kunci login, dan meta audit dihapus', async () => {
    const s = setup();
    await s.service.anonymize('u1', { actorId: 'u1', by: 'self' });
    for (const m of ['session', 'userToken', 'lessonProgress', 'checklistProgress', 'enrollment', 'brandProfile', 'promptFavorite'] as const) {
      expect(s.tx[m].deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    }
    expect(s.tx.loginThrottle.deleteMany).toHaveBeenCalledWith({ where: { key: 'budi@a.com' } });
    // Akun afiliasi: nama di kupon & catatan transfer dibersihkan
    expect(s.tx.coupon.updateMany).toHaveBeenCalledWith({ where: { affiliateUserId: 'u1' }, data: { affiliateName: null } });
    expect(s.tx.affiliatePayout.updateMany).toHaveBeenCalledWith({ where: { affiliateUserId: 'u1' }, data: { note: null } });
    expect(s.tx.auditLog.updateMany).toHaveBeenCalledWith({ where: { targetType: 'User', targetId: 'u1' }, data: { meta: Prisma.DbNull } });
    // Audit refund menyalin alasan refund
    expect(s.tx.auditLog.updateMany).toHaveBeenCalledWith({ where: { targetType: 'Order', targetId: { in: ['o1', 'o2'] } }, data: { meta: Prisma.DbNull } });
  });

  it('dicatat di audit log & konfirmasi dikirim ke email asli', async () => {
    const s = setup();
    await s.service.anonymize('u1', { actorId: 'admin-1', by: 'admin' });
    expect(s.tx.auditLog.create.mock.calls[0][0].data).toMatchObject({ actorId: 'admin-1', action: 'user.anonymize', targetId: 'u1', meta: { by: 'admin', orders: 2 } });
    expect(s.mail.send.mock.calls[0][0]).toBe('budi@a.com');
    expect(s.mail.send.mock.calls[0][1].subject).toBe('Akun kamu sudah dihapus');
  });

  it('tanpa order: catatan DOKU tidak disentuh', async () => {
    const s = setup();
    s.tx.order.findMany.mockResolvedValue([]);
    await s.service.anonymize('u1', { actorId: 'u1', by: 'self' });
    expect(s.tx.$executeRaw).not.toHaveBeenCalled();
  });

  it.each([
    ['user tidak ada', null, NotFoundException],
    ['sudah dihapus', user({ email: 'deleted+u1@deleted.invalid' }), ConflictException],
  ])('ditolak bila %s', async (_, row, Err) => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue(row);
    await expect(s.service.anonymize('u1', { actorId: 'a', by: 'admin' })).rejects.toBeInstanceOf(Err);
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('superadmin terakhir tidak bisa dihapus', async () => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue(user({ role: 'SUPERADMIN' }));
    s.prisma.user.count.mockResolvedValue(0);
    await expect(s.service.anonymize('u1', { actorId: 'u1', by: 'self' })).rejects.toThrow('Superadmin terakhir');
  });
});

describe('PrivacyService.deleteOwnAccount', () => {
  it('password salah → 401, tidak ada yang dihapus', async () => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue({ passwordHash: await argon2.hash(RIGHT) });
    await expect(s.service.deleteOwnAccount('u1', testPassword())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('PrivacyService.exportData', () => {
  it('email belum terverifikasi: order tamu dengan email yang sama tidak ikut diekspor (memuat nama & HP orang lain)', async () => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'budi@a.com', emailVerifiedAt: null, sessions: [] });
    await s.service.exportData('u1');
    expect(s.prisma.order.findMany.mock.calls[0][0].where).toEqual({ OR: [{ userId: 'u1' }] });
  });

  it('memuat order yang dibeli sebelum akun dibuat (lewat email)', async () => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'budi@a.com', emailVerifiedAt: new Date(), phone: encryptField('628123'), sessions: [{ ip: encryptField('1.2.3.4'), userAgent: null }] });
    s.prisma.order.findMany.mockResolvedValue([{ orderNo: 'INV-1', buyerPhone: encryptField('628123') }]);
    const d = await s.service.exportData('u1');
    // Salinan data untuk pemiliknya berisi nilai asli, bukan ciphertext
    expect(d).toMatchObject({ phone: '628123', sessions: [{ ip: '1.2.3.4', userAgent: null }], orders: [{ buyerPhone: '628123' }] });
    expect(s.prisma.order.findMany.mock.calls[0][0].where).toEqual({ OR: [{ userId: 'u1' }, { buyerEmail: 'budi@a.com' }] });
    expect(d).toHaveProperty('exportedAt');
    expect(d).toHaveProperty('orders');
  });
});
