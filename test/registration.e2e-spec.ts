import { cleanup, createCourse, createTestApp, createUser, dokuNotify, email, enroll, login, PASSWORD, randomPassword, slug, type TestApp } from './support/app.js';

let t: TestApp;
beforeAll(async () => (t = await createTestApp()));
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

const linkFrom = (to: string, path: string) => {
  const m = [...t.mails].reverse().find((x) => x.to === to && x.msg.text.includes(path));
  return m ? new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(m.msg.text)![1] : undefined;
};
const me = (token: string) => t.http().get('/api/auth/me').set('Authorization', `Bearer ${token}`);
const tryLogin = (userEmail: string, password = PASSWORD) => t.http().post('/api/auth/login').send({ email: userEmail, password });
const buy = async (course: string, buyerEmail: string) => {
  const { body: order } = await t.http().post('/api/checkout').send({ productSlug: slug(course), planCode: 'dasar', buyerEmail, buyerName: 'Pembeli' }).expect(201);
  await dokuNotify(t, { order: { invoice_number: order.orderNo, amount: 100_000 }, transaction: { status: 'SUCCESS' }, channel: { id: 'QRIS' } }).expect(200);
};

describe('Akun hanya lewat pembelian', () => {
  it('daftar mandiri ditutup: 403, akun tidak dibuat, email tidak dikirim', async () => {
    const res = await t.http().post('/api/auth/register').send({ name: 'Baru', email: email('baru'), password: PASSWORD }).expect(403);
    expect(res.body.detail).toMatch(/pembelian kelas/);
    expect(await t.prisma.user.count({ where: { email: email('baru') } })).toBe(0);
    expect(t.mails.some((m) => m.to === email('baru'))).toBe(false);
  });

  it('daftar dengan email terdaftar: respons sama, jadi tidak membocorkan akun', async () => {
    await createUser(t, 'lama');
    const send = (e: string) => t.http().post('/api/auth/register').send({ name: 'X', email: e, password: randomPassword() }).expect(403);
    expect((await send(email('lama'))).body.detail).toBe((await send(email('tidak-ada'))).body.detail);
    await login(t, email('lama')); // akun & password tidak berubah
  });

  it('akun tanpa kelas: password benar → 403, password salah → 401; bisa masuk setelah punya kelas', async () => {
    const user = await createUser(t, 'tanpa-kelas', 'USER', { withClass: false });
    const res = await tryLogin(user.email).expect(403);
    expect(res.body.detail).toMatch(/belum punya kelas/);
    expect(res.headers['set-cookie']).toBeUndefined();
    await tryLogin(user.email, randomPassword()).expect(401);
    const { product } = await createCourse(t, 'pertama');
    await enroll(t, user.id, product.id);
    await login(t, user.email);
  });

  it('sesi lama akun yang tidak lagi punya kelas tidak bisa diperpanjang', async () => {
    const user = await createUser(t, 'sesi-lama');
    const { cookie } = await login(t, user.email);
    await t.prisma.enrollment.deleteMany({ where: { userId: user.id } });
    await t.http().post('/api/auth/refresh').set('Cookie', cookie).expect(401);
  });

  it('SUPERADMIN bisa masuk tanpa kelas', async () => {
    await createUser(t, 'admin-tanpa-kelas', 'SUPERADMIN');
    await login(t, email('admin-tanpa-kelas'));
  });

  it('beli → akun dibuat, password diatur dari email → bisa masuk dan hanya membuka kelas yang dibeli', async () => {
    const mine = await createCourse(t, 'dibeli');
    const other = await createCourse(t, 'tidak-dibeli');
    const buyer = email('pembeli');
    await buy('dibeli', buyer);
    const password = randomPassword();
    await t.http().post('/api/auth/set-password').send({ token: linkFrom(buyer, 'atur-password'), newPassword: password }).expect(204);
    const { token } = await login(t, buyer, password);
    expect((await me(token).expect(200)).body.emailVerified).toBe(true);
    const lesson = (id: string) => t.http().get(`/api/lessons/${id}`).set('Authorization', `Bearer ${token}`);
    await lesson(mine.lessons.dasar.id).expect(200);
    await lesson(other.lessons.dasar.id).expect(403);
    await lesson(other.lessons.preview.id).expect(403);
  });
});

