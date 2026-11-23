import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { httpContext } from '../test-utils/context.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { RolesGuard } from './roles.guard.js';

describe('JwtAuthGuard', () => {
  function setup(isPublic = false) {
    const reflector = { getAllAndOverride: vi.fn().mockReturnValue(isPublic) };
    const jwt = { verifyAsync: vi.fn() };
    const prisma = { user: { findUnique: vi.fn() } };
    return { guard: new JwtAuthGuard(reflector as any, jwt as any, prisma as any), jwt, prisma };
  }

  it('meloloskan rute @Public tanpa token', async () => {
    const { guard, jwt } = setup(true);
    await expect(guard.canActivate(httpContext({ headers: {} }))).resolves.toBe(true);
    expect(jwt.verifyAsync).not.toHaveBeenCalled();
  });

  it.each([
    ['tanpa header', {}],
    ['skema bukan Bearer', { authorization: 'Basic abc' }],
    ['Bearer kosong', { authorization: 'Bearer ' }],
  ])('menolak %s', async (_, headers) => {
    const { guard } = setup();
    await expect(guard.canActivate(httpContext({ headers }))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('menolak token yang tidak valid', async () => {
    const { guard, jwt } = setup();
    jwt.verifyAsync.mockRejectedValue(new Error('invalid signature'));
    await expect(guard.canActivate(httpContext({ headers: { authorization: 'Bearer x' } }))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('menolak user yang sudah dinonaktifkan walau token masih berlaku', async () => {
    const { guard, jwt, prisma } = setup();
    jwt.verifyAsync.mockResolvedValue({ sub: 'u1' });
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'a@a.com', role: 'USER', isActive: false });
    await expect(guard.canActivate(httpContext({ headers: { authorization: 'Bearer x' } }))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('token yang terbit sebelum password diganti / sesi dicabut paksa ditolak, walau di detik yang sama', async () => {
    const { guard, jwt, prisma } = setup();
    const changed = new Date('2026-11-22T10:00:00.500Z');
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'a@a.com', role: 'USER', isActive: true, credentialsChangedAt: changed });
    const ctx = () => httpContext({ headers: { authorization: 'Bearer x' } });
    jwt.verifyAsync.mockResolvedValueOnce({ sub: 'u1', iatMs: changed.getTime() - 200 }); // 200 ms sebelum, detik yang sama
    await expect(guard.canActivate(ctx())).rejects.toBeInstanceOf(UnauthorizedException);
    jwt.verifyAsync.mockResolvedValueOnce({ sub: 'u1', iatMs: changed.getTime() + 1 }); // login ulang setelahnya
    await expect(guard.canActivate(ctx())).resolves.toBe(true);
    jwt.verifyAsync.mockResolvedValueOnce({ sub: 'u1', iat: Math.floor(changed.getTime() / 1000) - 60 }); // token lama tanpa iatMs
    await expect(guard.canActivate(ctx())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('memakai role dari database, bukan dari token', async () => {
    const { guard, jwt, prisma } = setup();
    jwt.verifyAsync.mockResolvedValue({ sub: 'u1', role: 'SUPERADMIN' });
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'a@a.com', role: 'USER', isActive: true });
    const req: any = { headers: { authorization: 'Bearer x' } };
    await expect(guard.canActivate(httpContext(req))).resolves.toBe(true);
    expect(req.user).toEqual({ id: 'u1', email: 'a@a.com', role: 'USER', emailVerified: false });
  });
});

describe('RolesGuard', () => {
  const guardWith = (roles: string[] | undefined) =>
    new RolesGuard({ getAllAndOverride: vi.fn().mockReturnValue(roles) } as any);

  it('meloloskan rute tanpa @Roles', () => {
    expect(guardWith(undefined).canActivate(httpContext({ user: { role: 'USER' } }))).toBe(true);
  });

  it('menolak USER di rute SUPERADMIN', () => {
    expect(() => guardWith(['SUPERADMIN']).canActivate(httpContext({ user: { role: 'USER' } }))).toThrow(ForbiddenException);
  });

  it('menolak bila belum ada user di request', () => {
    expect(() => guardWith(['SUPERADMIN']).canActivate(httpContext({}))).toThrow(ForbiddenException);
  });

  it('meloloskan SUPERADMIN', () => {
    expect(guardWith(['SUPERADMIN']).canActivate(httpContext({ user: { role: 'SUPERADMIN' } }))).toBe(true);
  });
});
