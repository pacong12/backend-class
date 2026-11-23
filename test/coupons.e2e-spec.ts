import { cleanup, createCourse, createTestApp, createUser, dokuNotify, email, login, slug, TAG, type TestApp } from './support/app.js';

let t: TestApp;
let course: Awaited<ReturnType<typeof createCourse>>;
let admin: string;
beforeAll(async () => {
  t = await createTestApp();
  course = await createCourse(t, 'kupon');
  await createUser(t, 'admin-kupon', 'SUPERADMIN');
  admin = (await login(t, email('admin-kupon'))).token;
});
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

const buy = async (buyer: string, code: string) => {
  const res = await t.http().post('/api/checkout').send({ productSlug: slug('kupon'), planCode: 'dasar', buyerEmail: email(buyer), buyerName: 'B', couponCode: code });
  if (res.status === 201) await dokuNotify(t, { order: { invoice_number: res.body.orderNo, amount: res.body.total }, transaction: { status: 'SUCCESS' } }).expect(200);
  return res;
};

describe('Kuota kupon', () => {
  it('order yang di-refund tidak lagi memakai kuota kupon', async () => {
    const code = `${TAG.toUpperCase()}KUOTA`;
    await t.prisma.coupon.create({ data: { code, type: 'PERCENT', value: 10, maxUses: 1, productId: course.product.id } });
    const first = await buy('kuota-1', code);
    expect(first.status).toBe(201);
    expect((await buy('kuota-2', code)).status).toBe(400); // kuota habis

    const orderId = (await t.prisma.order.findUniqueOrThrow({ where: { orderNo: first.body.orderNo } })).id;
    await t.http().post(`/api/admin/orders/${orderId}/refund`).set('Authorization', `Bearer ${admin}`).send({ reason: 'uji kuota' }).expect(200);

    expect((await buy('kuota-3', code)).status).toBe(201); // kuota kembali tersedia
    const list = await t.http().get('/api/admin/coupons').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(list.body.find((c: any) => c.code === code).usedCount).toBe(1);
  });
});
