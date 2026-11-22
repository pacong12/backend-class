import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AccessService, ADMIN_TIER } from './access.service.js';

const user = { id: 'u1', email: 'a@a.com', role: 'USER' as const };
const admin = { id: 'a1', email: 'admin@a.com', role: 'SUPERADMIN' as const };

function setup() {
  const prisma = { enrollment: { findUnique: vi.fn() }, product: { findUnique: vi.fn() } };
  return { service: new AccessService(prisma as any), prisma };
}

describe('AccessService.resolve', () => {
  it('SUPERADMIN selalu punya akses tanpa cek enrollment', async () => {
    const { service, prisma } = setup();
    await expect(service.resolve(admin, 'p1')).resolves.toEqual({ tier: ADMIN_TIER, isAdmin: true });
    expect(prisma.enrollment.findUnique).not.toHaveBeenCalled();
  });

  it('tier superadmin muat di kolom INT PostgreSQL (aman dipakai langsung di query)', () => {
    expect(ADMIN_TIER).toBe(2 ** 31 - 1);
  });

  it.each([
    ['tidak punya enrollment', null],
    ['enrollment dicabut', { status: 'REVOKED', tier: 1, expiresAt: null }],
    ['enrollment kedaluwarsa', { status: 'ACTIVE', tier: 1, expiresAt: new Date(Date.now() - 1000) }],
  ])('null bila %s', async (_, enrollment) => {
    const { service, prisma } = setup();
    prisma.enrollment.findUnique.mockResolvedValue(enrollment);
    await expect(service.resolve(user, 'p1')).resolves.toBeNull();
  });

  it.each([
    ['tanpa batas waktu', null],
    ['belum kedaluwarsa', new Date(Date.now() + 60_000)],
  ])('mengembalikan tier untuk enrollment aktif %s', async (_, expiresAt) => {
    const { service, prisma } = setup();
    prisma.enrollment.findUnique.mockResolvedValue({ status: 'ACTIVE', tier: 2, expiresAt });
    await expect(service.resolve(user, 'p1')).resolves.toEqual({ tier: 2, isAdmin: false });
  });
});

describe('AccessService.requireProduct', () => {
  it('404 untuk produk yang tidak ada', async () => {
    const { service, prisma } = setup();
    prisma.product.findUnique.mockResolvedValue(null);
    await expect(service.requireProduct(user, 'x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('404 untuk produk draf bagi USER, tapi tidak bagi SUPERADMIN', async () => {
    const { service, prisma } = setup();
    prisma.product.findUnique.mockResolvedValue({ id: 'p1', isPublished: false });
    await expect(service.requireProduct(user, 'x')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.requireProduct(admin, 'x')).resolves.toMatchObject({ access: { isAdmin: true } });
  });

  it('403 bila USER belum punya akses', async () => {
    const { service, prisma } = setup();
    prisma.product.findUnique.mockResolvedValue({ id: 'p1', isPublished: true });
    prisma.enrollment.findUnique.mockResolvedValue(null);
    await expect(service.requireProduct(user, 'x')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
