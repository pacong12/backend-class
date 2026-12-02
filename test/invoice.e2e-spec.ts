import { cleanup, createCourse, createTestApp, createUser, dokuNotify, email, login, slug, type TestApp } from './support/app.js';

let t: TestApp;
let admin: Record<string, string>;
beforeAll(async () => {
  t = await createTestApp();
  await createCourse(t, 'invoice');
  await createUser(t, 'admin-inv', 'SUPERADMIN');
  admin = { Authorization: `Bearer ${(await login(t, email('admin-inv'))).token}` };
});
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

/** Order lunas milik `buyer` (akun terverifikasi dengan email yang sama) */
async function paidOrder(buyer: string, verified = true) {
  const { body } = await t.http().post('/api/checkout').send({ productSlug: slug('invoice'), planCode: 'pro', buyerEmail: email(buyer), buyerName: 'Pembeli Uji', buyerPhone: '6281200000001', paymentMethod: 'VIRTUAL_ACCOUNT_BCA' }).expect(201);
  await dokuNotify(t, { order: { invoice_number: body.orderNo, amount: body.total }, transaction: { status: 'SUCCESS' }, channel: { id: 'VIRTUAL_ACCOUNT_BCA' } }).expect(200);
  const order = await t.prisma.order.findUniqueOrThrow({ where: { orderNo: body.orderNo } });
  // fulfill() membuat akun pembeli; tandai verifikasi sesuai skenario
  await t.prisma.user.update({ where: { email: email(buyer) }, data: { emailVerifiedAt: verified ? new Date() : null, passwordHash: (await t.prisma.user.findFirstOrThrow({ where: { email: email('admin-inv') } })).passwordHash } });
  return order;
}
const auth = async (who: string) => ({ Authorization: `Bearer ${(await login(t, email(who))).token}` });

describe('Invoice pesanan', () => {
  it('pembeli: data lengkap tanpa id internal / data mentah DOKU', async () => {
    const order = await paidOrder('inv-pembeli');
    const res = await t.http().get(`/api/auth/me/orders/${order.orderNo}/invoice`).set(await auth('inv-pembeli')).expect(200);
    expect(res.body).toEqual({
      invoiceNo: order.orderNo, orderNo: order.orderNo, issuedAt: expect.any(String), status: 'PAID',
      seller: expect.objectContaining({ name: expect.any(String) }),
      buyer: { name: 'Pembeli Uji', email: email('inv-pembeli'), phone: '6281200000001' },
      items: [{ kind: 'COURSE', title: 'Kelas invoice', planName: 'Pro', tier: 2, qty: 1, unitPrice: 250_000, amount: 250_000 }],
      subtotal: 250_000, discount: 0, coupon: null, total: 250_000, currency: 'IDR',
      payment: { method: 'VIRTUAL_ACCOUNT_BCA', paidAt: expect.any(String), invoiceNo: order.orderNo },
      refund: null,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/rawResponse|viewTokenHash|"id"|userId|productId/);
  });

  it('belum dibayar → 409; milik orang lain → 404; order tamu dengan email belum terverifikasi → 404', async () => {
    const { body } = await t.http().post('/api/checkout').send({ productSlug: slug('invoice'), planCode: 'dasar', buyerEmail: email('inv-pending'), buyerName: 'X' }).expect(201);
    await createUser(t, 'inv-pending');
    await t.prisma.user.update({ where: { email: email('inv-pending') }, data: { emailVerifiedAt: new Date() } });
    await t.http().get(`/api/auth/me/orders/${body.orderNo}/invoice`).set(await auth('inv-pending')).expect(409);

    const other = await paidOrder('inv-lain');
    await t.http().get(`/api/auth/me/orders/${other.orderNo}/invoice`).set(await auth('inv-pending')).expect(404);

    const unverified = await paidOrder('inv-belum', false);
    await t.prisma.order.update({ where: { id: unverified.id }, data: { userId: null } }); // order tamu (dicocokkan lewat email)
    await t.http().get(`/api/auth/me/orders/${unverified.orderNo}/invoice`).set(await auth('inv-belum')).expect(404);
  });

  it('refund: nominal untuk pembeli, alasan hanya untuk admin', async () => {
    const order = await paidOrder('inv-refund');
    await t.http().post(`/api/admin/orders/${order.id}/refund`).set(admin).send({ reason: 'Salah pilih paket', amount: 50_000 }).expect(200);
    const buyer = (await t.http().get(`/api/auth/me/orders/${order.orderNo}/invoice`).set(await auth('inv-refund')).expect(200)).body;
    expect(buyer).toMatchObject({ status: 'REFUNDED', refund: { amount: 50_000, createdAt: expect.any(String) } });
    expect(buyer.refund).not.toHaveProperty('reason');
    const adm = (await t.http().get(`/api/admin/orders/${order.id}/invoice`).set(admin).expect(200)).body;
    expect(adm.refund).toMatchObject({ amount: 50_000, reason: 'Salah pilih paket' });
  });

  it('admin: pembeli yang sudah dianonimkan tampil "Akun dihapus" tanpa email', async () => {
    const order = await paidOrder('inv-anon');
    const u = await t.prisma.user.findUniqueOrThrow({ where: { email: email('inv-anon') } });
    await t.http().post(`/api/admin/users/${u.id}/anonymize`).set(admin).expect((r) => expect([200, 204]).toContain(r.status));
    const inv = (await t.http().get(`/api/admin/orders/${order.id}/invoice`).set(admin).expect(200)).body;
    expect(inv.buyer).toEqual({ name: 'Akun dihapus', email: null, phone: null });
    expect(inv.total).toBe(250_000); // catatan transaksi tetap
  });
});
