import { cleanup, createCourse, createTestApp, createUser, dokuNotify, email, PASSWORD, slug, type TestApp } from './support/app.js';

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
