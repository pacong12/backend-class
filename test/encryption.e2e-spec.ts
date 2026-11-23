import { cleanup, createCourse, createTestApp, createUser, dokuNotify, email, login, slug, type TestApp } from './support/app.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
  await createCourse(t, 'enkripsi');
});
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

const PHONE = '6281234567890';
const cipher = /^enc:v1:[0-9a-f]{8}:/;

describe('Enkripsi data pribadi di database', () => {
  it('nomor HP, IP & perangkat login tersimpan terenkripsi; API mengembalikan nilai asli', async () => {
    const u = await createUser(t, 'enkripsi');
    const { token } = await login(t, email('enkripsi'));
    const auth = { Authorization: `Bearer ${token}` };

    await t.http().patch('/api/auth/me').set(auth).send({ phone: PHONE }).expect(200).expect((r) => expect(r.body.phone).toBe(PHONE));
    expect((await t.http().get('/api/auth/me').set(auth).expect(200)).body.phone).toBe(PHONE);

    const [row] = await t.prisma.$queryRaw<{ phone: string }[]>`SELECT phone FROM "User" WHERE id = ${u.id}`;
    expect(row.phone).toMatch(cipher);
    const [s] = await t.prisma.$queryRaw<{ ip: string; userAgent: string | null }[]>`SELECT ip, "userAgent" FROM "Session" WHERE "userId" = ${u.id}`;
    expect(s.ip).toMatch(cipher);

    const data = (await t.http().get('/api/auth/me/data').set(auth).expect(200)).body;
    expect(data.phone).toBe(PHONE);
    expect(data.sessions[0].ip).not.toMatch(cipher);
  });

  it('checkout: HP pembeli, respons & notifikasi DOKU terenkripsi; admin melihat nilai asli', async () => {
    const { body } = await t.http().post('/api/checkout')
      .send({ productSlug: slug('enkripsi'), planCode: 'dasar', buyerEmail: email('pembeli-enc'), buyerName: 'Pembeli', buyerPhone: PHONE })
      .expect(201);
    const order = await t.prisma.order.findUniqueOrThrow({ where: { orderNo: body.orderNo } });
    expect(order.buyerPhone).toMatch(cipher);

    await dokuNotify(t, { order: { invoice_number: body.orderNo, amount: order.total }, transaction: { status: 'SUCCESS' }, customer: { phone: PHONE } }).expect(200);
    const [ev] = await t.prisma.$queryRaw<{ payload: string }[]>`
      SELECT payload::text FROM "PaymentWebhookEvent" WHERE payload->'order'->>'invoice_number' = ${body.orderNo}`;
    expect(ev.payload).not.toContain(PHONE);
    const [pay] = await t.prisma.$queryRaw<{ raw: string }[]>`SELECT "rawResponse"::text AS raw FROM "Payment" WHERE "orderId" = ${order.id}`;
    expect(pay.raw).not.toContain(PHONE);

    // Akun pembeli yang dibuat dari order ikut menyimpan HP terenkripsi
    const [buyer] = await t.prisma.$queryRaw<{ phone: string }[]>`SELECT phone FROM "User" WHERE email = ${email('pembeli-enc')}`;
    expect(buyer.phone).toMatch(cipher);

    await createUser(t, 'admin-enc', 'SUPERADMIN');
    const admin = { Authorization: `Bearer ${(await login(t, email('admin-enc'))).token}` };
    const detail = (await t.http().get(`/api/admin/orders/${order.id}`).set(admin).expect(200)).body;
    expect(detail.buyerPhone).toBe(PHONE);
    expect(detail.payments[0].rawResponse).toMatchObject({ customer: { phone: PHONE } });
  });
});
