import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { createHash } from 'node:crypto';
import { TooManyAttemptsException } from '../common/too-many-attempts.exception.js';
import { AuthService } from './auth.service.js';
import { testPassword } from '../test-utils/passwords.js';

const RIGHT = testPassword();
const WRONG = testPassword();
const NEW_PW = testPassword();

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

function setup() {
  const prisma = {
    user: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn().mockResolvedValue({ email: 'u@a.com', name: 'Budi Santoso' }), update: vi.fn().mockResolvedValue({ email: 'u@a.com' }), updateMany: vi.fn() },
    session: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 1 }), deleteMany: vi.fn() },
    userToken: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 1 }), deleteMany: vi.fn(), count: vi.fn().mockResolvedValue(0) },
    enrollment: { count: vi.fn().mockResolvedValue(1) },
    $transaction: vi.fn(async (arg: any) => (typeof arg === 'function' ? arg(prisma) : arg)),
  };
  const jwt = { signAsync: vi.fn().mockResolvedValue('access.jwt'), decode: vi.fn(() => ({ exp: Math.floor(Date.now() / 1000) + 900 })) };
  const config = { get: vi.fn((k: string) => (k === 'FRONTEND_URL' ? 'https://kelas.test, https://admin.kelas.test' : undefined)) };
  const mail = { send: vi.fn().mockResolvedValue(true), brand: 'Kelas Uji' };
  const loginThrottle = { registerAttempt: vi.fn(), clear: vi.fn() };
  const service = new AuthService(prisma as any, jwt as any, config as any, mail as any, loginThrottle as any);
  return { service, prisma, jwt, mail, loginThrottle };
}

