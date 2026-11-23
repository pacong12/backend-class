import { BadRequestException, ConflictException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { TooManyAttemptsException } from '../common/too-many-attempts.exception.js';
import { RegistrationService, VERIFY_TTL_HOURS } from './registration.service.js';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
/** Password uji dibuat acak, tidak ditulis di repo */
const PW = `pw-${randomBytes(12).toString('base64url')}`;

function setup() {
  const tx = { userToken: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) }, user: { updateMany: vi.fn() } };
  const prisma = {
    user: { findUnique: vi.fn().mockResolvedValue(null), findUniqueOrThrow: vi.fn(), create: vi.fn(async ({ data }: any) => ({ id: 'u1', ...data })), deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
    userToken: { findUnique: vi.fn(), findFirst: vi.fn().mockResolvedValue(null), deleteMany: vi.fn(), create: vi.fn() },
    $transaction: vi.fn(async (arg: any) => (typeof arg === 'function' ? arg(tx) : arg)),
  };
  const mail = { send: vi.fn().mockResolvedValue(true), brand: 'Kelas' };
  const config = { get: (k: string) => (k === 'FRONTEND_URL' ? 'https://kelas.test' : undefined) };
  return { service: new RegistrationService(prisma as any, mail as any, config as any), prisma, tx, mail };
}

describe('RegistrationService.register', () => {
  it('email baru: akun dibuat (belum terverifikasi), password di-hash, email verifikasi 24 jam dikirim', async () => {
    const s = setup();
    await s.service.register({ name: ' Budi ', email: ' Budi@A.com ', password: PW });
    const data = s.prisma.user.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ email: 'budi@a.com', name: 'Budi' });
    expect(data).not.toHaveProperty('emailVerifiedAt');
    expect(await argon2.verify(data.passwordHash, PW)).toBe(true);
    const token = s.prisma.userToken.create.mock.calls[0][0].data;
    expect(token.expiresAt.getTime() - Date.now()).toBeGreaterThan((VERIFY_TTL_HOURS - 0.1) * 3_600_000);
    const [to, msg] = s.mail.send.mock.calls[0];
    expect(to).toBe('budi@a.com');
    expect(msg.subject).toBe('Verifikasi email kamu');
    const raw = /verifikasi-email\?token=([A-Za-z0-9_-]+)/.exec(msg.text)![1];
    expect(token.tokenHash).toBe(sha256(raw)); // yang disimpan hash, bukan token mentah
  });

  it('email sudah terdaftar: akun tidak diubah, pemiliknya diberi tahu (respons API tetap sama)', async () => {
    const s = setup();
    s.prisma.user.findUnique.mockResolvedValue({ name: 'Pemilik' });
    await s.service.register({ name: 'Penyerang', email: 'budi@a.com', password: `${PW}-lain` });
    expect(s.prisma.user.create).not.toHaveBeenCalled();
    expect(s.mail.send.mock.calls[0][1].subject).toBe('Ada yang mencoba mendaftar dengan email kamu');
    expect(s.mail.send.mock.calls[0][1].text).toContain('https://kelas.test/lupa-password');
  });

  it('password memuat bagian email → 400, sebelum melihat apakah email terdaftar', async () => {
    const s = setup();
    await expect(s.service.register({ name: 'B', email: 'santoso@a.com', password: `Santoso-${PW}` })).rejects.toThrow('nama atau email');
    expect(s.prisma.user.findUnique).not.toHaveBeenCalled();
    expect(s.mail.send).not.toHaveBeenCalled();
  });

  it('pendaftaran bersamaan dengan email sama (unique bentrok) tidak error', async () => {
    const s = setup();
    s.prisma.user.create.mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' }));
    await expect(s.service.register({ name: 'B', email: 'b@a.com', password: PW })).resolves.toBeUndefined();
    expect(s.mail.send).not.toHaveBeenCalled();
  });
});

