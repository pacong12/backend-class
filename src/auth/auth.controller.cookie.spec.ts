import { UnauthorizedException } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { REFRESH_COOKIE } from './refresh-cookie.js';
import { testPassword } from '../test-utils/passwords.js';

const PW = testPassword();

const tokens = { accessToken: 'access.jwt', refreshToken: 'rt-baru', expiresIn: 900, refreshTtlDays: 30 };

function setup() {
  const auth = {
    login: vi.fn().mockResolvedValue(tokens),
    refresh: vi.fn().mockResolvedValue(tokens),
    logout: vi.fn(),
    changePassword: vi.fn(),
  };
  const ctrl = new AuthController(auth as any, {} as any, {} as any, {} as any);
  const res = { cookie: vi.fn(), clearCookie: vi.fn() };
  const req = (cookies: Record<string, string> = {}) => ({ cookies, ip: '1.2.3.4', headers: { 'user-agent': 'vitest' } }) as any;
  return { ctrl, auth, res, req };
}

describe('Refresh token di cookie httpOnly', () => {
  const prev = process.env.NODE_ENV;
  afterEach(() => (process.env.NODE_ENV = prev));

  it('login: body hanya access token; refresh token dipasang sebagai cookie httpOnly', async () => {
    const { ctrl, res, req } = setup();
    const body = await ctrl.login({ email: 'a@a.com', password: PW }, req(), res as any);
    expect(body).toEqual({ accessToken: 'access.jwt', expiresIn: 900 });
    expect(body).not.toHaveProperty('refreshToken');
    expect(res.cookie).toHaveBeenCalledWith(REFRESH_COOKIE, 'rt-baru', expect.objectContaining({
      httpOnly: true, sameSite: 'strict', path: '/api/auth', maxAge: 30 * 86_400_000,
    }));
  });

  it('cookie Secure di produksi, tidak di development (localhost HTTP)', async () => {
    const { ctrl, res, req } = setup();
    process.env.NODE_ENV = 'production';
    await ctrl.login({ email: 'a@a.com', password: PW }, req(), res as any);
    process.env.NODE_ENV = 'development';
    await ctrl.login({ email: 'a@a.com', password: PW }, req(), res as any);
    expect(res.cookie.mock.calls.map((c: any[]) => c[2].secure)).toEqual([true, false]);
  });

  it('refresh: token dibaca dari cookie, cookie dirotasi', async () => {
    const { ctrl, auth, res, req } = setup();
    await expect(ctrl.refresh({}, req({ [REFRESH_COOKIE]: 'rt-lama' }), res as any)).resolves.toEqual({ accessToken: 'access.jwt', expiresIn: 900 });
    expect(auth.refresh).toHaveBeenCalledWith('rt-lama', expect.any(Object));
    expect(res.cookie).toHaveBeenCalledWith(REFRESH_COOKIE, 'rt-baru', expect.any(Object));
  });

  it('refresh: klien non-browser boleh mengirim token di body; cookie diutamakan', async () => {
    const { ctrl, auth, res, req } = setup();
    await ctrl.refresh({ refreshToken: 'rt-body' }, req(), res as any);
    await ctrl.refresh({ refreshToken: 'rt-body' }, req({ [REFRESH_COOKIE]: 'rt-cookie' }), res as any);
    expect(auth.refresh.mock.calls.map((c: any[]) => c[0])).toEqual(['rt-body', 'rt-cookie']);
  });

  it('refresh tanpa token → 401 tanpa memanggil service', async () => {
    const { ctrl, auth, res, req } = setup();
    await expect(ctrl.refresh({}, req(), res as any)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(auth.refresh).not.toHaveBeenCalled();
  });

  it('refresh dengan token tidak berlaku → 401 dan cookie dihapus dari browser', async () => {
    const { ctrl, auth, res, req } = setup();
    auth.refresh.mockRejectedValue(new UnauthorizedException());
    await expect(ctrl.refresh({}, req({ [REFRESH_COOKIE]: 'basi' }), res as any)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(res.clearCookie).toHaveBeenCalledWith(REFRESH_COOKIE, expect.objectContaining({ path: '/api/auth', httpOnly: true }));
  });

  it('logout: sesi dicabut dan cookie dihapus; tanpa cookie tetap 204', async () => {
    const { ctrl, auth, res, req } = setup();
    await ctrl.logout({}, req({ [REFRESH_COOKIE]: 'rt' }), res as any);
    await ctrl.logout({}, req(), res as any);
    expect(auth.logout).toHaveBeenCalledOnce();
    expect(res.clearCookie).toHaveBeenCalledTimes(2);
  });

  it('ganti password: semua sesi dicabut, cookie ikut dihapus', async () => {
    const { ctrl, res } = setup();
    await ctrl.changePassword({ id: 'u1', email: 'a@a.com', role: 'USER' }, { currentPassword: PW, newPassword: testPassword('baru') }, res as any);
    expect(res.clearCookie).toHaveBeenCalled();
  });
});
