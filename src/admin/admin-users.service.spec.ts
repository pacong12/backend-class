import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AdminUsersService } from './admin-users.service.js';
import { testPassword } from '../test-utils/passwords.js';

const HASH = testPassword('hash');

const actor = { id: 'admin-1', email: 'admin@a.com', role: 'SUPERADMIN' as const };
const row = (over: Record<string, unknown> = {}) => ({ id: 'u1', email: 'u@a.com', name: 'U', role: 'USER', isActive: true, ...over });

function setup() {
  const tx = {
    user: { update: vi.fn(async ({ where, data }: any) => ({ ...row(), ...where, ...data })) },
    session: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
  };
  const prisma = {
    user: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn().mockResolvedValue({ email: 'u@a.com', name: 'U' }), findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), create: vi.fn() },
    session: { count: vi.fn().mockResolvedValue(0), updateMany: vi.fn().mockResolvedValue({ count: 3 }) },
    productPlan: { findUnique: vi.fn() },
    enrollment: { findUnique: vi.fn(), findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), upsert: vi.fn(async ({ create }: any) => ({ id: 'e1', ...create })), update: vi.fn(async ({ data }: any) => ({ id: 'e1', ...data })) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const auth = { hashPassword: vi.fn().mockResolvedValue(HASH), createPasswordToken: vi.fn().mockResolvedValue('tok123') };
  const mail = { send: vi.fn().mockResolvedValue(true), brand: 'Kelas Uji' };
  const audit = { log: vi.fn() };
  const config = { get: vi.fn().mockReturnValue('https://kelas.test') };
  const service = new AdminUsersService(prisma as any, auth as any, mail as any, audit as any, config as any);
  return { service, prisma, tx, auth, mail, audit };
}