describe('RegistrationService.verify', () => {
  it.each([
    ['tidak ada', null],
    ['sudah dipakai', { id: 't', userId: 'u1', purpose: 'EMAIL_VERIFICATION', usedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) }],
    ['kedaluwarsa', { id: 't', userId: 'u1', purpose: 'EMAIL_VERIFICATION', usedAt: null, expiresAt: new Date(Date.now() - 1) }],
  ])('400 bila token %s', async (_, rec) => {
    const s = setup();
    s.prisma.userToken.findUnique.mockResolvedValue(rec);
    await expect(s.service.verify('tok')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('token reset password tidak bisa dipakai untuk verifikasi email', async () => {
    const s = setup();
    s.prisma.userToken.findUnique.mockResolvedValue({ id: 't', userId: 'u1', purpose: 'PASSWORD_RESET', usedAt: null, expiresAt: new Date(Date.now() + 60_000) });
    await expect(s.service.verify('tok')).rejects.toBeInstanceOf(BadRequestException);
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('menandai email terverifikasi; klaim bersyarat (klik bersamaan hanya berhasil sekali)', async () => {
    const s = setup();
    s.prisma.userToken.findUnique.mockResolvedValue({ id: 't', userId: 'u1', purpose: 'EMAIL_VERIFICATION', usedAt: null, expiresAt: new Date(Date.now() + 60_000) });
    await s.service.verify('tok');
    expect(s.prisma.userToken.findUnique).toHaveBeenCalledWith({ where: { tokenHash: sha256('tok') } });
    expect(s.tx.userToken.updateMany).toHaveBeenCalledWith({ where: { id: 't', usedAt: null }, data: { usedAt: expect.any(Date) } });
    expect(s.tx.user.updateMany).toHaveBeenCalledWith({ where: { id: 'u1', emailVerifiedAt: null }, data: { emailVerifiedAt: expect.any(Date) } });

    s.tx.userToken.updateMany.mockResolvedValue({ count: 0 });
    await expect(s.service.verify('tok')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('RegistrationService.resend', () => {
  it('sudah terverifikasi → 409', async () => {
    const s = setup();
    s.prisma.user.findUniqueOrThrow.mockResolvedValue({ email: 'b@a.com', name: 'B', emailVerifiedAt: new Date() });
    await expect(s.service.resend('u1')).rejects.toBeInstanceOf(ConflictException);
  });

  it('jeda 1 menit → 429 dengan sisa waktu; setelahnya tautan lama diganti yang baru', async () => {
    const s = setup();
    s.prisma.user.findUniqueOrThrow.mockResolvedValue({ email: 'b@a.com', name: 'B', emailVerifiedAt: null });
    s.prisma.userToken.findFirst.mockResolvedValueOnce({ createdAt: new Date(Date.now() - 20_000) });
    const err = await s.service.resend('u1').catch((e) => e);
    expect(err).toBeInstanceOf(TooManyAttemptsException);
    expect(err.retryAfterSeconds).toBeGreaterThanOrEqual(39);

    s.prisma.userToken.findFirst.mockResolvedValueOnce({ createdAt: new Date(Date.now() - 61_000) });
    await s.service.resend('u1');
    expect(s.prisma.userToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1', purpose: 'EMAIL_VERIFICATION', usedAt: null } });
    expect(s.mail.send).toHaveBeenCalledOnce();
  });
});

describe('RegistrationService.removeStaleUnverified', () => {
  it('hanya akun daftar-sendiri USER, belum terverifikasi > 7 hari, tanpa order & akses', async () => {
    const s = setup();
    await expect(s.service.removeStaleUnverified()).resolves.toBe(2);
    const where = s.prisma.user.deleteMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ role: 'USER', emailVerifiedAt: null, tokens: { some: { purpose: 'EMAIL_VERIFICATION' } }, orders: { none: {} }, enrollments: { none: {} } });
    expect(Math.abs(where.createdAt.lt.getTime() - (Date.now() - 7 * 86_400_000))).toBeLessThan(1000);
  });
});
