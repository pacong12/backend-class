import { cleanup, createCourse, createTestApp, dokuNotify, email, slug, type TestApp } from './support/app.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
  await createCourse(t, 'halaman-bayar');
});
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

const checkout = (buyer: string, paymentMethod?: string) =>
  t.http().post('/api/checkout').send({ productSlug: slug('halaman-bayar'), planCode: 'dasar', buyerEmail: email(buyer), buyerName: 'Pembeli', ...(paymentMethod ? { paymentMethod } : {}) });

describe('Pilih metode bayar di situs', () => {
  it('daftar metode: VA 4 bank pertama, tanpa PayLater & QRIS (belum aktif); boleh di-cache', async () => {
    const res = await t.http().get('/api/payment-methods').expect(200);
    expect(res.headers['cache-control']).toMatch(/^public/);
    expect(res.body.slice(0, 4).map((m: { code: string }) => m.code)).toEqual(['VIRTUAL_ACCOUNT_BCA', 'VIRTUAL_ACCOUNT_BANK_MANDIRI', 'VIRTUAL_ACCOUNT_BRI', 'VIRTUAL_ACCOUNT_BNI']);
    expect(res.body[0]).toEqual({ code: 'VIRTUAL_ACCOUNT_BCA', group: 'VA', name: 'BCA Virtual Account' });
    expect(res.body.some((m: { code: string }) => m.code === 'QRIS' || m.code.startsWith('PEER_TO_PEER'))).toBe(false);
  });

  it('checkout dengan metode → DOKU hanya diberi metode itu; halaman bayar butuh token', async () => {
    const { body } = await checkout('pilih-va', 'VIRTUAL_ACCOUNT_BRI').expect(201);
    expect(body).toMatchObject({ status: 'PENDING', payment: { type: 'REDIRECT', method: 'VIRTUAL_ACCOUNT_BRI', url: expect.stringContaining(body.orderNo) } });
    expect(t.dokuCheckouts.at(-1)).toMatchObject({ invoiceNumber: body.orderNo, methods: ['VIRTUAL_ACCOUNT_BRI'] });

    const page = await t.http().get(`/api/orders/${body.orderNo}/payment`).query({ token: body.viewToken }).expect(200);
    expect(page.body).toMatchObject({ orderNo: body.orderNo, status: 'PENDING', payment: { method: 'VIRTUAL_ACCOUNT_BRI' } });
    // Nomor order saja (atau token salah) tidak membuka instruksi bayar
    await t.http().get(`/api/orders/${body.orderNo}/payment`).query({ token: 'x'.repeat(32) }).expect(404);
    await t.http().get(`/api/orders/${body.orderNo}/payment`).expect(400);
  });

  it('metode di luar daftar → 400, tidak ada order dibuat', async () => {
    const before = t.dokuCheckouts.length;
    await checkout('pilih-paylater', 'PEER_TO_PEER_KREDIVO').expect(400);
    expect(t.dokuCheckouts.length).toBe(before);
    expect(await t.prisma.order.count({ where: { buyerEmail: email('pilih-paylater') } })).toBe(0);
  });

  it('ganti metode: halaman DOKU baru untuk sisa waktu order; invoice lama yang dibayar tetap memenuhi order sekali', async () => {
    const { body } = await checkout('ganti-metode', 'VIRTUAL_ACCOUNT_BCA').expect(201);
    const changed = await t.http().post(`/api/orders/${body.orderNo}/payment`).send({ token: body.viewToken, paymentMethod: 'EMONEY_OVO' }).expect(200);
    expect(changed.body.payment).toMatchObject({ method: 'EMONEY_OVO' });
    const second = t.dokuCheckouts.at(-1)!;
    expect(second).toMatchObject({ invoiceNumber: `${body.orderNo}M1`, methods: ['EMONEY_OVO'] });
    expect(second.dueMinutes).toBeGreaterThanOrEqual(58);
    expect(second.dueMinutes).toBeLessThanOrEqual(60);

    // Memilih metode yang sama lagi tidak membuat halaman baru
    const n = t.dokuCheckouts.length;
    await t.http().post(`/api/orders/${body.orderNo}/payment`).send({ token: body.viewToken, paymentMethod: 'EMONEY_OVO' }).expect(200);
    expect(t.dokuCheckouts.length).toBe(n);

    // Pembeli ternyata membayar VA BCA (percobaan pertama)
    await dokuNotify(t, { order: { invoice_number: body.orderNo, amount: body.total }, transaction: { status: 'SUCCESS' }, channel: { id: 'VIRTUAL_ACCOUNT_BCA' } }).expect(200);
    const order = await t.prisma.order.findUniqueOrThrow({ where: { orderNo: body.orderNo }, include: { payments: { orderBy: { createdAt: 'asc' } } } });
    expect(order.status).toBe('PAID');
    expect(order.payments.map((p) => [p.invoiceNo, p.status, p.method])).toEqual([
      [body.orderNo, 'SUCCESS', 'VIRTUAL_ACCOUNT_BCA'],
      [`${body.orderNo}M1`, 'EXPIRED', 'EMONEY_OVO'],
    ]);

    // Order lunas: halaman bayar tanpa instruksi, ganti metode ditolak
    const page = await t.http().get(`/api/orders/${body.orderNo}/payment`).query({ token: body.viewToken }).expect(200);
    expect(page.body).toMatchObject({ status: 'PAID', payment: null });
    await t.http().post(`/api/orders/${body.orderNo}/payment`).send({ token: body.viewToken, paymentMethod: 'VIRTUAL_ACCOUNT_BNI' }).expect(409);
  });

  it('pembayaran lewat invoice percobaan kedua juga memenuhi order', async () => {
    const { body } = await checkout('bayar-kedua', 'VIRTUAL_ACCOUNT_BCA').expect(201);
    await t.http().post(`/api/orders/${body.orderNo}/payment`).send({ token: body.viewToken, paymentMethod: 'ONLINE_TO_OFFLINE_ALFA' }).expect(200);
    await dokuNotify(t, { order: { invoice_number: `${body.orderNo}M1`, amount: body.total }, transaction: { status: 'SUCCESS' }, channel: { id: 'ONLINE_TO_OFFLINE_ALFA' } }).expect(200);
    const order = await t.prisma.order.findUniqueOrThrow({ where: { orderNo: body.orderNo }, include: { payments: { orderBy: { createdAt: 'asc' } } } });
    expect(order.status).toBe('PAID');
    expect(order.payments.map((p) => p.status)).toEqual(['EXPIRED', 'SUCCESS']);
    expect(await t.prisma.enrollment.count({ where: { user: { email: email('bayar-kedua') }, status: 'ACTIVE' } })).toBe(1);
  });
});
