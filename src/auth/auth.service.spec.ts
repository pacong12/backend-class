import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { createHash } from 'node:crypto';
import { AuthService } from './auth.service.js';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

function setup() {
  const prisma = {
    user: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn() },
    session: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
    passwordResetToken: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), deleteMany: vi.fn() },
    $transaction: vi.fn(async (ops: unknown[]) => ops),
  };
  const jwt = { signAsync: vi.fn().mockResolvedValue('access.jwt') };
  const config = { get: vi.fn().mockReturnValue(undefined) };
  const service = new AuthService(prisma as any, jwt as any, config as any);
  return { service, prisma, jwt };
}

describe('AuthService', () => {
  let hash: string;
  beforeAll(async () => {
    hash = await argon2.hash('benar-123');
  });

  describe('login', () => {
    it('menolak email yang tidak terdaftar', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.login('x@a.com', 'benar-123', {})).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('menolak password salah', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', role: 'USER', isActive: true, passwordHash: hash });
      await expect(service.login('a@a.com', 'salah', {})).rejects.toBeInstanceOf(UnauthorizedException);
      expect(prisma.session.create).not.toHaveBeenCalled();
    });

    it('menolak akun nonaktif walau password benar', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', role: 'USER', isActive: false, passwordHash: hash });
      await expect(service.login('a@a.com', 'benar-123', {})).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('menormalkan email sebelum mencari', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue(null);
      await service.login('  Budi@Contoh.COM ', 'x', {}).catch(() => undefined);
      expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: 'budi@contoh.com' } });
    });

    it('menerbitkan token dan menyimpan hash refresh token, bukan token mentah', async () => {
      const { service, prisma, jwt } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', role: 'USER', isActive: true, passwordHash: hash });
      const res = await service.login('a@a.com', 'benar-123', { ip: '1.2.3.4', userAgent: 'vitest' });

      expect(res.accessToken).toBe('access.jwt');
      expect(jwt.signAsync).toHaveBeenCalledWith({ sub: 'u1', role: 'USER' });
      const saved = prisma.session.create.mock.calls[0][0].data;
      expect(saved.refreshTokenHash).toBe(sha256(res.refreshToken));
      expect(saved.refreshTokenHash).not.toBe(res.refreshToken);
      expect(saved.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    });
  });

  describe('refresh', () => {
    const future = new Date(Date.now() + 60_000);
    const activeUser = { isActive: true, role: 'USER' };

    it.each([
      ['tidak ditemukan', null],
      ['sudah dicabut', { id: 's1', userId: 'u1', revokedAt: new Date(), expiresAt: future, user: activeUser }],
      ['kedaluwarsa', { id: 's1', userId: 'u1', revokedAt: null, expiresAt: new Date(Date.now() - 1), user: activeUser }],
      ['user nonaktif', { id: 's1', userId: 'u1', revokedAt: null, expiresAt: future, user: { ...activeUser, isActive: false } }],
    ])('menolak sesi yang %s', async (_, session) => {
      const { service, prisma } = setup();
      prisma.session.findUnique.mockResolvedValue(session);
      await expect(service.refresh('rt', {})).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('merotasi token: sesi lama dicabut, sesi baru dibuat', async () => {
      const { service, prisma } = setup();
      prisma.session.findUnique.mockResolvedValue({ id: 's1', userId: 'u1', revokedAt: null, expiresAt: future, user: activeUser });
      const res = await service.refresh('rt-lama', {});

      expect(prisma.session.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { refreshTokenHash: sha256('rt-lama') } }));
      expect(prisma.session.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { revokedAt: expect.any(Date) } });
      expect(prisma.session.create).toHaveBeenCalledOnce();
      expect(res.refreshToken).not.toBe('rt-lama');
    });
  });

  describe('setPasswordWithToken', () => {
    it.each([
      ['tidak ada', null],
      ['sudah dipakai', { id: 't1', userId: 'u1', usedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) }],
      ['kedaluwarsa', { id: 't1', userId: 'u1', usedAt: null, expiresAt: new Date(Date.now() - 1) }],
    ])('menolak token yang %s', async (_, rec) => {
      const { service, prisma } = setup();
      prisma.passwordResetToken.findUnique.mockResolvedValue(rec);
      await expect(service.setPasswordWithToken('tok', 'password-baru')).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('mengganti password, menandai token terpakai, dan mencabut semua sesi', async () => {
      const { service, prisma } = setup();
      prisma.passwordResetToken.findUnique.mockResolvedValue({ id: 't1', userId: 'u1', usedAt: null, expiresAt: new Date(Date.now() + 60_000) });
      await service.setPasswordWithToken('tok', 'password-baru');

      const newHash = prisma.user.update.mock.calls[0][0].data.passwordHash;
      expect(await argon2.verify(newHash, 'password-baru')).toBe(true);
      expect(prisma.passwordResetToken.update).toHaveBeenCalledWith({ where: { id: 't1' }, data: { usedAt: expect.any(Date) } });
      expect(prisma.session.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1', revokedAt: null }, data: { revokedAt: expect.any(Date) } });
    });
  });

  it('createPasswordToken menyimpan hash dan mengembalikan token mentah', async () => {
    const { service, prisma } = setup();
    const token = await service.createPasswordToken('u1', 72);
    const data = prisma.passwordResetToken.create.mock.calls[0][0].data;
    expect(data.tokenHash).toBe(sha256(token));
    expect(data.expiresAt.getTime()).toBeGreaterThan(Date.now() + 71 * 3_600_000);
  });

  it('changePassword menolak password lama yang salah', async () => {
    const { service, prisma } = setup();
    prisma.user.findUniqueOrThrow.mockResolvedValue({ id: 'u1', passwordHash: hash });
    await expect(service.changePassword('u1', 'salah', 'baru-12345')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  describe('pembersihan data lama', () => {
    it('saat login, sesi kedaluwarsa dan sesi yang dicabut > 7 hari milik user itu dihapus', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', role: 'USER', isActive: true, passwordHash: hash });
      await service.login('a@a.com', 'benar-123', {});
      const where = prisma.session.deleteMany.mock.calls[0][0].where;
      expect(where.userId).toBe('u1');
      const [expired, revoked] = where.OR;
      expect(Math.abs(expired.expiresAt.lt.getTime() - Date.now())).toBeLessThan(1000);
      expect(Math.abs(revoked.revokedAt.lt.getTime() - (Date.now() - 7 * 86_400_000))).toBeLessThan(1000);
    });

    it('sesi yang baru dibuat tidak ikut terhapus (pembersihan dilakukan sebelum membuat sesi baru)', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', role: 'USER', isActive: true, passwordHash: hash });
      await service.login('a@a.com', 'benar-123', {});
      expect(prisma.session.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(prisma.session.create.mock.invocationCallOrder[0]);
    });

    it('token atur password yang kedaluwarsa atau sudah dipakai dihapus', async () => {
      const { service, prisma } = setup();
      await service.createPasswordToken('u1');
      expect(prisma.passwordResetToken.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'u1', OR: [{ expiresAt: { lt: expect.any(Date) } }, { usedAt: { not: null } }] },
      });
    });
  });
});