describe('AuthService', () => {
  let hash: string;
  beforeAll(async () => {
    hash = await argon2.hash(RIGHT);
  });

  describe('login', () => {
    it('menolak email yang tidak terdaftar', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.login('x@a.com', RIGHT, {})).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('menolak password salah', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', role: 'USER', isActive: true, passwordHash: hash });
      await expect(service.login('a@a.com', WRONG, {})).rejects.toBeInstanceOf(UnauthorizedException);
      expect(prisma.session.create).not.toHaveBeenCalled();
    });

    it('menolak akun nonaktif walau password benar', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', role: 'USER', isActive: false, passwordHash: hash });
      await expect(service.login('a@a.com', RIGHT, {})).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('menormalkan email sebelum mencari', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue(null);
      await service.login('  Budi@Contoh.COM ', WRONG, {}).catch(() => undefined);
      expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: 'budi@contoh.com' } });
    });

    it('menerbitkan token dan menyimpan hash refresh token, bukan token mentah', async () => {
      const { service, prisma, jwt } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', role: 'USER', isActive: true, passwordHash: hash });
      const res = await service.login('a@a.com', RIGHT, { ip: '1.2.3.4', userAgent: 'vitest' });

      expect(res.accessToken).toBe('access.jwt');
      expect(res.expiresIn).toBeGreaterThan(890);
      expect(res.refreshTtlDays).toBe(30);
      expect(jwt.signAsync).toHaveBeenCalledWith({ sub: 'u1', role: 'USER', iatMs: expect.any(Number) });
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

    describe('masa tenggang rotasi', () => {
      const rotated = (rotatedAt: Date | null, credentialsChangedAt: Date | null = null) => ({
        session: { id: 's1', userId: 'u1', revokedAt: rotatedAt ?? new Date(), expiresAt: future, user: { ...activeUser, credentialsChangedAt } },
        current: { rotatedAt },
      });
      const run = async (r: ReturnType<typeof rotated>) => {
        const { service, prisma } = setup();
        prisma.session.findUnique.mockResolvedValueOnce(r.session).mockResolvedValueOnce(r.current);
        return { result: service.refresh('rt', {}), prisma };
      };

      it('token yang dirotasi < 30 detik lalu masih diterima (respons sebelumnya tidak sampai / tab lain)', async () => {
        const { result, prisma } = await run(rotated(new Date(Date.now() - 5_000)));
        await expect(result).resolves.toHaveProperty('accessToken');
        expect(prisma.session.create).toHaveBeenCalledOnce();
      });

      it.each([
        ['dirotasi lebih dari 30 detik lalu', rotated(new Date(Date.now() - 31_000))],
        ['dicabut karena logout / pencabutan paksa (bukan rotasi)', rotated(null)],
        ['password diganti setelah rotasi', rotated(new Date(Date.now() - 5_000), new Date())],
      ])('ditolak bila %s', async (_, r) => {
        const { result, prisma } = await run(r);
        await expect(result).rejects.toBeInstanceOf(UnauthorizedException);
        expect(prisma.session.create).not.toHaveBeenCalled();
      });
    });

    it('merotasi token: sesi lama dicabut, sesi baru dibuat', async () => {
      const { service, prisma } = setup();
      prisma.session.findUnique.mockResolvedValue({ id: 's1', userId: 'u1', revokedAt: null, expiresAt: future, user: activeUser });
      const res = await service.refresh('rt-lama', {});

      expect(prisma.session.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { refreshTokenHash: sha256('rt-lama') } }));
      expect(prisma.session.updateMany).toHaveBeenCalledWith({ where: { id: 's1', revokedAt: null }, data: { revokedAt: expect.any(Date), rotatedAt: expect.any(Date) } });
      expect(prisma.session.create).toHaveBeenCalledOnce();
      expect(res.refreshToken).not.toBe('rt-lama');
    });
  });

  describe('setPasswordWithToken', () => {
    it('token verifikasi email tidak bisa dipakai untuk mengganti password', async () => {
      const { service, prisma } = setup();
      prisma.userToken.findUnique.mockResolvedValue({ id: 't1', userId: 'u1', purpose: 'EMAIL_VERIFICATION', usedAt: null, expiresAt: new Date(Date.now() + 60_000) });
      await expect(service.setPasswordWithToken('tok', NEW_PW)).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each([
      ['tidak ada', null],
      ['sudah dipakai', { id: 't1', userId: 'u1', purpose: 'PASSWORD_RESET', usedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) }],
      ['kedaluwarsa', { id: 't1', userId: 'u1', purpose: 'PASSWORD_RESET', usedAt: null, expiresAt: new Date(Date.now() - 1) }],
    ])('menolak token yang %s', async (_, rec) => {
      const { service, prisma } = setup();
      prisma.userToken.findUnique.mockResolvedValue(rec);
      await expect(service.setPasswordWithToken('tok', NEW_PW)).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('mengganti password, menandai token terpakai, dan mencabut semua sesi', async () => {
      const { service, prisma } = setup();
      prisma.userToken.findUnique.mockResolvedValue({ id: 't1', userId: 'u1', purpose: 'PASSWORD_RESET', usedAt: null, expiresAt: new Date(Date.now() + 60_000) });
      await service.setPasswordWithToken('tok', NEW_PW);

      const newHash = prisma.user.update.mock.calls[0][0].data.passwordHash;
      expect(await argon2.verify(newHash, NEW_PW)).toBe(true);
      expect(prisma.userToken.updateMany).toHaveBeenCalledWith({ where: { id: 't1', usedAt: null }, data: { usedAt: expect.any(Date) } });
      expect(prisma.session.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1', revokedAt: null }, data: { revokedAt: expect.any(Date) } });
      // membuka tautan dari email membuktikan pemilik email
      expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { id: 'u1', emailVerifiedAt: null }, data: { emailVerifiedAt: expect.any(Date) } });
    });
  });

  it('createPasswordToken menyimpan hash dan mengembalikan token mentah', async () => {
    const { service, prisma } = setup();
    const token = await service.createPasswordToken('u1', 72);
    const data = prisma.userToken.create.mock.calls[0][0].data;
    expect(data.tokenHash).toBe(sha256(token));
    expect(data.expiresAt.getTime()).toBeGreaterThan(Date.now() + 71 * 3_600_000);
  });

  it('changePassword menolak password baru yang sama dengan lama, atau memuat nama', async () => {
    const { service, prisma } = setup();
    prisma.user.findUniqueOrThrow.mockResolvedValue({ id: 'u1', email: 'budi@a.com', name: 'Budi', passwordHash: hash });
    await expect(service.changePassword('u1', RIGHT, RIGHT)).rejects.toThrow('berbeda');
    await expect(service.changePassword('u1', RIGHT, `Budi-${NEW_PW}`)).rejects.toThrow('nama atau email');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('atur password lewat tautan: password yang memuat email ditolak tanpa menghanguskan tautan', async () => {
    const { service, prisma } = setup();
    prisma.userToken.findUnique.mockResolvedValue({ id: 't1', userId: 'u1', purpose: 'PASSWORD_RESET', usedAt: null, expiresAt: new Date(Date.now() + 60_000) });
    prisma.user.findUniqueOrThrow.mockResolvedValue({ email: 'santoso@a.com', name: 'X' });
    await expect(service.setPasswordWithToken('tok', `Santoso-${NEW_PW}`)).rejects.toThrow('nama atau email');
    expect(prisma.userToken.updateMany).not.toHaveBeenCalled();
  });

  it('changePassword menolak password lama yang salah', async () => {
    const { service, prisma } = setup();
    prisma.user.findUniqueOrThrow.mockResolvedValue({ id: 'u1', email: 'budi@a.com', name: 'Budi', passwordHash: hash });
    await expect(service.changePassword('u1', WRONG, NEW_PW)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  describe('pembersihan data lama', () => {
    it('saat login, sesi kedaluwarsa dan sesi yang dicabut > 7 hari milik user itu dihapus', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', role: 'USER', isActive: true, passwordHash: hash });
      await service.login('a@a.com', RIGHT, {});
      const where = prisma.session.deleteMany.mock.calls[0][0].where;
      expect(where.userId).toBe('u1');
      const [expired, revoked] = where.OR;
      expect(Math.abs(expired.expiresAt.lt.getTime() - Date.now())).toBeLessThan(1000);
      expect(Math.abs(revoked.revokedAt.lt.getTime() - (Date.now() - 7 * 86_400_000))).toBeLessThan(1000);
    });

    it('sesi yang baru dibuat tidak ikut terhapus (pembersihan dilakukan sebelum membuat sesi baru)', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', role: 'USER', isActive: true, passwordHash: hash });
      await service.login('a@a.com', RIGHT, {});
      expect(prisma.session.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(prisma.session.create.mock.invocationCallOrder[0]);
    });

    it('token atur password yang kedaluwarsa atau sudah dipakai dihapus', async () => {
      const { service, prisma } = setup();
      await service.createPasswordToken('u1');
      expect(prisma.userToken.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'u1', purpose: 'PASSWORD_RESET', OR: [{ expiresAt: { lt: expect.any(Date) } }, { usedAt: { not: null } }] },
      });
    });
  });

  describe('requestPasswordReset (lupa password)', () => {
    it.each([
      ['tidak terdaftar', null],
      ['nonaktif', { id: 'u1', email: 'a@a.com', name: 'A', isActive: false }],
    ])('email %s: tidak ada email terkirim, tidak ada error', async (_, user) => {
      const { service, prisma, mail } = setup();
      prisma.user.findUnique.mockResolvedValue(user);
      await expect(service.requestPasswordReset('a@a.com')).resolves.toBeUndefined();
      expect(mail.send).not.toHaveBeenCalled();
      expect(prisma.userToken.create).not.toHaveBeenCalled();
    });

    it('email terdaftar: token 2 jam, tautan ke frontend utama', async () => {
      const { service, prisma, mail } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'budi@a.com', name: 'Budi', isActive: true });
      await service.requestPasswordReset('  Budi@A.com ');

      expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: 'budi@a.com' } });
      const exp = prisma.userToken.create.mock.calls[0][0].data.expiresAt.getTime();
      expect(exp - Date.now()).toBeGreaterThan(1.9 * 3_600_000);
      expect(exp - Date.now()).toBeLessThanOrEqual(2 * 3_600_000);
      expect(mail.send.mock.calls[0][0]).toBe('budi@a.com');
      expect(mail.send.mock.calls[0][1].text).toMatch(/https:\/\/kelas\.test\/atur-password\?token=[A-Za-z0-9_-]{43}\n/);
      expect(mail.send.mock.calls[0][1].subject).toBe('Atur ulang password');
    });

    it('jeda 1 menit: permintaan berulang tidak mengirim email lagi', async () => {
      const { service, prisma, mail } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'b@a.com', name: 'B', isActive: true });
      prisma.userToken.count.mockResolvedValue(1);
      await service.requestPasswordReset('b@a.com');
      expect(mail.send).not.toHaveBeenCalled();
      const since = prisma.userToken.count.mock.calls[0][0].where.createdAt.gt.getTime();
      expect(Math.abs(Date.now() - 60_000 - since)).toBeLessThan(1000);
    });
  });

  describe('request bersamaan', () => {
    it('refresh: request lain merotasi token ini sesaat sebelumnya (dua tab) → tetap dapat sesi baru, tidak logout', async () => {
      const { service, prisma } = setup();
      prisma.session.findUnique
        .mockResolvedValueOnce({ id: 's1', userId: 'u1', revokedAt: null, expiresAt: new Date(Date.now() + 60_000), user: { isActive: true, role: 'USER', credentialsChangedAt: null } })
        .mockResolvedValueOnce({ rotatedAt: new Date() });
      prisma.session.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.refresh('rt', {})).resolves.toHaveProperty('refreshToken');
      expect(prisma.session.create).toHaveBeenCalledOnce();
    });

    it('atur password: tautan yang sudah diklaim request lain ditolak, password tidak diganti', async () => {
      const { service, prisma } = setup();
      prisma.userToken.findUnique.mockResolvedValue({ id: 't1', userId: 'u1', purpose: 'PASSWORD_RESET', usedAt: null, expiresAt: new Date(Date.now() + 60_000) });
      prisma.userToken.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.setPasswordWithToken('tok', NEW_PW)).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.session.updateMany).not.toHaveBeenCalled();
    });
  });

  it('login email tak terdaftar butuh waktu setara password salah (tidak membocorkan email terdaftar)', async () => {
    const { service, prisma } = setup();
    const known = { id: 'u1', role: 'USER', isActive: true, passwordHash: hash };
    const time = async (user: unknown) => {
      prisma.user.findUnique.mockResolvedValue(user);
      const t = performance.now();
      await service.login('a@a.com', WRONG, {}).catch(() => undefined);
      return performance.now() - t;
    };
    await time(null); // pemanasan: hash pembanding dibuat sekali
    let unknown = 0, wrong = 0;
    for (let i = 0; i < 3; i++) { unknown += await time(null); wrong += await time(known); }
    // Tanpa perbaikan, email tak terdaftar ~0 ms (tanpa argon2) vs puluhan ms
    expect(unknown).toBeGreaterThan(wrong * 0.5);
  });

  describe('batas percobaan per email', () => {
    const known = () => ({ id: 'u1', role: 'USER', isActive: true, passwordHash: hash });

    it('percobaan di atas batas ditolak 429 sebelum password diperiksa', async () => {
      const { service, prisma, loginThrottle } = setup();
      loginThrottle.registerAttempt.mockRejectedValue(new TooManyAttemptsException(600));
      await expect(service.login(' Budi@A.com ', RIGHT, {})).rejects.toBeInstanceOf(TooManyAttemptsException);
      expect(loginThrottle.registerAttempt).toHaveBeenCalledWith('budi@a.com');
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it.each([
      ['password salah', known()],
      ['email tak terdaftar', null],
      ['akun nonaktif', { ...known(), isActive: false }],
    ])('%s: percobaan dihitung (email dinormalkan) dan kunci tidak dibuka', async (_, user) => {
      const { service, prisma, loginThrottle } = setup();
      prisma.user.findUnique.mockResolvedValue(user);
      await service.login('Budi@A.com', user && user.isActive ? WRONG : RIGHT, {}).catch(() => undefined);
      expect(loginThrottle.registerAttempt).toHaveBeenCalledWith('budi@a.com');
      expect(loginThrottle.clear).not.toHaveBeenCalled();
    });

    it('akun tanpa kelas tidak bisa masuk walau password benar', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue(known());
      prisma.enrollment.count.mockResolvedValue(0);
      await expect(service.login('budi@a.com', RIGHT, {})).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('akun tanpa kelas + password salah tetap 401 biasa (status pembelian tidak bocor)', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue(known());
      prisma.enrollment.count.mockResolvedValue(0);
      await expect(service.login('budi@a.com', WRONG, {})).rejects.toBeInstanceOf(UnauthorizedException);
      expect(prisma.enrollment.count).not.toHaveBeenCalled();
    });

    it('sesi lama akun tanpa kelas tidak bisa diperpanjang', async () => {
      const { service, prisma } = setup();
      prisma.session.findUnique.mockResolvedValue({ id: 's1', userId: 'u1', expiresAt: new Date(Date.now() + 60_000), revokedAt: null, user: { id: 'u1', role: 'USER', isActive: true, credentialsChangedAt: null } });
      prisma.enrollment.count.mockResolvedValue(0);
      await expect(service.refresh('tok', {})).rejects.toBeInstanceOf(UnauthorizedException);
      expect(prisma.session.create).not.toHaveBeenCalled();
    });

    it('admin tetap bisa masuk tanpa pembelian', async () => {
      const { service, prisma } = setup();
      prisma.user.findUnique.mockResolvedValue({ ...known(), role: 'SUPERADMIN' });
      prisma.enrollment.count.mockResolvedValue(0);
      await expect(service.login('budi@a.com', RIGHT, {})).resolves.toHaveProperty('accessToken');
      expect(prisma.enrollment.count).not.toHaveBeenCalled();
    });

    it('login berhasil membuka kunci', async () => {
      const { service, prisma, loginThrottle } = setup();
      prisma.user.findUnique.mockResolvedValue(known());
      await service.login('budi@a.com', RIGHT, {});
      expect(loginThrottle.registerAttempt).toHaveBeenCalledOnce();
      expect(loginThrottle.clear).toHaveBeenCalledWith('budi@a.com');
    });

    it('atur ulang password lewat tautan email membuka kunci', async () => {
      const { service, prisma, loginThrottle } = setup();
      prisma.userToken.findUnique.mockResolvedValue({ id: 't1', userId: 'u1', purpose: 'PASSWORD_RESET', usedAt: null, expiresAt: new Date(Date.now() + 60_000) });
      prisma.user.update.mockResolvedValue({ email: 'budi@a.com' });
      await service.setPasswordWithToken('tok', NEW_PW);
      expect(loginThrottle.clear).toHaveBeenCalledWith('budi@a.com');
    });
  });
});
