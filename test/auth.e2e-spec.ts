import { cleanup, createTestApp, createUser, email, login, PASSWORD, randomPassword, type TestApp } from './support/app.js';

const WRONG = randomPassword();

let t: TestApp;
beforeAll(async () => (t = await createTestApp()));
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

describe('Sistem', () => {
  it('GET /api/health → 200 bila database terjangkau', async () => {
    await t.http().get('/api/health').expect(200).expect({ status: 'ok' });
  });
});

describe('Login & sesi (refresh token di cookie httpOnly)', () => {
  it('login: body hanya access token; refresh token di cookie httpOnly SameSite=Strict Path=/api/auth', async () => {
    await createUser(t, 'login');
    const res = await t.http().post('/api/auth/login').send({ email: email('login'), password: PASSWORD }).expect(200);
    expect(Object.keys(res.body).sort()).toEqual(['accessToken', 'expiresIn']);
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('refresh_token='))!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\/api\/auth/);
  });

  it('rute terlindungi: 401 tanpa token, 200 dengan token', async () => {
    await createUser(t, 'me');
    const { token } = await login(t, email('me'));
    await t.http().get('/api/auth/me').expect(401);
    const me = await t.http().get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
    expect(me.body.email).toBe(email('me'));
  });

  const cookieOf = (r: { headers: Record<string, unknown> }) =>
    (r.headers['set-cookie'] as string[]).find((c) => c.startsWith('refresh_token='))!.split(';')[0];

  it('refresh merotasi cookie; cookie lama masih diterima 30 detik lalu tidak berlaku; logout mencabut sesi', async () => {
    const u = await createUser(t, 'rotasi');
    const { cookie: c1 } = await login(t, email('rotasi'));
    const c2 = cookieOf(await t.http().post('/api/auth/refresh').set('Cookie', c1).expect(200));
    expect(c2).not.toBe(c1);
    // Masa tenggang: respons sebelumnya tidak sampai / tab lain → cookie lama masih bisa dipakai
    await t.http().post('/api/auth/refresh').set('Cookie', c1).expect(200);
    // Setelah 30 detik tidak berlaku lagi
    await t.prisma.session.updateMany({ where: { userId: u.id, rotatedAt: { not: null } }, data: { rotatedAt: new Date(Date.now() - 31_000) } });
    await t.http().post('/api/auth/refresh').set('Cookie', c1).expect(401);
    await t.http().post('/api/auth/logout').set('Cookie', c2).expect(204);
    await t.http().post('/api/auth/refresh').set('Cookie', c2).expect(401); // logout bukan rotasi: tanpa masa tenggang
  });

  it('refresh bersamaan dengan cookie yang sama (beberapa tab) → semua berhasil, tidak ada yang ter-logout', async () => {
    await createUser(t, 'balapan');
    const { cookie } = await login(t, email('balapan'));
    const results = await Promise.all(Array.from({ length: 5 }, () => t.http().post('/api/auth/refresh').set('Cookie', cookie)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
  });

  it('ganti password sesaat setelah rotasi: cookie lama tidak bisa dipakai lewat masa tenggang', async () => {
    await createUser(t, 'tenggang-pw');
    const { cookie: c1 } = await login(t, email('tenggang-pw'));
    const c2 = cookieOf(await t.http().post('/api/auth/refresh').set('Cookie', c1).expect(200));
    const { token } = await login(t, email('tenggang-pw'));
    await t.http().post('/api/auth/change-password').set('Authorization', `Bearer ${token}`).send({ currentPassword: PASSWORD, newPassword: randomPassword() }).expect(204);
    await t.http().post('/api/auth/refresh').set('Cookie', c1).expect(401);
    await t.http().post('/api/auth/refresh').set('Cookie', c2).expect(401);
  });
});

describe('Atur & lupa password', () => {
  async function setupLink(name: string) {
    const u = await createUser(t, name);
    await t.http().post('/api/auth/forgot-password').send({ email: email(name) }).expect(204);
    const mail = t.mails.find((m) => m.to === email(name))!;
    return { u, token: /token=([A-Za-z0-9_-]+)/.exec(mail.msg.text)![1] };
  }

  it('lupa password: respons sama untuk email terdaftar & tidak terdaftar', async () => {
    await createUser(t, 'lupa');
    await t.http().post('/api/auth/forgot-password').send({ email: email('lupa') }).expect(204);
    await t.http().post('/api/auth/forgot-password').send({ email: email('tidak-ada') }).expect(204);
    expect(t.mails.filter((m) => m.to === email('lupa'))).toHaveLength(1);
    expect(t.mails.filter((m) => m.to === email('tidak-ada'))).toHaveLength(0);
  });

  it('tautan atur password hanya bisa dipakai sekali, juga bila diklik bersamaan', async () => {
    const { token } = await setupLink('sekali');
    const newPassword = randomPassword();
    const results = await Promise.all(Array.from({ length: 10 }, () => t.http().post('/api/auth/set-password').send({ token, newPassword })));
    expect(results.filter((r) => r.status === 204)).toHaveLength(1);
    await login(t, email('sekali'), newPassword);
  });

  it('atur password mencabut semua sesi lama', async () => {
    const u = await createUser(t, 'cabut');
    const { cookie } = await login(t, email('cabut'));
    await t.http().post('/api/auth/forgot-password').send({ email: email('cabut') }).expect(204);
    const token = /token=([A-Za-z0-9_-]+)/.exec(t.mails.find((m) => m.to === email('cabut'))!.msg.text)![1];
    await t.http().post('/api/auth/set-password').send({ token, newPassword: randomPassword() }).expect(204);
    await t.http().post('/api/auth/refresh').set('Cookie', cookie).expect(401);
    expect(await t.prisma.session.count({ where: { userId: u.id, revokedAt: null } })).toBe(0);
  });
});

describe('Batas percobaan login per email', () => {
  const attempt = (e: string, password: string, ip: string) =>
    t.http().post('/api/auth/login').set('X-Forwarded-For', ip).send({ email: e, password });

  it('5 password salah (dari IP berbeda) → percobaan ke-6 ditolak 429 walau password benar', async () => {
    await createUser(t, 'kunci');
    for (let i = 1; i <= 5; i++) await attempt(email('kunci'), WRONG, `198.51.100.${i}`).expect(401);
    const res = await attempt(email('kunci'), PASSWORD, '198.51.100.6').expect(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(800);
  });

  it('20 percobaan paralel → hanya 5 yang diperiksa passwordnya', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => attempt(email('paralel'), WRONG, `203.0.113.${i + 1}`)));
    expect(results.filter((r) => r.status === 401)).toHaveLength(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(15);
  });

  it('email tak terdaftar diperlakukan sama (tidak membocorkan email terdaftar)', async () => {
    const codes: number[] = [];
    for (let i = 1; i <= 6; i++) codes.push((await attempt(email('hantu'), WRONG, `192.0.2.${i}`)).status);
    expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
  });
});