describe('AdminUsersService.update – aturan keamanan', () => {
  it('404 bila user tidak ada', async () => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue(null);
    await expect(s.service.update(actor, 'x', { name: 'A' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([
    ['mengubah role sendiri', { role: 'USER' }],
    ['menonaktifkan diri sendiri', { isActive: false }],
  ])('menolak %s', async (_, dto) => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue(row({ id: actor.id, role: 'SUPERADMIN' }));
    await expect(s.service.update(actor, actor.id, dto as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('boleh mengubah nama sendiri, dan role yang dikirim sama tidak dianggap perubahan', async () => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue(row({ id: actor.id, role: 'SUPERADMIN' }));
    await expect(s.service.update(actor, actor.id, { name: 'Baru', role: 'SUPERADMIN' as any })).resolves.toBeDefined();
    expect(s.tx.session.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['menurunkan', { role: 'USER' }],
    ['menonaktifkan', { isActive: false }],
  ])('menolak %s superadmin aktif terakhir', async (_, dto) => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue(row({ id: 'admin-2', role: 'SUPERADMIN' }));
    s.prisma.user.count.mockResolvedValue(0);
    await expect(s.service.update(actor, 'admin-2', dto as any)).rejects.toThrow(ConflictException);
    expect(s.prisma.user.count).toHaveBeenCalledWith({ where: { role: 'SUPERADMIN', isActive: true, id: { not: 'admin-2' } } });
  });

  it('boleh menurunkan superadmin lain bila masih ada superadmin aktif lain', async () => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue(row({ id: 'admin-2', role: 'SUPERADMIN' }));
    s.prisma.user.count.mockResolvedValue(1);
    await expect(s.service.update(actor, 'admin-2', { role: 'USER' as any })).resolves.toMatchObject({ role: 'USER' });
  });

  it.each([
    ['dinonaktifkan', { isActive: false }],
    ['role berubah', { role: 'SUPERADMIN' }],
  ])('mencabut semua sesi bila akun %s', async (_, dto) => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue(row());
    await s.service.update(actor, 'u1', dto as any);
    expect(s.tx.session.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1', revokedAt: null }, data: { revokedAt: expect.any(Date) } });
  });

  it('tidak mencabut sesi untuk perubahan biasa, dan mencatat audit', async () => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue(row());
    await s.service.update(actor, 'u1', { name: 'Nama Baru' });
    expect(s.tx.session.updateMany).not.toHaveBeenCalled();
    expect(s.audit.log).toHaveBeenCalledWith('admin-1', 'user.update', 'User', 'u1', { changes: { name: 'Nama Baru' } });
  });
});

describe('AdminUsersService.create', () => {
  it('membuat user dengan password acak (bukan kosong), lalu mengirim tautan setup 72 jam', async () => {
    const s = setup();
    s.prisma.user.create.mockImplementation(async ({ data }: any) => ({ id: 'u9', ...data }));
    const res = await s.service.create(actor, { email: 'baru@a.com', name: ' Baru ' });

    const data = s.prisma.user.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ email: 'baru@a.com', name: 'Baru', role: 'USER', passwordHash: HASH });
    expect(s.auth.hashPassword.mock.calls[0][0]).toMatch(/^[0-9a-f]{64}$/);
    expect(s.auth.createPasswordToken).toHaveBeenCalledWith('u9', 72);
    expect(s.mail.send).toHaveBeenCalledOnce();
    expect(s.mail.send.mock.calls[0][1].text).toContain('https://kelas.test/atur-password?token=tok123');
    // Email terkirim → tautan tidak ikut dikembalikan ke admin
    expect(res).toMatchObject({ emailSent: true, setupLink: null });
  });

  it('email gagal terkirim → tautan dikembalikan agar bisa dibagikan manual', async () => {
    const s = setup();
    s.prisma.user.create.mockResolvedValue({ id: 'u9', role: 'USER' });
    s.mail.send.mockResolvedValue(false);
    const res = await s.service.create(actor, { email: 'baru@a.com', name: 'B' });
    expect(res).toMatchObject({ emailSent: false, setupLink: 'https://kelas.test/atur-password?token=tok123' });
  });

  it('sendSetupEmail=false tidak mengirim email, tapi tautan tetap dikembalikan', async () => {
    const s = setup();
    s.prisma.user.create.mockResolvedValue({ id: 'u9', role: 'USER' });
    const res = await s.service.create(actor, { email: 'baru@a.com', name: 'B', sendSetupEmail: false });
    expect(s.mail.send).not.toHaveBeenCalled();
    expect(res).toMatchObject({ emailSent: false });
    expect(res.setupLink).toContain('token=tok123');
  });

  it('reset password memakai token berumur pendek (2 jam)', async () => {
    const s = setup();
    s.prisma.user.count.mockResolvedValue(1);
    await s.service.sendPasswordReset(actor, 'u1');
    expect(s.auth.createPasswordToken).toHaveBeenCalledWith('u1', 2);
  });
});

describe('AdminUsersService – enrollment', () => {
  const plan = { code: 'kreator', tier: 2 };

  it('404 bila user atau paket tidak ada', async () => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue(null);
    s.prisma.productPlan.findUnique.mockResolvedValue(plan);
    await expect(s.service.grant(actor, { userId: 'u1', productId: 'p1', planCode: 'kreator' })).rejects.toThrow('User');

    s.prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
    s.prisma.productPlan.findUnique.mockResolvedValue(null);
    await expect(s.service.grant(actor, { userId: 'u1', productId: 'p1', planCode: 'x' })).rejects.toThrow('Paket');
  });

  it('tier diambil dari paket, bukan dari input; akses lama diperbarui lewat upsert', async () => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
    s.prisma.productPlan.findUnique.mockResolvedValue(plan);
    await s.service.grant(actor, { userId: 'u1', productId: 'p1', planCode: 'kreator' });

    const arg = s.prisma.enrollment.upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ userId_productId: { userId: 'u1', productId: 'p1' } });
    expect(arg.update).toMatchObject({ planCode: 'kreator', tier: 2, status: 'ACTIVE', expiresAt: null });
    expect(s.audit.log).toHaveBeenCalledWith('admin-1', 'enrollment.grant', 'Enrollment', 'e1', expect.objectContaining({ planCode: 'kreator' }));
  });

  it('ganti paket ikut mengganti tier; paket dicari di produk milik enrollment', async () => {
    const s = setup();
    s.prisma.enrollment.findUnique.mockResolvedValue({ id: 'e1', productId: 'p7' });
    s.prisma.productPlan.findUnique.mockResolvedValue(plan);
    await s.service.updateEnrollment(actor, 'e1', { planCode: 'kreator' });
    expect(s.prisma.productPlan.findUnique).toHaveBeenCalledWith({ where: { productId_code: { productId: 'p7', code: 'kreator' } } });
    expect(s.prisma.enrollment.update.mock.calls[0][0].data).toEqual({ planCode: 'kreator', tier: 2 });
  });

  it('expiresAt null menghapus batas waktu, undefined tidak menyentuhnya', async () => {
    const s = setup();
    s.prisma.enrollment.findUnique.mockResolvedValue({ id: 'e1', productId: 'p1' });
    await s.service.updateEnrollment(actor, 'e1', { expiresAt: null });
    expect(s.prisma.enrollment.update.mock.calls[0][0].data).toEqual({ expiresAt: null });

    await s.service.updateEnrollment(actor, 'e1', { status: 'REVOKED' as any });
    expect(s.prisma.enrollment.update.mock.calls[1][0].data).toEqual({ status: 'REVOKED' });
  });

  it('400 bila tidak ada perubahan', async () => {
    const s = setup();
    s.prisma.enrollment.findUnique.mockResolvedValue({ id: 'e1', productId: 'p1' });
    await expect(s.service.updateEnrollment(actor, 'e1', {})).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('AdminUsersService.list', () => {
  it('menyusun filter pencarian, role, status, dan paginasi', async () => {
    const s = setup();
    s.prisma.user.count.mockResolvedValue(45);
    const res = await s.service.list({ search: 'budi', role: 'USER' as any, isActive: false, page: 3, pageSize: 10 });

    const arg = s.prisma.user.findMany.mock.calls[0][0];
    expect(arg.where).toEqual({
      role: 'USER', isActive: false,
      OR: [{ email: { contains: 'budi', mode: 'insensitive' } }, { name: { contains: 'budi', mode: 'insensitive' } }],
    });
    expect(arg).toMatchObject({ skip: 20, take: 10 });
    expect(res).toMatchObject({ total: 45, page: 3, pageSize: 10, totalPages: 5 });
  });
});
