import { cleanup, createCourse, createTestApp, createUser, dokuNotify, email, login, PASSWORD, randomPassword, slug, type TestApp } from './support/app.js';

let t: TestApp;
beforeAll(async () => (t = await createTestApp()));
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

const register = (name: string, password = PASSWORD) => t.http().post('/api/auth/register').send({ name, email: email(name), password });
const linkFrom = (to: string, path: string) => {
  const m = [...t.mails].reverse().find((x) => x.to === to && x.msg.text.includes(path));
  return m ? new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(m.msg.text)![1] : undefined;
};
const me = (token: string) => t.http().get('/api/auth/me').set('Authorization', `Bearer ${token}`);

describe('Daftar akun & verifikasi email', () => {
  it('daftar → 202, langsung bisa login (belum terverifikasi), verifikasi lewat tautan email', async () => {
    const res = await register('baru').expect(202);
    expect(res.body.message).toMatch(/Silakan masuk/);
    const { token } = await login(t, email('baru'));
    expect((await me(token).expect(200)).body).toMatchObject({ emailVerified: false, emailVerifiedAt: null });

    const verify = linkFrom(email('baru'), 'verifikasi-email')!;
    await t.http().post('/api/auth/verify-email').send({ token: verify }).expect(204);
    expect((await me(token).expect(200)).body.emailVerified).toBe(true);
    await t.http().post('/api/auth/verify-email').send({ token: verify }).expect(400); // sekali pakai
  });

  it('pesan validasi berbahasa Indonesia (problem+json `errors`)', async () => {
    const res = await t.http().post('/api/auth/register').send({ name: '', email: 'a@b', password: randomPassword() }).expect(400);
    expect(res.body).toMatchObject({ status: 400, detail: 'Data yang dikirim tidak valid.' });
    expect(res.body.errors).toEqual(expect.arrayContaining(['Email harus alamat email yang valid.', 'Nama minimal 1 karakter.']));
    expect(JSON.stringify(res.body.errors)).not.toMatch(/\b(must|should)\b/);
  });

  it('password lemah ditolak 400 dengan daftar syarat yang belum terpenuhi', async () => {
    const weak = randomPassword().toLowerCase().replace(/[^a-z0-9]/g, 'z');
    const res = await t.http().post('/api/auth/register').send({ name: 'Uji', email: email('lemah'), password: weak }).expect(400);
    expect(JSON.stringify(res.body)).toMatch(/huruf besar.*simbol/);
  });

  it('email sudah terdaftar: respons sama, akun & password tidak berubah, pemilik diberi tahu', async () => {
    await createUser(t, 'lama');
    const res = await t.http().post('/api/auth/register').send({ name: 'Penyerang', email: email('lama'), password: randomPassword() }).expect(202);
    const fresh = await register('pembanding').expect(202);
    expect(res.body).toEqual(fresh.body);
    await login(t, email('lama')); // password lama tetap berlaku
    expect(t.mails.find((m) => m.to === email('lama'))?.msg.subject).toBe('Ada yang mencoba mendaftar dengan email kamu');
    expect(await t.prisma.user.count({ where: { email: email('lama') } })).toBe(1);
  });

  it('kirim ulang verifikasi: jeda 1 menit (429 + Retry-After); setelah terverifikasi → 409', async () => {
    await register('ulang').expect(202);
    const { token } = await login(t, email('ulang'));
    const auth = { Authorization: `Bearer ${token}` };
    const wait = await t.http().post('/api/auth/resend-verification').set(auth).expect(429);
    expect(Number(wait.headers['retry-after'])).toBeGreaterThan(0);
    await t.http().post('/api/auth/verify-email').send({ token: linkFrom(email('ulang'), 'verifikasi-email') }).expect(204);
    await t.http().post('/api/auth/resend-verification').set(auth).expect(409);
  });

  it('validasi: password minimal 8 karakter, email valid', async () => {
    await t.http().post('/api/auth/register').send({ name: 'X', email: email('pendek'), password: randomPassword().slice(0, 7) }).expect(400);
    await t.http().post('/api/auth/register').send({ name: 'X', email: 'bukan-email', password: PASSWORD }).expect(400);
  });
});

describe('Pendaftaran palsu memakai email orang lain', () => {
  it('pemilik email membeli → akses tidak jatuh ke pendaftar; token pendaftar langsung tidak berlaku', async () => {
    const course = await createCourse(t, 'korban');
    const victim = email('korban');
    const attackerPassword = randomPassword();
    // 1. Penyerang mendaftar memakai email korban dan login
    await t.http().post('/api/auth/register').send({ name: 'Penyerang', email: victim, password: attackerPassword }).expect(202);
    const attacker = await login(t, victim, attackerPassword);
    // 2. Korban (pemilik email asli) membeli kelas dengan emailnya
    const { body: order } = await t.http().post('/api/checkout').send({ productSlug: slug('korban'), planCode: 'dasar', buyerEmail: victim, buyerName: 'Korban' }).expect(201);
    await dokuNotify(t, { order: { invoice_number: order.orderNo, amount: 100_000 }, transaction: { status: 'SUCCESS' }, channel: { id: 'QRIS' } }).expect(200);
    // 3. Penyerang kehilangan akses: password tidak berlaku, sesi dicabut, access token yang dipegang ditolak
    await t.http().post('/api/auth/login').send({ email: victim, password: attackerPassword }).expect(401);
    await t.http().post('/api/auth/refresh').set('Cookie', attacker.cookie).expect(401);
    await me(attacker.token).expect(401);
    await t.http().get(`/api/lessons/${course.lessons.dasar.id}`).set('Authorization', `Bearer ${attacker.token}`).expect(401);
    // 4. Korban mengatur password lewat tautan di emailnya → terverifikasi & bisa membuka kelas
    const setToken = linkFrom(victim, 'atur-password')!;
    const victimPassword = randomPassword();
    await t.http().post('/api/auth/set-password').send({ token: setToken, newPassword: victimPassword }).expect(204);
    const owner = await login(t, victim, victimPassword);
    expect((await me(owner.token).expect(200)).body.emailVerified).toBe(true);
    await t.http().get(`/api/lessons/${course.lessons.dasar.id}`).set('Authorization', `Bearer ${owner.token}`).expect(200);
  });
});
