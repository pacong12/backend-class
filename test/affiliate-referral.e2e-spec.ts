import { cleanup, createCourse, createTestApp, createUser, dokuNotify, email, login, TAG, slug, type TestApp } from './support/app.js';

let t: TestApp;
let course: Awaited<ReturnType<typeof createCourse>>;
let auth: { Authorization: string };
let kreator: Awaited<ReturnType<typeof createUser>>;
const CODE = `${TAG.toUpperCase()}REF`;

beforeAll(async () => {
  t = await createTestApp();
  course = await createCourse(t, 'referal');
  await createUser(t, 'admin-referal', 'SUPERADMIN');
  auth = { Authorization: `Bearer ${(await login(t, email('admin-referal'))).token}` };
  kreator = await createUser(t, 'kreator-referal');
  await t.prisma.user.update({ where: { id: kreator.id }, data: { role: 'AFFILIATE' } });
  await t.prisma.coupon.create({
    data: { code: CODE, type: 'PERCENT', value: 10, commissionPercent: 20, affiliateName: 'Kreator', affiliateUserId: kreator.id, productId: course.product.id },
  });
});
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

const buy = async (buyer: string, couponCode?: string) => {
  const res = await t.http().post('/api/checkout')
    .send({ productSlug: slug('referal'), planCode: 'dasar', buyerEmail: email(buyer), buyerName: 'B', ...(couponCode ? { couponCode } : {}) }).expect(201);
  await dokuNotify(t, { order: { invoice_number: res.body.orderNo, amount: res.body.total }, transaction: { status: 'SUCCESS' } }).expect(200);
  return (await t.prisma.order.findUniqueOrThrow({ where: { orderNo: res.body.orderNo } })).id;
};

describe('Order admin menampilkan afiliasi', () => {
  it('daftar & detail memuat afiliasi + komisi, filter affiliateUserId', async () => {
    const affId = await buy('pembeli-aff', CODE);
    const plainId = await buy('pembeli-biasa');

    const detail = (await t.http().get(`/api/admin/orders/${affId}`).set(auth).expect(200)).body;
    expect(detail.affiliate).toEqual({ id: kreator.id, name: kreator.name, email: kreator.email });
    expect(detail.affiliateCommission).toBeGreaterThan(0);
    expect((await t.http().get(`/api/admin/orders/${plainId}`).set(auth).expect(200)).body.affiliate).toBeNull();

    const list = (await t.http().get('/api/admin/orders?pageSize=100').set(auth).expect(200)).body.items;
    expect(list.find((o: any) => o.id === affId)).toMatchObject({ affiliate: { id: kreator.id, email: kreator.email }, affiliateCommission: detail.affiliateCommission });
    expect(list.find((o: any) => o.id === plainId)).toMatchObject({ affiliate: null, affiliateCommission: 0 });

    const filtered = (await t.http().get(`/api/admin/orders?affiliateUserId=${kreator.id}`).set(auth).expect(200)).body.items;
    expect(filtered.map((o: any) => o.id)).toEqual([affId]);
    await t.http().get('/api/admin/orders?affiliateUserId=bukan-uuid').set(auth).expect(400);
  });
});

describe('GET /api/referral/:code', () => {
  it('kode valid: info publik tanpa data pribadi afiliasi', async () => {
    const res = (await t.http().get(`/api/referral/${CODE.toLowerCase()}`).expect(200)).body;
    expect(res).toEqual({ code: CODE, type: 'PERCENT', value: 10, appliesTo: 'ANY', productId: course.product.id });
  });

  it('nonaktif, bukan kupon afiliasi, dan tidak ada → 404', async () => {
    const off = `${TAG.toUpperCase()}OFF`;
    const plain = `${TAG.toUpperCase()}PLAIN`;
    await t.prisma.coupon.create({ data: { code: off, type: 'FIXED', value: 5000, isActive: false, affiliateUserId: kreator.id, affiliateName: 'Kreator' } });
    await t.prisma.coupon.create({ data: { code: plain, type: 'FIXED', value: 5000 } });
    for (const c of [off, plain, 'TIDAKADA']) {
      const res = await t.http().get(`/api/referral/${c}`).expect(404);
      expect(res.body.detail).toBe('Kode referal tidak ditemukan.');
    }
  });
});

describe('Kebocoran afiliasi', () => {
  it('pemilik kupon tidak bisa memakainya (quote & checkout)', async () => {
    const body = { productSlug: slug('referal'), planCode: 'dasar', couponCode: CODE };
    const tok = (await login(t, kreator.email)).token;
    const res = await t.http().post('/api/checkout/quote').set({ Authorization: `Bearer ${tok}` }).send(body).expect(400);
    expect(res.body.detail).toBe('Kupon ini tidak bisa dipakai oleh pemiliknya.');
    await t.http().post('/api/checkout').send({ ...body, buyerEmail: kreator.email.toUpperCase(), buyerName: 'K' }).expect(400);
  });

  it('afiliasi & persen dibekukan saat order dibuat, bukan saat bayar', async () => {
    const other = await createUser(t, 'afiliasi-lain');
    const code = `${TAG.toUpperCase()}FRZ`;
    const coupon = await t.prisma.coupon.create({
      data: { code, type: 'PERCENT', value: 10, commissionPercent: 20, affiliateName: 'K', affiliateUserId: kreator.id, productId: course.product.id },
    });
    const res = await t.http().post('/api/checkout')
      .send({ productSlug: slug('referal'), planCode: 'dasar', buyerEmail: email('beku'), buyerName: 'B', couponCode: code }).expect(201);
    await t.prisma.coupon.update({ where: { id: coupon.id }, data: { affiliateUserId: other.id, commissionPercent: 90 } });
    await dokuNotify(t, { order: { invoice_number: res.body.orderNo, amount: res.body.total }, transaction: { status: 'SUCCESS' } }).expect(200);
    const o = await t.prisma.order.findUniqueOrThrow({ where: { orderNo: res.body.orderNo } });
    expect(o).toMatchObject({ affiliateUserId: kreator.id, affiliatePercent: 20, affiliateCommission: Math.floor((res.body.total * 20) / 100) });
  });

  it('dashboard & daftar order afiliasi tidak memuat data pembeli', async () => {
    const tok = (await login(t, kreator.email)).token;
    const h = { Authorization: `Bearer ${tok}` };
    const text = JSON.stringify([
      (await t.http().get('/api/affiliate/me').set(h).expect(200)).body,
      (await t.http().get('/api/affiliate/me/orders').set(h).expect(200)).body,
    ]);
    expect(text).not.toMatch(/buyer|@e2e\.test|pembeli-aff/i);
  });
});