describe('Verifikasi email (akun yang belum terverifikasi)', () => {
  it('kirim ulang → tautan sekali pakai; jeda 1 menit (429 + Retry-After); setelah terverifikasi → 409', async () => {
    await createUser(t, 'ulang');
    const { token } = await login(t, email('ulang'));
    const auth = { Authorization: `Bearer ${token}` };
    expect((await me(token).expect(200)).body).toMatchObject({ emailVerified: false, emailVerifiedAt: null });
    await t.http().post('/api/auth/resend-verification').set(auth).expect(204);
    const wait = await t.http().post('/api/auth/resend-verification').set(auth).expect(429);
    expect(Number(wait.headers['retry-after'])).toBeGreaterThan(0);
    const verify = linkFrom(email('ulang'), 'verifikasi-email');
    await t.http().post('/api/auth/verify-email').send({ token: verify }).expect(204);
    expect((await me(token).expect(200)).body.emailVerified).toBe(true);
    await t.http().post('/api/auth/verify-email').send({ token: verify }).expect(400); // sekali pakai
    await t.http().post('/api/auth/resend-verification').set(auth).expect(409);
  });
});

describe('Validasi', () => {
  it('pesan berbahasa Indonesia (problem+json `errors`)', async () => {
    const res = await t.http().post('/api/checkout').send({ productSlug: slug('x'), planCode: 'dasar', buyerEmail: 'a@b', buyerName: '' }).expect(400);
    expect(res.body).toMatchObject({ status: 400, detail: 'Data yang dikirim tidak valid.' });
    expect(JSON.stringify(res.body.errors)).toMatch(/harus alamat email yang valid/);
    expect(JSON.stringify(res.body.errors)).not.toMatch(/\b(must|should)\b/);
  });

  it('atur password: password lemah atau terlalu pendek ditolak 400 dengan daftar syaratnya', async () => {
    await createCourse(t, 'lemah');
    await buy('lemah', email('lemah'));
    const token = linkFrom(email('lemah'), 'atur-password');
    const set = (newPassword: string) => t.http().post('/api/auth/set-password').send({ token, newPassword });
    const res = await set(randomPassword().toLowerCase().replace(/[^a-z0-9]/g, 'z')).expect(400);
    expect(JSON.stringify(res.body)).toMatch(/huruf besar.*simbol/);
    await set(randomPassword().slice(0, 7)).expect(400);
    await set(randomPassword()).expect(204); // penolakan tidak menghanguskan tautan
  });
});

describe('Akun lama hasil daftar mandiri memakai email orang lain', () => {
  it('pemilik email membeli → akses tidak jatuh ke pendaftar; sesi & token pendaftar tidak berlaku', async () => {
    const course = await createCourse(t, 'korban');
    const victim = email('korban');
    // 1. Akun belum terverifikasi yang dikuasai penyerang, masih punya sesi
    const account = await createUser(t, 'korban');
    const attacker = await login(t, victim);
    // 2. Pemilik email asli membeli kelas
    await buy('korban', victim);
    // 3. Penyerang kehilangan akses: password, sesi, dan access token ditolak
    await tryLogin(victim).expect(401);
    await t.http().post('/api/auth/refresh').set('Cookie', attacker.cookie).expect(401);
    await me(attacker.token).expect(401);
    await t.http().get(`/api/lessons/${course.lessons.dasar.id}`).set('Authorization', `Bearer ${attacker.token}`).expect(401);
    // 4. Korban mengatur password lewat tautan di emailnya → terverifikasi & bisa membuka kelas
    const password = randomPassword();
    await t.http().post('/api/auth/set-password').send({ token: linkFrom(victim, 'atur-password'), newPassword: password }).expect(204);
    const owner = await login(t, victim, password);
    expect((await me(owner.token).expect(200)).body).toMatchObject({ id: account.id, emailVerified: true });
    await t.http().get(`/api/lessons/${course.lessons.dasar.id}`).set('Authorization', `Bearer ${owner.token}`).expect(200);
  });
});
