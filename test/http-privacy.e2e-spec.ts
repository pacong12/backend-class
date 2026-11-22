import { cleanup, createCourse, createTestApp, createUser, dokuNotify, email, login, PASSWORD, randomPassword, slug, TAG, trackUser, type TestApp } from './support/app.js';

let t: TestApp;
beforeAll(async () => (t = await createTestApp()));
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

describe('Standar HTTP (RFC 9110 / 6750 / 9457)', () => {
  it('error berformat application/problem+json dengan requestId yang sama dengan header', async () => {
    const res = await t.http().get('/api/catalog/tidak-ada').set('X-Request-Id', `${TAG}-lapor`).expect(404);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.headers['x-request-id']).toBe(`${TAG}-lapor`);
    expect(res.body).toMatchObject({ type: 'about:blank', title: 'Not Found', status: 404, requestId: `${TAG}-lapor` });
  });

  it('metode salah → 405 + Allow; rute tidak ada → 404', async () => {
    const res = await t.http().delete('/api/catalog').expect(405);
    expect(res.headers.allow).toBe('GET, HEAD, OPTIONS');
    await t.http().get('/api/tidak-ada').expect(404);
  });

  it('401 selalu dengan WWW-Authenticate; token tidak valid → error="invalid_token"', async () => {
    expect((await t.http().get('/api/auth/me').expect(401)).headers['www-authenticate']).toBe('Bearer realm="api"');
    const bad = await t.http().get('/api/auth/me').set('Authorization', 'Bearer abc').expect(401);
    expect(bad.headers['www-authenticate']).toBe('Bearer realm="api", error="invalid_token"');
  });

  it('body bukan JSON → 415; JSON rusak → 400; field asing → 400 dengan daftar errors', async () => {
    await t.http().post('/api/auth/login').set('Content-Type', 'text/plain').send('x').expect(415);
    await t.http().post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":').expect(400);
    const res = await t.http().post('/api/auth/login').send({ email: 'a@b.com', password: randomPassword(), role: 'SUPERADMIN' }).expect(400);
    expect(res.body.errors).toEqual(expect.arrayContaining([expect.stringMatching(/role/)]));
  });

  it('USER ke rute admin → 403', async () => {
    await createUser(t, 'bukan-admin');
    const { token } = await login(t, email('bukan-admin'));
    await t.http().get('/api/admin/users').set('Authorization', `Bearer ${token}`).expect(403);
  });
});

describe('Hak data pribadi (UU PDP)', () => {
  it('salinan data, lalu hapus akun: identitas hilang dari seluruh tabel, transaksi tetap untuk pembukuan', async () => {
    const course = await createCourse(t, 'pdp');
    const buyer = email('pdp');
    const name = `Nama Rahasia ${TAG}`;
    const phone = `0812${Date.now().toString().slice(-8)}`;
    const { body: order } = await t.http().post('/api/checkout')
      .send({ productSlug: slug('pdp'), planCode: 'dasar', buyerEmail: buyer, buyerName: name, buyerPhone: phone }).expect(201);
    await dokuNotify(t, { order: { invoice_number: order.orderNo, amount: 100_000 }, customer: { name, email: buyer }, transaction: { status: 'SUCCESS' }, channel: { id: 'QRIS' } }).expect(200);
    const token = /token=([A-Za-z0-9_-]+)/.exec(t.mails.find((m) => m.to === buyer)!.msg.text)![1];
    await t.http().post('/api/auth/set-password').send({ token, newPassword: PASSWORD }).expect(204);
    const { token: access } = await login(t, buyer);
    const auth = { Authorization: `Bearer ${access}` };
    await t.http().put(`/api/lessons/${course.lessons.dasar.id}/progress`).set(auth).send({ completed: true }).expect(200);

    trackUser((await t.prisma.user.findUniqueOrThrow({ where: { email: buyer } })).id); // email berubah setelah dianonimkan
    const exported = await t.http().get('/api/auth/me/data').set(auth).expect(200);
    expect(exported.body).toMatchObject({ email: buyer, orders: [expect.objectContaining({ orderNo: order.orderNo })] });

    await t.http().post('/api/auth/me/delete').set(auth).send({ password: randomPassword() }).expect(401);
    await t.http().post('/api/auth/me/delete').set(auth).send({ password: PASSWORD }).expect(204);

    // Cari identitas pembeli di semua tabel yang pernah menyimpannya
    const p = t.prisma;
    const leaks = await p.$queryRaw<{ n: bigint }[]>`
      SELECT (
        (SELECT count(*) FROM "User" WHERE email = ${buyer} OR name = ${name}) +
        (SELECT count(*) FROM "Order" WHERE "buyerEmail" = ${buyer} OR "buyerName" = ${name} OR "buyerPhone" = ${phone}) +
        (SELECT count(*) FROM "Payment" WHERE "rawResponse"::text LIKE ${'%' + buyer + '%'}) +
        (SELECT count(*) FROM "PaymentWebhookEvent" WHERE payload::text LIKE ${'%' + buyer + '%'} OR payload::text LIKE ${'%' + name + '%'}) +
        (SELECT count(*) FROM "LoginThrottle" WHERE key = ${buyer})
      ) AS n`;
    expect(Number(leaks[0].n)).toBe(0);
    const kept = await p.order.findUniqueOrThrow({ where: { orderNo: order.orderNo }, include: { payments: true } });
    expect(kept).toMatchObject({ status: 'PAID', total: 100_000, buyerName: 'Akun dihapus' });
    expect(kept.payments[0]).toMatchObject({ status: 'SUCCESS', amount: 100_000, method: 'QRIS' });
    await t.http().get('/api/auth/me').set(auth).expect(401);
    expect(t.mails.filter((m) => m.to === buyer).map((m) => m.msg.subject)).toContain('Akun kamu sudah dihapus');
  });
});
