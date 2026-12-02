import { cleanup, createCourse, createTestApp, createUser, dokuNotify, email, PASSWORD, slug, TAG, type TestApp } from './support/app.js';

let t: TestApp;
let a: Awaited<ReturnType<typeof createCourse>>;
let b: Awaited<ReturnType<typeof createCourse>>;
let admin: { Authorization: string };

beforeAll(async () => {
  t = await createTestApp();
  a = await createCourse(t, 'bundel-a');
  b = await createCourse(t, 'bundel-b');
  await createUser(t, 'admin-bundel', 'SUPERADMIN');
  const token = (await t.http().post('/api/auth/login').send({ email: email('admin-bundel'), password: PASSWORD })).body.accessToken;
  admin = { Authorization: `Bearer ${token}` };
});
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

const planId = async (productId: string, code: string) =>
  (await t.prisma.productPlan.findFirstOrThrow({ where: { productId, code } })).id;
const access = (buyer: string, productId: string) =>
  t.prisma.enrollment.findFirst({ where: { user: { email: email(buyer) }, productId }, select: { status: true, planCode: true, tier: true } });
const notify = (orderNo: string, amount: number) =>
  dokuNotify(t, { order: { invoice_number: orderNo, amount }, transaction: { status: 'SUCCESS' }, channel: { id: 'QRIS' } });

describe('Paket bundel ("Paket Pelajar")', () => {
  it('admin membuat bundel → tampil di katalog & punya halaman detail; bundel nonaktif 404', async () => {
    const planIds = [await planId(a.product.id, 'dasar'), await planId(b.product.id, 'pro')];
    await t.http().post('/api/admin/bundles').set(admin)
      .send({ slug: slug('pelajar'), title: 'Paket Pelajar', price: 199_000, isActive: true, planIds }).expect(201);
    await t.http().post('/api/admin/bundles').set(admin)
      .send({ slug: slug('draf'), title: 'Bundel draf', price: 1, isActive: false, planIds }).expect(201);

    const list = (await t.http().get('/api/catalog/bundles').expect(200)).body as { slug: string }[];
    expect(list.map((x) => x.slug)).toContain(slug('pelajar'));
    expect(list.map((x) => x.slug)).not.toContain(slug('draf'));

    const detail = (await t.http().get(`/api/catalog/bundles/${slug('pelajar')}`).expect(200)).body;
    expect(detail).toMatchObject({ title: 'Paket Pelajar', price: 199_000, worth: 100_000 + 250_000 });
    expect(detail.items).toHaveLength(2);
    expect(detail.coverUrl).toBeNull();
    // Ringkasan tiap kelas: lesson draf tidak dihitung
    expect(detail.items[0].product).toMatchObject({ moduleCount: 2, lessonCount: 4, totalDurationSec: expect.any(Number), description: null });
    await t.http().get(`/api/catalog/bundles/${slug('draf')}`).expect(404);
  });

  it('checkout bundel dengan email biasa → bayar → akses ke semua kelas di bundel', async () => {
    const quote = (await t.http().post('/api/checkout/quote').send({ bundleSlug: slug('pelajar') }).expect(200)).body;
    expect(quote).toMatchObject({ total: 199_000, bundle: { title: 'Paket Pelajar' } });

    const order = (await t.http().post('/api/checkout')
      .send({ bundleSlug: slug('pelajar'), buyerEmail: email('siswa'), buyerName: 'Siswa' }).expect(201)).body;
    expect(order.total).toBe(199_000);
    await notify(order.orderNo, 199_000).expect(200, { fulfilled: true });

    expect(await access('siswa', a.product.id)).toEqual({ status: 'ACTIVE', planCode: 'dasar', tier: 1 });
    expect(await access('siswa', b.product.id)).toEqual({ status: 'ACTIVE', planCode: 'pro', tier: 2 });
    // Sudah punya semua isi bundel → tidak ditagih lagi
    await t.http().post('/api/checkout').send({ bundleSlug: slug('pelajar'), buyerEmail: email('siswa'), buyerName: 'Siswa' }).expect(409);
  });

  it('upgrade kelas yang didapat dari bundel: potongan = bagian harga bundel yang dibayar', async () => {
    const share = (await t.prisma.orderItem.findFirstOrThrow({
      where: { productId: a.product.id, order: { buyerEmail: email('siswa'), status: 'PAID', bundleId: { not: null } } },
    })).unitPrice;
    expect(share).toBeLessThan(100_000); // lebih murah dari harga daftar Dasar
    const order = (await t.http().post('/api/checkout')
      .send({ productSlug: slug('bundel-a'), planCode: 'pro', buyerEmail: email('siswa'), buyerName: 'Siswa' }).expect(201)).body;
    expect(order.total).toBe(250_000 - share);
  });

  it('dashboard afiliasi: order bundel tercatat sebagai BUNDLE', async () => {
    const kreator = await createUser(t, 'kreator');
    await t.prisma.user.update({ where: { id: kreator.id }, data: { role: 'AFFILIATE' } });
    const code = `${TAG.toUpperCase()}AFF`;
    await t.http().post('/api/admin/coupons').set(admin)
      .send({ code, type: 'PERCENT', value: 10, affiliateName: 'Kreator', affiliateUserId: kreator.id, commissionPercent: 20 }).expect(201);
    const order = (await t.http().post('/api/checkout')
      .send({ bundleSlug: slug('pelajar'), buyerEmail: email('pembeli-aff'), buyerName: 'P', couponCode: code }).expect(201)).body;
    expect(order.total).toBe(179_100);
    await notify(order.orderNo, 179_100).expect(200);

    const token = (await t.http().post('/api/auth/login').send({ email: kreator.email, password: PASSWORD }).expect(200)).body.accessToken;
    const me = (await t.http().get('/api/affiliate/me').set({ Authorization: `Bearer ${token}` }).expect(200)).body;
    expect(me.coupons[0]).toMatchObject({ code, paidCount: 1, paidRevenue: 179_100, commissionDue: 35_820 });
    expect(me.coupons[0].orders[0].item).toEqual({ kind: 'BUNDLE', title: 'Paket Pelajar' });
  });

  it('refund order bundel mencabut akses semua kelas di dalamnya', async () => {
    const order = (await t.http().post('/api/checkout')
      .send({ bundleSlug: slug('pelajar'), buyerEmail: email('refund-bundel'), buyerName: 'R' }).expect(201)).body;
    await notify(order.orderNo, 199_000).expect(200);
    const id = (await t.prisma.order.findUniqueOrThrow({ where: { orderNo: order.orderNo } })).id;
    await t.http().post(`/api/admin/orders/${id}/refund`).set(admin).send({ reason: 'uji refund bundel' }).expect(200);
    expect((await access('refund-bundel', a.product.id))?.status).toBe('REVOKED');
    expect((await access('refund-bundel', b.product.id))?.status).toBe('REVOKED');
  });
});
