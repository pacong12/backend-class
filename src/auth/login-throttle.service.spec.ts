import { TooManyAttemptsException } from '../common/too-many-attempts.exception.js';
import { LOGIN_LIMIT, LoginThrottleService } from './login-throttle.service.js';

function setup() {
  const prisma = {
    loginThrottle: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
    $queryRaw: vi.fn().mockResolvedValue([{ failures: 1, lockedUntil: null }]),
  };
  return { service: new LoginThrottleService(prisma as any), prisma };
}

describe('LoginThrottleService', () => {
  it('aturan: 5 kegagalan dalam 15 menit → terkunci 15 menit', () => {
    expect(LOGIN_LIMIT).toEqual({ maxFailures: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 });
  });

  const withCount = (failures: number, lockedUntil: Date | null = null) => {
    const s = setup();
    s.prisma.$queryRaw.mockResolvedValue([{ failures, lockedUntil }]);
    return s;
  };

  it.each([1, 3, 5])('percobaan ke-%i dalam jendela: lanjut ke pemeriksaan password', async (n) => {
    await expect(withCount(n).service.registerAttempt('a@a.com')).resolves.toBeUndefined();
  });

  it('percobaan ke-6: 429 dengan sisa waktu kunci (detik, dibulatkan ke atas)', async () => {
    const err = await withCount(6, new Date(Date.now() + 90_500)).service.registerAttempt('a@a.com').catch((e) => e);
    expect(err).toBeInstanceOf(TooManyAttemptsException);
    expect(err.getStatus()).toBe(429);
    expect(err.retryAfterSeconds).toBeGreaterThanOrEqual(90);
    expect(err.retryAfterSeconds).toBeLessThanOrEqual(91);
  });

  it('dihitung dengan satu perintah atomik yang mengembalikan hitungan terbaru', async () => {
    const { service, prisma } = withCount(1);
    await service.registerAttempt('a@a.com');
    const sql = prisma.$queryRaw.mock.calls[0][0].join('?');
    expect(sql).toMatch(/INSERT INTO "LoginThrottle".*ON CONFLICT \("key"\) DO UPDATE.*RETURNING "failures", "lockedUntil"/s);
  });

  it('pembersihan hanya menghapus catatan > 24 jam yang tidak sedang terkunci', async () => {
    const { service, prisma } = setup();
    await expect(service.cleanup()).resolves.toBe(2);
    const where = prisma.loginThrottle.deleteMany.mock.calls[0][0].where;
    expect(Math.abs(where.windowStart.lt.getTime() - (Date.now() - 24 * 3_600_000))).toBeLessThan(1000);
    expect(where.OR).toEqual([{ lockedUntil: null }, { lockedUntil: { lt: expect.any(Date) } }]);
  });
});
