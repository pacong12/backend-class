import { cleanup, createCourse, createTestApp, createUser, dokuNotify, email, PASSWORD, slug, TAG, type TestApp } from './support/app.js';

let t: TestApp;
let course: Awaited<ReturnType<typeof createCourse>>;
let admin: string;

beforeAll(async () => {
  t = await createTestApp();
  course = await createCourse(t, 'bayar');
  await createUser(t, 'admin-bayar', 'SUPERADMIN');
  admin = (await t.http().post('/api/auth/login').send({ email: email('admin-bayar'), password: PASSWORD })).body.accessToken;
});
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

const checkout = (buyer: string, planCode = 'dasar', extra: Record<string, unknown> = {}) =>
  t.http().post('/api/checkout').send({ productSlug: slug('bayar'), planCode, buyerEmail: email(buyer), buyerName: 'Pembeli', ...extra });
const notify = (orderNo: string, amount: number, status = 'SUCCESS', opts = {}) =>
  dokuNotify(t, { order: { invoice_number: orderNo, amount }, transaction: { status }, channel: { id: 'VIRTUAL_ACCOUNT_BCA' } }, opts);
const access = async (buyer: string) =>
  t.prisma.enrollment.findFirst({ where: { user: { email: email(buyer) }, productId: course.product.id }, select: { status: true, planCode: true, tier: true } });

describe('Checkout & notifikasi DOKU', () => {
  it('checkout: harga dari server, link bayar DOKU, order PENDING', async () => {
    const res = await checkout('budi').expect(201);
    expect(res.body).toMatchObject({ status: 'PENDING', total: 100_000, payUrl: `https://doku.test/pay/${res.body.orderNo}` });
    expect(t.dokuCheckouts.at(-1)).toMatchObject({ invoiceNumber: res.body.orderNo, amount: 100_000 });
    await checkout('budi', 'dasar', { total: 1 }).expect(400); // harga dari klien ditolak
  });

  it('signature salah → 401 dan tidak ada akses', async () => {
    const { body } = await checkout('palsu').expect(201);
    const res = await notify(body.orderNo, 100_000, 'SUCCESS', { secret: 'bukan-secret' }).expect(401);
    expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(await access('palsu')).toBeNull();
  });

  it('nominal berbeda dari tagihan diabaikan', async () => {
    const { body } = await checkout('nominal').expect(201);
    await notify(body.orderNo, 1).expect(200, { ignored: 'amount-mismatch' });
    expect(await access('nominal')).toBeNull();
  });

  it('SUCCESS: akun & akses dibuat, email berisi tautan atur password dan bukti bayar; ulangan tidak memproses lagi', async () => {
    const { body } = await checkout('lunas').expect(201);
    const rid = `${TAG}-rid`;
    await notify(body.orderNo, 100_000, 'SUCCESS', { requestId: rid }).expect(200, { fulfilled: true });
    await notify(body.orderNo, 100_000, 'SUCCESS', { requestId: rid }).expect(200, { duplicate: true });
    await notify(body.orderNo, 100_000).expect(200, { fulfilled: false });
    expect(await access('lunas')).toEqual({ status: 'ACTIVE', planCode: 'dasar', tier: 1 });
    const mail = t.mails.filter((m) => m.to === email('lunas'));
    expect(mail).toHaveLength(1);
    expect(mail[0].msg.text).toMatch(/atur-password\?token=/);
    expect(mail[0].msg.text).toContain(body.orderNo);
    expect(mail[0].msg.text).toContain('Virtual Account BCA');
  });

  it('FAILED diabaikan (pembeli bisa mencoba metode lain); SUCCESS setelahnya tetap memberi akses', async () => {
    const { body } = await checkout('coba-lagi').expect(201);
    await notify(body.orderNo, 100_000, 'FAILED').expect(200, { ignored: 'status-FAILED' });
    await notify(body.orderNo, 100_000).expect(200, { fulfilled: true });
    expect((await access('coba-lagi'))?.status).toBe('ACTIVE');
  });

  it('pembayaran telat setelah EXPIRED tetap memberi akses', async () => {
    const { body } = await checkout('telat').expect(201);
    await notify(body.orderNo, 100_000, 'EXPIRED').expect(200, { status: 'EXPIRED' });
    await notify(body.orderNo, 100_000).expect(200, { fulfilled: true });
    const order = await t.prisma.order.findUnique({ where: { orderNo: body.orderNo } });
    expect(order?.status).toBe('PAID');
  });

  it('sudah punya akses tier setara → 409; upgrade ke Pro cukup bayar selisih', async () => {
    const first = await checkout('upgrade').expect(201);
    await notify(first.body.orderNo, 100_000).expect(200);
    await checkout('upgrade').expect(409);
    const pro = await checkout('upgrade', 'pro').expect(201);
    // Pemilik Dasar (100 rb) membayar selisih ke Pro (250 rb)
    expect((await t.prisma.order.findUniqueOrThrow({ where: { orderNo: pro.body.orderNo } })).total).toBe(150_000);
    await notify(pro.body.orderNo, 150_000).expect(200, { fulfilled: true });
    expect(await access('upgrade')).toEqual({ status: 'ACTIVE', planCode: 'pro', tier: 2 });
  });

  it('refund upgrade → kembali ke paket Dasar; refund Dasar → akses dicabut; refund ulang → 409', async () => {
    const dasar = await checkout('refund').expect(201);
    await notify(dasar.body.orderNo, 100_000).expect(200);
    const pro = await checkout('refund', 'pro').expect(201);
    await notify(pro.body.orderNo, 150_000).expect(200); // selisih upgrade
    const id = async (no: string) => (await t.prisma.order.findUniqueOrThrow({ where: { orderNo: no } })).id;
    const auth = { Authorization: `Bearer ${admin}` };
    await t.http().post(`/api/admin/orders/${await id(pro.body.orderNo)}/refund`).set(auth).send({ reason: 'uji refund' }).expect(200);
    expect(await access('refund')).toEqual({ status: 'ACTIVE', planCode: 'dasar', tier: 1 });
    await t.http().post(`/api/admin/orders/${await id(dasar.body.orderNo)}/refund`).set(auth).send({ reason: 'uji refund' }).expect(200);
    expect((await access('refund'))?.status).toBe('REVOKED');
    await t.http().post(`/api/admin/orders/${await id(dasar.body.orderNo)}/refund`).set(auth).send({ reason: 'uji refund' }).expect(409);
  });

  it('catatan refund: alasan wajib, sebagian, tercatat di detail order & statistik', async () => {
    const { body } = await checkout('refund-sebagian').expect(201);
    await notify(body.orderNo, 100_000).expect(200);
    const id = (await t.prisma.order.findUniqueOrThrow({ where: { orderNo: body.orderNo } })).id;
    const auth = { Authorization: `Bearer ${admin}` };
    await t.http().post(`/api/admin/orders/${id}/refund`).set(auth).send({}).expect(400); // alasan wajib
    await t.http().post(`/api/admin/orders/${id}/refund`).set(auth).send({ reason: 'kelebihan', amount: 999_999 }).expect(400);
    await t.http().post(`/api/admin/orders/${id}/refund`).set(auth).send({ reason: 'kompensasi keterlambatan', amount: 40_000 }).expect(200);
    const detail = await t.http().get(`/api/admin/orders/${id}`).set(auth).expect(200);
    expect(detail.body).toMatchObject({ status: 'REFUNDED', refund: { amount: 40_000, reason: 'kompensasi keterlambatan', actor: { email: email('admin-bayar') } } });
  });

  it('kupon 100% langsung lunas tanpa DOKU; kuota kupon dihormati', async () => {
    await t.prisma.coupon.create({ data: { code: `${TAG.toUpperCase()}GRATIS`, type: 'PERCENT', value: 100, maxUses: 1, productId: course.product.id } });
    const before = t.dokuCheckouts.length;
    const res = await checkout('gratis', 'dasar', { couponCode: `${TAG}gratis` }).expect(201);
    expect(res.body).toMatchObject({ status: 'PAID', total: 0, payUrl: null });
    expect(t.dokuCheckouts.length).toBe(before);
    await checkout('gratis-2', 'dasar', { couponCode: `${TAG}gratis` }).expect(400);
  });
});
