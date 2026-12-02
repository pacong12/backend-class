import { BadGatewayException, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { OrdersService, splitPrice } from './orders.service.js';
import { testPassword } from '../test-utils/passwords.js';
import { decryptField, decryptJson } from '../common/field-crypto.js';

const OTHER_HASH = testPassword();

const plan = { id: 'plan-1', code: 'standar', name: 'Standar', tier: 1, price: 150000, isActive: true };
const product = { id: 'p1', slug: 'kelas', title: 'Kelas AI', isPublished: true, plans: [plan, { ...plan, id: 'plan-2', code: 'lama', isActive: false }] };
const dto = { productSlug: 'kelas', planCode: 'standar', buyerEmail: '  Budi@Contoh.COM ', buyerName: ' Budi ', buyerPhone: '081234567890' };
const coupon = (over: Record<string, unknown> = {}) => ({
  id: 'c1', code: 'HEMAT', type: 'PERCENT', value: 20, isActive: true, productId: null, validFrom: null, validUntil: null, maxUses: null,
  appliesTo: 'ANY', requiresBundleId: null, ...over,
});

function setup(env: Record<string, string> = {}) {
  const tx = {
    order: { updateMany: vi.fn().mockResolvedValue({ count: 1 }), findUniqueOrThrow: vi.fn().mockResolvedValue({ total: 150000 }), update: vi.fn() },
    payment: { updateMany: vi.fn() },
    user: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn(async ({ create }: any) => ({ id: 'new-user', ...create })), update: vi.fn(async ({ where, data }: any) => ({ id: where.id, email: 'budi@contoh.com', name: 'Budi', ...data })) },
    session: { updateMany: vi.fn() },
    enrollment: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn(), updateMany: vi.fn(), findMany: vi.fn().mockResolvedValue([]), update: vi.fn() },
    orderItem: { findFirst: vi.fn().mockResolvedValue(null) },
    refund: { create: vi.fn() },
    productPurchase: { upsert: vi.fn(), findMany: vi.fn().mockResolvedValue([]), update: vi.fn() },
    coupon: { update: vi.fn(), findUnique: vi.fn().mockResolvedValue(null) },
    auditLog: { create: vi.fn() },
  };
  const prisma = {
    product: { findUnique: vi.fn().mockResolvedValue(product) },
    enrollment: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]) },
    bundle: { findUnique: vi.fn() },
    otherProduct: { findUnique: vi.fn() },
    productPurchase: { findMany: vi.fn().mockResolvedValue([]) },
    // Yang sudah dibayar untuk kelas ini (batas potongan upgrade): bawaan = harga penuh paket standar
    orderItem: { findMany: vi.fn().mockResolvedValue([{ unitPrice: 150000, qty: 1, order: { subtotal: 150000, total: 150000 } }]) },
    coupon: { findUnique: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    user: { findUnique: vi.fn().mockResolvedValue(null) },
    order: {
      create: vi.fn(async ({ data }: any) => ({ id: 'o1', ...data, payments: [{ id: 'pay-1', invoiceNo: data.orderNo }] })),
      findMany: vi.fn(),
      update: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), count: vi.fn().mockResolvedValue(0),
    },
    payment: { update: vi.fn(async ({ data }: any) => ({ method: null, expiresAt: null, ...data })), updateMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
    paymentWebhookEvent: { create: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
    $transaction: vi.fn(async (arg: any) => (typeof arg === 'function' ? arg(tx) : Promise.all(arg))),
  };
  const doku = {
    createCheckout: vi.fn().mockResolvedValue({ url: 'https://pay.test/x', tokenId: 'tok', raw: { ok: 1 } }),
    checkStatus: vi.fn(),
  };
  const auth = { createPasswordToken: vi.fn().mockResolvedValue('set-pw-token') };
  const mail = { send: vi.fn().mockResolvedValue(true), brand: 'Kelas Uji' };
  const values: Record<string, string> = { FRONTEND_URL: 'https://kelas.test, https://admin.kelas.test', CHECKOUT_RETURN_URL: 'https://kelas.test/selesai', APP_URL: 'http://localhost:3000', ...env };
  const config = { get: (k: string) => values[k] };
  const service = new OrdersService(prisma as any, doku as any, auth as any, mail as any, config as any);
  return { service, prisma, tx, doku, auth, mail };
}

describe('OrdersService.checkout', () => {
  it.each([
    ['produk tidak ada', { product: null }],
    ['produk draf', { product: { ...product, isPublished: false } }],
  ])('404 bila %s', async (_, { product: p }) => {
    const s = setup();
    s.prisma.product.findUnique.mockResolvedValue(p);
    await expect(s.service.checkout(dto)).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each(['vip', 'lama'])('404 untuk paket "%s" (tidak ada / nonaktif)', async (planCode) => {
    const s = setup();
    await expect(s.service.checkout({ ...dto, planCode })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('409 bila email sudah punya akses tier setara atau lebih tinggi', async () => {
    const s = setup();
    s.prisma.enrollment.findFirst.mockResolvedValue({ id: 'e1' });
    await expect(s.service.checkout(dto)).rejects.toBeInstanceOf(ConflictException);
    const wheres = s.prisma.enrollment.findFirst.mock.calls.map((c: any) => c[0].where);
    expect(wheres).toContainEqual(expect.objectContaining({ productId: 'p1', user: { email: 'budi@contoh.com' }, tier: { gte: 1 } }));
    expect(s.prisma.order.create).not.toHaveBeenCalled();
  });

  it('membuat order dengan harga dari server dan mengembalikan link bayar', async () => {
    const s = setup();
    const res = await s.service.checkout(dto);

    const data = s.prisma.order.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ buyerEmail: 'budi@contoh.com', buyerName: 'Budi', subtotal: 150000, discount: 0, total: 150000 });
    expect(data.orderNo).toMatch(/^INV\d{8}[0-9A-F]{10}$/); // tanpa simbol, 21 karakter
    expect(data.orderNo.length).toBeLessThanOrEqual(30); // batas invoice_number bila kartu kredit aktif
    expect(data.items.create[0]).toMatchObject({ planId: 'plan-1', planCode: 'standar', tier: 1, unitPrice: 150000 });
    expect(data.payments.create).toMatchObject({ invoiceNo: data.orderNo, amount: 150000 });

    expect(res).toMatchObject({ orderNo: data.orderNo, status: 'PENDING', total: 150000, payUrl: 'https://pay.test/x', payment: { type: 'REDIRECT', url: 'https://pay.test/x' } });
    // Token halaman bayar: dikembalikan ke pembeli, hanya hash-nya yang disimpan
    expect(res.viewToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(data.viewTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(data.viewTokenHash).not.toContain(res.viewToken);
    const saved = s.prisma.payment.update.mock.calls[0][0];
    expect(saved).toMatchObject({ where: { id: 'pay-1' }, data: { payUrl: 'https://pay.test/x', providerRef: 'tok' } });
    expect(decryptJson(saved.data.rawResponse)).toEqual({ ok: 1 }); // respons DOKU disimpan terenkripsi
  });

  it('metode bayar dipilih di situs: DOKU hanya diberi metode itu; metode di luar daftar → 400 tanpa membuat order', async () => {
    const s = setup();
    await s.service.checkout({ ...dto, paymentMethod: 'VIRTUAL_ACCOUNT_BCA' });
    expect(s.doku.createCheckout.mock.calls[0][0].methods).toEqual(['VIRTUAL_ACCOUNT_BCA']);
    expect(s.prisma.order.create.mock.calls[0][0].data.payments.create.method).toBe('VIRTUAL_ACCOUNT_BCA');
    await expect(s.service.checkout({ ...dto, paymentMethod: 'PEER_TO_PEER_KREDIVO' })).rejects.toThrow('Metode bayar tidak tersedia');
    await expect(s.service.checkout({ ...dto, paymentMethod: 'QRIS' })).rejects.toThrow('Metode bayar tidak tersedia'); // QRIS belum aktif (bawaan)
    expect(s.prisma.order.create).toHaveBeenCalledOnce();
  });

  it('tanpa metode: DOKU menampilkan semua metode (perilaku lama)', async () => {
    const s = setup();
    await s.service.checkout(dto);
    expect(s.doku.createCheckout.mock.calls[0][0].methods).toBeUndefined();
  });

  it('nomor HP pembeli disimpan terenkripsi; DOKU tetap menerima nomor asli', async () => {
    const s = setup();
    await s.service.checkout(dto);
    const stored = s.prisma.order.create.mock.calls[0][0].data.buyerPhone;
    expect(stored).toMatch(/^enc:v1:/);
    expect(decryptField(stored)).toBe('081234567890');
    expect(s.doku.createCheckout.mock.calls[0][0].customer.phone).toBe('081234567890');
  });

  it('isi notifikasi DOKU disimpan terenkripsi; nomor invoice tetap terbaca', async () => {
    const s = setup();
    const body = { order: { invoice_number: 'INV-9' }, customer: { name: 'Budi', phone: '628123' } };
    await s.service.handleNotification('rid-enc', body, false);
    const saved = s.prisma.paymentWebhookEvent.create.mock.calls[0][0].data.payload;
    expect(saved.order).toEqual({ invoice_number: 'INV-9' });
    expect(JSON.stringify(saved)).not.toContain('628123');
    expect(decryptJson(saved.enc)).toEqual(body);
  });

  it('data yang dikirim ke DOKU: callback, pembeli, dan line item = total', async () => {
    const s = setup();
    await s.service.checkout(dto);
    const arg = s.doku.createCheckout.mock.calls[0][0];
    expect(arg.callbackUrl).toBe(`https://kelas.test/selesai?order=${arg.invoiceNumber}`);
    expect(arg.customer).toEqual({ name: 'Budi', email: 'budi@contoh.com', phone: '081234567890' });
    expect(arg.lineItems.reduce((t: number, i: any) => t + i.price * i.quantity, 0)).toBe(arg.amount);
    expect(arg.dueMinutes).toBe(60);
  });

  it('callback memakai FRONTEND_URL bila CHECKOUT_RETURN_URL kosong', async () => {
    const s = setup({ CHECKOUT_RETURN_URL: '' });
    await s.service.checkout(dto);
    expect(s.doku.createCheckout.mock.calls[0][0].callbackUrl).toMatch(/^https:\/\/kelas\.test\?order=INV\d{8}/);
  });

  it.each([
    ['http://localhost:3000', undefined],
    ['https://api.kelas.test/', 'https://api.kelas.test/api/payments/doku/notify'],
  ])('URL notifikasi untuk APP_URL %s', async (appUrl, expected) => {
    const s = setup({ APP_URL: appUrl });
    await s.service.checkout(dto);
    expect(s.doku.createCheckout.mock.calls[0][0].notificationUrl).toBe(expected);
  });

  describe('kupon', () => {
    it.each([
      ['persen dibulatkan ke bawah', coupon({ value: 33 }), 49500],
      ['potongan tetap', coupon({ type: 'FIXED', value: 50000 }), 50000],
      ['potongan tetap tidak melebihi harga', coupon({ type: 'FIXED', value: 999999 }), 150000],
    ])('%s', async (_, c, discount) => {
      const s = setup();
      s.prisma.coupon.findUnique.mockResolvedValue(c);
      vi.spyOn(s.service, 'fulfill').mockResolvedValue(true); // total 0 masuk jalur gratis
      await s.service.checkout({ ...dto, couponCode: ' hemat ' });
      expect(s.prisma.coupon.findUnique).toHaveBeenCalledWith({ where: { code: 'HEMAT' } });
      expect(s.prisma.order.create.mock.calls[0][0].data).toMatchObject({ discount, total: 150000 - discount, couponId: 'c1' });
    });

    it('dengan diskon, DOKU menerima satu line item seharga total', async () => {
      const s = setup();
      s.prisma.coupon.findUnique.mockResolvedValue(coupon());
      await s.service.checkout({ ...dto, couponCode: 'HEMAT' });
      expect(s.doku.createCheckout.mock.calls[0][0]).toMatchObject({ amount: 120000, lineItems: [{ price: 120000, quantity: 1 }] });
    });

    it.each([
      ['tidak ada', null],
      ['nonaktif', coupon({ isActive: false })],
      ['khusus produk lain', coupon({ productId: 'p-lain' })],
      ['belum berlaku', coupon({ validFrom: new Date(Date.now() + 86_400_000) })],
      ['kedaluwarsa', coupon({ validUntil: new Date(Date.now() - 1000) })],
      ['kuota habis (order lunas + menunggu bayar)', coupon({ maxUses: 5 }), 5],
    ])('400 bila kupon %s', async (_, c, pending = 0) => {
      const s = setup();
      s.prisma.coupon.findUnique.mockResolvedValue(c);
      s.prisma.order.count.mockResolvedValue(pending);
      await expect(s.service.checkout({ ...dto, couponCode: 'HEMAT' })).rejects.toThrow(/Kupon tidak berlaku|Kuota kupon sudah habis/);
      expect(s.prisma.order.create).not.toHaveBeenCalled();
    });

    it('kuota: dihitung dari order lunas + menunggu bayar (refund/kedaluwarsa tidak dihitung)', async () => {
      const s = setup();
      s.prisma.coupon.findUnique.mockResolvedValue(coupon({ maxUses: 5 }));
      s.prisma.order.count.mockResolvedValue(4);
      await expect(s.service.checkout({ ...dto, couponCode: 'HEMAT' })).resolves.toBeDefined();
      expect(s.prisma.order.count.mock.calls[0][0].where).toEqual({ couponId: 'c1', OR: [{ status: 'PAID' }, { status: 'PENDING', expiresAt: { gt: expect.any(Date) } }] });
    });

    it('kupon khusus produk ini diterima', async () => {
      const s = setup();
      s.prisma.coupon.findUnique.mockResolvedValue(coupon({ productId: 'p1' }));
      await expect(s.service.checkout({ ...dto, couponCode: 'HEMAT' })).resolves.toMatchObject({ total: 120000 });
    });

    it('total 0 langsung dipenuhi tanpa memanggil DOKU', async () => {
      const s = setup();
      s.prisma.coupon.findUnique.mockResolvedValue(coupon({ value: 100 }));
      const fulfill = vi.spyOn(s.service, 'fulfill').mockResolvedValue(true);
      await expect(s.service.checkout({ ...dto, couponCode: 'HEMAT' })).resolves.toMatchObject({ status: 'PAID', total: 0, payUrl: null });
      expect(fulfill).toHaveBeenCalledWith('o1', { method: 'FREE' });
      expect(s.doku.createCheckout).not.toHaveBeenCalled();
    });
  });

  it('bila DOKU gagal, order & pembayaran ditandai FAILED dan error diteruskan', async () => {
    const s = setup();
    s.doku.createCheckout.mockRejectedValue(new BadGatewayException());
    await expect(s.service.checkout(dto)).rejects.toBeInstanceOf(BadGatewayException);
    expect(s.prisma.payment.update).toHaveBeenCalledWith({ where: { id: 'pay-1' }, data: { status: 'FAILED' } });
    expect(s.prisma.order.update).toHaveBeenCalledWith({ where: { id: 'o1' }, data: { status: 'FAILED' } });
  });
});

describe('OrdersService.handleNotification', () => {
  const payload = (over: { amount?: unknown; status?: string; invoice?: string } = {}) => ({
    order: { invoice_number: over.invoice ?? 'INV-1', amount: over.amount ?? 150000 },
    transaction: { status: over.status ?? 'SUCCESS' },
    channel: { id: 'VIRTUAL_ACCOUNT_BCA' },
  });

  function withPayment() {
    const s = setup();
    s.prisma.payment.findUnique.mockResolvedValue({ id: 'pay-1', orderId: 'o1', amount: 150000, invoiceNo: 'INV-1' });
    return s;
  }

  const dup = () => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' });

  it('notifikasi ganda yang sudah diproses diabaikan', async () => {
    const s = withPayment();
    s.prisma.paymentWebhookEvent.create.mockRejectedValue(dup());
    s.prisma.paymentWebhookEvent.findUnique.mockResolvedValue({ processedAt: new Date(), signatureValid: true });
    await expect(s.service.handleNotification('rid', payload(), true)).resolves.toEqual({ duplicate: true });
    expect(s.prisma.payment.findUnique).not.toHaveBeenCalled();
  });

  it('notifikasi ulang untuk percobaan yang gagal di tengah proses diproses lagi (pembayaran tidak hilang)', async () => {
    const s = withPayment();
    s.prisma.paymentWebhookEvent.create.mockRejectedValue(dup());
    s.prisma.paymentWebhookEvent.findUnique.mockResolvedValue({ processedAt: null, signatureValid: true });
    const fulfill = vi.spyOn(s.service, 'fulfill').mockResolvedValue(true);
    await expect(s.service.handleNotification('rid', payload(), true)).resolves.toEqual({ fulfilled: true });
    expect(fulfill).toHaveBeenCalledOnce();
    expect(s.prisma.paymentWebhookEvent.update).toHaveBeenCalled();
  });

  it('notifikasi ganda dengan signature tidak valid tetap diabaikan', async () => {
    const s = withPayment();
    s.prisma.paymentWebhookEvent.create.mockRejectedValue(dup());
    s.prisma.paymentWebhookEvent.findUnique.mockResolvedValue({ processedAt: null, signatureValid: false });
    await expect(s.service.handleNotification('invalid:rid', payload(), true)).resolves.toEqual({ duplicate: true });
  });

  it('error database lain tidak ditelan', async () => {
    const s = withPayment();
    s.prisma.paymentWebhookEvent.create.mockRejectedValue(new Error('db down'));
    await expect(s.service.handleNotification('rid', payload(), true)).rejects.toThrow('db down');
  });

  it('signature tidak valid: dicatat, tidak diproses', async () => {
    const s = withPayment();
    await expect(s.service.handleNotification('invalid:rid', payload(), false)).resolves.toEqual({ ignored: 'signature' });
    expect(s.prisma.paymentWebhookEvent.create.mock.calls[0][0].data).toMatchObject({ eventKey: 'invalid:rid', signatureValid: false });
    expect(s.prisma.payment.findUnique).not.toHaveBeenCalled();
  });

  it('invoice tidak dikenal diabaikan', async () => {
    const s = setup();
    s.prisma.payment.findUnique.mockResolvedValue(null);
    await expect(s.service.handleNotification('rid', payload(), true)).resolves.toEqual({ ignored: 'unknown-invoice' });
  });

  it('nominal berbeda dari tagihan diabaikan', async () => {
    const s = withPayment();
    const fulfill = vi.spyOn(s.service, 'fulfill');
    await expect(s.service.handleNotification('rid', payload({ amount: 1000 }), true)).resolves.toEqual({ ignored: 'amount-mismatch' });
    expect(fulfill).not.toHaveBeenCalled();
  });

  it.each([150000, '150000'])('SUCCESS dengan nominal %j memenuhi order', async (amount) => {
    const s = withPayment();
    const fulfill = vi.spyOn(s.service, 'fulfill').mockResolvedValue(true);
    await expect(s.service.handleNotification('rid', payload({ amount }), true)).resolves.toEqual({ fulfilled: true });
    expect(fulfill).toHaveBeenCalledWith('o1', { method: 'VIRTUAL_ACCOUNT_BCA', raw: expect.any(Object), invoiceNo: 'INV-1' });
  });

  it('SUCCESS untuk order yang sudah dipenuhi melaporkan fulfilled: false', async () => {
    const s = withPayment();
    vi.spyOn(s.service, 'fulfill').mockResolvedValue(false);
    await expect(s.service.handleNotification('rid-2', payload(), true)).resolves.toEqual({ fulfilled: false });
  });

  it('EXPIRED menutup order yang masih PENDING', async () => {
    const s = withPayment();
    await expect(s.service.handleNotification('rid', payload({ status: 'EXPIRED' }), true)).resolves.toEqual({ status: 'EXPIRED' });
    expect(s.prisma.order.updateMany).toHaveBeenCalledWith({ where: { id: 'o1', status: 'PENDING' }, data: { status: 'EXPIRED' } });
  });

  it.each(['FAILED', 'PENDING', 'TIMEOUT', 'REDIRECT', 'REFUNDED', 'VOIDED'])('%s diabaikan tanpa mengubah order', async (status) => {
    const s = withPayment();
    const fulfill = vi.spyOn(s.service, 'fulfill');
    await expect(s.service.handleNotification('rid', payload({ status }), true)).resolves.toEqual({ ignored: `status-${status}` });
    expect(fulfill).not.toHaveBeenCalled();
    expect(s.prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it('status huruf kecil tetap dikenali', async () => {
    const s = withPayment();
    vi.spyOn(s.service, 'fulfill').mockResolvedValue(true);
    await expect(s.service.handleNotification('rid', payload({ status: 'success' }), true)).resolves.toEqual({ fulfilled: true });
  });

  it('notifikasi yang diproses ditandai processedAt', async () => {
    const s = withPayment();
    await s.service.handleNotification('rid', payload({ status: 'FAILED' }), true);
    expect(s.prisma.paymentWebhookEvent.update).toHaveBeenCalledWith({
      where: { provider_eventKey: { provider: 'DOKU', eventKey: 'rid' } }, data: { processedAt: expect.any(Date) },
    });
  });
});

describe('OrdersService.fulfill', () => {
  const order = (over: Record<string, unknown> = {}) => ({
    id: 'o1', orderNo: 'INV-1', userId: null, buyerEmail: 'budi@contoh.com', buyerName: 'Budi', buyerPhone: null, couponId: null,
    subtotal: 150000, discount: 30000, total: 120000, paidAt: new Date('2026-11-22T17:30:00Z'),
    items: [{ productId: 'p1', planCode: 'standar', tier: 1, unitPrice: 150000, qty: 1, product: { title: 'Kelas AI' }, plan: { name: 'Standar' } }],
    ...over,
  });

  it('mengklaim order PENDING, EXPIRED, atau FAILED (uang sudah diterima)', async () => {
    const s = setup();
    s.tx.order.findUniqueOrThrow.mockResolvedValue(order());
    await s.service.fulfill('o1', {});
    expect(s.tx.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', status: { in: ['PENDING', 'EXPIRED', 'FAILED'] } }, data: { status: 'PAID', paidAt: expect.any(Date) },
    });
  });

  it('idempoten: order yang sudah diklaim tidak diproses lagi', async () => {
    const s = setup();
    s.tx.order.updateMany.mockResolvedValue({ count: 0 });
    await expect(s.service.fulfill('o1', {})).resolves.toBe(false);
    expect(s.tx.enrollment.upsert).not.toHaveBeenCalled();
    expect(s.mail.send).not.toHaveBeenCalled();
  });

  it('pembeli baru: akun dibuat, akses diberikan, kupon dihitung, email berisi tautan atur password', async () => {
    const s = setup();
    s.tx.order.findUniqueOrThrow.mockResolvedValue(order({ couponId: 'c1' }));
    await expect(s.service.fulfill('o1', { method: 'QRIS' })).resolves.toBe(true);

    const up = s.tx.user.upsert.mock.calls[0][0];
    expect(up.where).toEqual({ email: 'budi@contoh.com' });
    expect(up.update).toEqual({});
    expect(up.create).toMatchObject({ email: 'budi@contoh.com', name: 'Budi' });
    expect(up.create.passwordHash).toMatch(/^\$argon2/);
    expect(s.tx.order.update).toHaveBeenCalledWith({ where: { id: 'o1' }, data: { userId: 'new-user' } });
    expect(s.tx.enrollment.upsert.mock.calls[0][0].create).toEqual({ userId: 'new-user', productId: 'p1', planCode: 'standar', tier: 1, orderId: 'o1' });
    expect(s.tx.coupon.update).not.toHaveBeenCalled(); // pemakaian dihitung dari order, tidak disimpan
    expect(s.tx.payment.updateMany.mock.calls[0][0]).toMatchObject({ where: { orderId: 'o1', status: { not: 'SUCCESS' } }, data: { status: 'SUCCESS', method: 'QRIS' } });
    expect(s.auth.createPasswordToken).toHaveBeenCalledWith('new-user', 72);
    const msg = s.mail.send.mock.calls[0][1];
    expect(msg.text).toContain('https://kelas.test/atur-password?token=set-pw-token');
    expect(msg.html).toContain('https://kelas.test/atur-password?token=set-pw-token');
    expect(msg.subject).toBe('Pembayaran diterima — akses kelas: Kelas AI');
    // bukti pembayaran ikut di email yang sama
    expect(msg.text).toMatch(/Rincian pembayaran INV-1\n- Kelas AI \(paket Standar\): Rp\s150\.000\nSubtotal: Rp\s150\.000\nDiskon: -Rp\s30\.000\nTotal dibayar: Rp\s120\.000\nMetode: QRIS\nWaktu: 23 November 2026 pukul 00\.30 WIB/);
  });

  it('dua pembayaran bersamaan dari email baru: hanya yang membuat akun mengirim tautan password', async () => {
    const s = setup();
    s.tx.order.findUniqueOrThrow.mockResolvedValue(order());
    // request lain sudah membuat akun lebih dulu → upsert mengembalikan akun itu (hash berbeda)
    s.tx.user.upsert.mockResolvedValue({ id: 'u-lain', email: 'budi@contoh.com', name: 'Budi', passwordHash: OTHER_HASH });
    await expect(s.service.fulfill('o1', {})).resolves.toBe(true);
    expect(s.tx.enrollment.upsert.mock.calls[0][0].create.userId).toBe('u-lain');
    expect(s.auth.createPasswordToken).not.toHaveBeenCalled();
    expect(s.mail.send.mock.calls[0][1].text).not.toContain('atur-password');
  });

  it('pembeli lama: tidak dibuatkan akun atau tautan password baru', async () => {
    const s = setup();
    s.tx.user.findUnique.mockResolvedValue({ id: 'u-lama', email: 'budi@contoh.com', name: 'Budi', emailVerifiedAt: new Date() });
    s.tx.order.findUniqueOrThrow.mockResolvedValue(order({ userId: 'u-lama' }));
    await s.service.fulfill('o1', {});
    expect(s.tx.user.upsert).not.toHaveBeenCalled();
    expect(s.tx.order.update).not.toHaveBeenCalled();
    expect(s.auth.createPasswordToken).not.toHaveBeenCalled();
    expect(s.mail.send.mock.calls[0][1].text).not.toContain('atur-password');
    expect(s.mail.send.mock.calls[0][1].text).toContain('https://kelas.test/masuk');
  });

  it('akun daftar-sendiri yang emailnya belum diverifikasi: password diganti, sesi dicabut, tautan atur password ke email', async () => {
    const s = setup();
    s.tx.user.findUnique.mockResolvedValue({ id: 'u-daftar', email: 'budi@contoh.com', name: 'Budi', emailVerifiedAt: null, passwordHash: testPassword() });
    s.tx.order.findUniqueOrThrow.mockResolvedValue(order({ userId: 'u-daftar' }));
    await s.service.fulfill('o1', {});
    const upd = s.tx.user.update.mock.calls.find((c: any[]) => c[0].data.passwordHash)!;
    expect(upd[0].where).toEqual({ id: 'u-daftar' });
    expect(upd[0].data.passwordHash).toMatch(/^\$argon2/);
    expect(s.tx.session.updateMany).toHaveBeenCalledWith({ where: { userId: 'u-daftar', revokedAt: null }, data: { revokedAt: expect.any(Date) } });
    expect(s.tx.enrollment.upsert.mock.calls[0][0].create.userId).toBe('u-daftar');
    expect(s.auth.createPasswordToken).toHaveBeenCalledWith('u-daftar', 72);
    expect(s.mail.send.mock.calls[0][1].text).toContain('atur-password?token=');
  });

  it('tier aktif yang lebih tinggi tidak diturunkan', async () => {
    const s = setup();
    s.tx.user.findUnique.mockResolvedValue({ id: 'u1', email: 'budi@contoh.com', name: 'Budi', emailVerifiedAt: new Date() });
    s.tx.enrollment.findUnique.mockResolvedValue({ status: 'ACTIVE', tier: 2 });
    s.tx.order.findUniqueOrThrow.mockResolvedValue(order());
    await s.service.fulfill('o1', {});
    expect(s.tx.enrollment.upsert.mock.calls[0][0].update).toEqual({});
  });

  it('akses yang dicabut/kedaluwarsa diaktifkan lagi dengan paket baru', async () => {
    const s = setup();
    s.tx.user.findUnique.mockResolvedValue({ id: 'u1', email: 'budi@contoh.com', name: 'Budi', emailVerifiedAt: new Date() });
    s.tx.enrollment.findUnique.mockResolvedValue({ status: 'REVOKED', tier: 2 });
    s.tx.order.findUniqueOrThrow.mockResolvedValue(order());
    await s.service.fulfill('o1', {});
    expect(s.tx.enrollment.upsert.mock.calls[0][0].update).toMatchObject({ planCode: 'standar', tier: 1, status: 'ACTIVE', expiresAt: null, orderId: 'o1' });
  });
});

describe('OrdersService.reconcile & refund', () => {
  function withOrder() {
    const s = setup();
    s.prisma.order.findUniqueOrThrow.mockResolvedValue({ id: 'o1', orderNo: 'INV-1', status: 'PENDING', payments: [{ invoiceNo: 'INV-1', amount: 150000, status: 'PENDING', payUrl: 'https://pay.test/x' }] });
    return s;
  }

  it('SUCCESS dengan nominal cocok → dipenuhi', async () => {
    const s = withOrder();
    s.doku.checkStatus.mockResolvedValue({ order: { amount: 150000 }, transaction: { status: 'SUCCESS' }, channel: { id: 'QRIS' } });
    const fulfill = vi.spyOn(s.service, 'fulfill').mockResolvedValue(true);
    await s.service.reconcile('o1');
    expect(s.doku.checkStatus).toHaveBeenCalledWith('INV-1');
    expect(fulfill).toHaveBeenCalledWith('o1', expect.objectContaining({ method: 'QRIS' }));
  });

  it('SUCCESS dengan nominal berbeda → tidak dipenuhi', async () => {
    const s = withOrder();
    s.doku.checkStatus.mockResolvedValue({ order: { amount: 1 }, transaction: { status: 'SUCCESS' } });
    const fulfill = vi.spyOn(s.service, 'fulfill');
    await s.service.reconcile('o1');
    expect(fulfill).not.toHaveBeenCalled();
  });

  it('FAILED tidak mengubah order; EXPIRED menutupnya', async () => {
    const s = withOrder();
    s.doku.checkStatus.mockResolvedValueOnce({ transaction: { status: 'FAILED' } });
    await expect(s.service.reconcile('o1')).resolves.toMatchObject({ dokuStatus: 'FAILED' });
    expect(s.prisma.order.updateMany).not.toHaveBeenCalled();

    s.doku.checkStatus.mockResolvedValueOnce({ transaction: { status: 'EXPIRED' } });
    await s.service.reconcile('o1');
    expect(s.prisma.order.updateMany).toHaveBeenCalledWith({ where: { id: 'o1', status: 'PENDING' }, data: { status: 'EXPIRED' } });
  });

  it('order lunas lewat percobaan kedua: dokuStatus dari percobaan yang lunas, hasil per percobaan, tidak ditutup', async () => {
    const s = setup();
    s.prisma.order.findUniqueOrThrow.mockResolvedValue({ id: 'o1', orderNo: 'INV-1', status: 'PAID', payments: [
      { invoiceNo: 'INV-1M1', amount: 150000, status: 'SUCCESS', method: 'VIRTUAL_ACCOUNT_BRI', payUrl: 'https://pay.test/2' },
      { invoiceNo: 'INV-1', amount: 150000, status: 'EXPIRED', method: 'VIRTUAL_ACCOUNT_BCA', payUrl: 'https://pay.test/1' },
    ] });
    s.doku.checkStatus.mockImplementation(async (inv: string) => ({ order: { amount: 150000 }, transaction: { status: inv.endsWith('M1') ? 'SUCCESS' : 'EXPIRED' } }));
    vi.spyOn(s.service, 'fulfill').mockResolvedValue(false);
    const r = await s.service.reconcile('o1');
    expect(r.dokuStatus).toBe('SUCCESS');
    expect(r.attempts).toEqual([
      { invoiceNo: 'INV-1M1', method: 'VIRTUAL_ACCOUNT_BRI', status: 'SUCCESS', dokuStatus: 'SUCCESS' },
      { invoiceNo: 'INV-1', method: 'VIRTUAL_ACCOUNT_BCA', status: 'EXPIRED', dokuStatus: 'EXPIRED' },
    ]);
    expect(s.prisma.order.updateMany).not.toHaveBeenCalled(); // tidak semua kedaluwarsa
  });

  it('invoice tidak dikenal DOKU → NOT_FOUND (bukan error 502)', async () => {
    const s = withOrder();
    s.doku.checkStatus.mockRejectedValue(new NotFoundException('Invoice tidak ditemukan di DOKU.'));
    await expect(s.service.reconcile('o1')).resolves.toMatchObject({ dokuStatus: 'NOT_FOUND', attempts: [{ dokuStatus: 'NOT_FOUND' }] });
    expect(s.prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it('order tanpa pembayaran → 404', async () => {
    const s = setup();
    s.prisma.order.findUniqueOrThrow.mockResolvedValue({ id: 'o1', payments: [] });
    await expect(s.service.reconcile('o1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('catatan refund: penuh secara bawaan, bisa sebagian, tidak boleh melebihi total', async () => {
    const s = setup();
    s.tx.order.findUniqueOrThrow.mockResolvedValue({ total: 150000 });
    await s.service.refund('o1', 'admin-1', { reason: '  tidak puas  ' });
    expect(s.tx.refund.create).toHaveBeenCalledWith({ data: { orderId: 'o1', amount: 150000, reason: 'tidak puas', actorId: 'admin-1' } });
    await s.service.refund('o1', 'admin-1', { reason: 'kompensasi', amount: 50000 });
    expect(s.tx.refund.create.mock.calls[1][0].data.amount).toBe(50000);
    await expect(s.service.refund('o1', 'admin-1', { reason: 'salah', amount: 999999 })).rejects.toThrow('melebihi total');
  });

  it('komisi afiliasi: dibekukan saat lunas, disesuaikan refund sebagian, refund penuh = 0', async () => {
    const s = setup();
    s.tx.order.findUniqueOrThrow.mockResolvedValue({
      id: 'o1', orderNo: 'INV-1', userId: null, buyerEmail: 'budi@contoh.com', buyerName: 'Budi', buyerPhone: null, couponId: 'c-aff', affiliateUserId: 'aff-1', affiliatePercent: 15,
      subtotal: 200000, discount: 0, total: 200000, paidAt: new Date('2026-11-22T17:30:00Z'),
      items: [{ productId: 'p1', planCode: 'standar', tier: 1, unitPrice: 200000, qty: 1, product: { title: 'Kelas AI' }, plan: { name: 'Standar' } }],
    });
    await s.service.fulfill('o1', { method: 'QRIS' });
    // persen dari order (dibekukan saat dibuat), kupon tidak dibaca ulang
    expect(s.tx.coupon.findUnique).not.toHaveBeenCalled();
    expect(s.tx.order.update).toHaveBeenCalledWith({ where: { id: 'o1' }, data: { affiliateCommission: 30000 } });

    const r = setup();
    r.tx.order.findUniqueOrThrow.mockResolvedValue({ total: 200000, affiliatePercent: 15 });
    await r.service.refund('o1', 'admin-1', { reason: 'sebagian', amount: 50000 });
    expect(r.tx.order.update).toHaveBeenCalledWith({ where: { id: 'o1' }, data: { affiliateCommission: 22500 } });
    const f = setup();
    f.tx.order.findUniqueOrThrow.mockResolvedValue({ total: 200000, affiliatePercent: 15 });
    await f.service.refund('o1', 'admin-1', { reason: 'penuh' });
    expect(f.tx.order.update).toHaveBeenCalledWith({ where: { id: 'o1' }, data: { affiliateCommission: 0 } });
  });

  it('pembeli = afiliasinya sendiri: komisi 0 (afiliasi tetap tercatat)', async () => {
    const s = setup();
    s.tx.order.findUniqueOrThrow.mockResolvedValue({
      id: 'o1', orderNo: 'INV-1', userId: null, buyerEmail: 'budi@contoh.com', buyerName: 'Budi', buyerPhone: null, couponId: 'c-aff', affiliateUserId: 'aff-1', affiliatePercent: 15,
      subtotal: 200000, discount: 0, total: 200000, paidAt: new Date(),
      items: [{ productId: 'p1', planCode: 'standar', tier: 1, unitPrice: 200000, qty: 1, product: { title: 'Kelas AI' }, plan: { name: 'Standar' } }],
    });
    s.tx.user.findUnique.mockResolvedValue({ id: 'aff-1', email: 'budi@contoh.com', name: 'Budi', emailVerifiedAt: new Date() });
    await s.service.fulfill('o1', {});
    expect(s.tx.order.update).toHaveBeenCalledWith({ where: { id: 'o1' }, data: { affiliateCommission: 0 } });
  });

  it('checkout: kupon afiliasi disimpan di order; dipakai pemiliknya ditolak', async () => {
    const aff = coupon({ affiliateUserId: 'aff-1', commissionPercent: 20 });
    const s = setup();
    s.prisma.coupon.findUnique.mockResolvedValue(aff);
    vi.spyOn(s.service, 'fulfill').mockResolvedValue(true);
    await s.service.checkout({ ...dto, couponCode: 'HEMAT' });
    expect(s.prisma.order.create.mock.calls[0][0].data).toMatchObject({ affiliateUserId: 'aff-1', affiliatePercent: 20 });

    const own = setup();
    own.prisma.coupon.findUnique.mockResolvedValue(aff);
    own.prisma.user.findUnique.mockResolvedValue({ id: 'aff-1' });
    await expect(own.service.checkout({ ...dto, couponCode: 'HEMAT' })).rejects.toThrow('Kupon ini tidak bisa dipakai oleh pemiliknya.');
    expect(own.prisma.order.create).not.toHaveBeenCalled();
  });

  it('refund hanya untuk order PAID', async () => {
    const s = setup();
    s.tx.order.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(s.service.refund('o1', 'admin-1', { reason: 'permintaan pembeli' })).rejects.toBeInstanceOf(ConflictException);
    expect(s.tx.order.updateMany).toHaveBeenCalledWith({ where: { id: 'o1', status: 'PAID' }, data: { status: 'REFUNDED' } });
    expect(s.tx.enrollment.update).not.toHaveBeenCalled();
  });

  it('tanpa order lunas lain untuk kelas itu: akses dicabut', async () => {
    const s = setup();
    s.tx.order.updateMany.mockResolvedValueOnce({ count: 1 });
    s.tx.enrollment.findMany.mockResolvedValue([{ id: 'e1', userId: 'u1', productId: 'p1' }]);
    await expect(s.service.refund('o1', 'admin-1', { reason: 'permintaan pembeli' })).resolves.toEqual({ ok: true });
    expect(s.tx.enrollment.findMany).toHaveBeenCalledWith({ where: { orderId: 'o1' }, select: { id: true, userId: true, productId: true } });
    expect(s.tx.enrollment.update).toHaveBeenCalledWith({ where: { id: 'e1' }, data: { status: 'REVOKED' } });
    expect(s.tx.auditLog.create.mock.calls[0][0].data).toMatchObject({ actorId: 'admin-1', action: 'order.refund' });
  });

  it('refund upgrade: akses kembali ke paket tertinggi dari order lunas lain', async () => {
    const s = setup();
    s.tx.order.updateMany.mockResolvedValueOnce({ count: 1 });
    s.tx.enrollment.findMany.mockResolvedValue([{ id: 'e1', userId: 'u1', productId: 'p1' }]);
    s.tx.orderItem.findFirst.mockResolvedValue({ orderId: 'o-dasar', planCode: 'dasar', tier: 1 });
    await s.service.refund('o-pro', 'admin-1', { reason: 'batal upgrade' });
    expect(s.tx.orderItem.findFirst.mock.calls[0][0]).toMatchObject({
      where: { productId: 'p1', orderId: { not: 'o-pro' }, order: { userId: 'u1', status: 'PAID' } },
      orderBy: [{ tier: 'desc' }, { order: { paidAt: 'desc' } }],
    });
    expect(s.tx.enrollment.update).toHaveBeenCalledWith({
      where: { id: 'e1' }, data: { status: 'ACTIVE', planCode: 'dasar', tier: 1, orderId: 'o-dasar' },
    });
  });

  it('akses yang diberikan admin (bukan dari order ini) tidak tersentuh', async () => {
    const s = setup();
    s.tx.order.updateMany.mockResolvedValueOnce({ count: 1 });
    s.tx.enrollment.findMany.mockResolvedValue([]);
    await s.service.refund('o1', 'admin-1', { reason: 'permintaan pembeli' });
    expect(s.tx.enrollment.update).not.toHaveBeenCalled();
  });
});

describe('OrdersService.publicQuote', () => {
  it('menghitung harga sama persis dengan checkout dan hanya membuka data publik', async () => {
    const s = setup();
    s.prisma.coupon.findUnique.mockResolvedValue(coupon({ id: 'rahasia', maxUses: 100 }));
    const q = await s.service.publicQuote({ productSlug: 'kelas', planCode: 'standar', couponCode: 'hemat' });
    expect(q).toEqual({
      product: { slug: 'kelas', title: 'Kelas AI' },
      plan: { code: 'standar', name: 'Standar', tier: 1 },
      coupon: { code: 'HEMAT', type: 'PERCENT', value: 20 },
      bundle: null, upgrade: null, upgradeCoupon: null, price: 150000,
      subtotal: 150000, discount: 30000, total: 120000, currency: 'IDR',
    });

    await s.service.checkout({ ...dto, couponCode: 'hemat' });
    expect(s.prisma.order.create.mock.calls[0][0].data).toMatchObject({ subtotal: q.subtotal, discount: q.discount, total: q.total });
  });

  it('upgrade: pembeli yang login hanya membayar selisih dengan paket yang dimilikinya', async () => {
    const s = setup();
    const pro = { ...plan, id: 'plan-pro', code: 'pro', name: 'Pro', tier: 2, price: 400000 };
    s.prisma.product.findUnique.mockResolvedValue({ ...product, plans: [plan, pro] });
    // 1) paket yang dimiliki (kredit), 2) cek sudah punya tier setara → belum
    s.prisma.enrollment.findFirst.mockResolvedValueOnce({ planCode: 'standar', userId: 'u1' }).mockResolvedValueOnce(null);
    const q = await s.service.publicQuote({ productSlug: 'kelas', planCode: 'pro' }, 'Budi@Contoh.com');
    expect(q).toMatchObject({ price: 400000, upgrade: { fromPlan: { code: 'standar' }, credit: 150000 }, subtotal: 250000, total: 250000 });
    expect(s.prisma.enrollment.findFirst.mock.calls[0][0].where).toMatchObject({ user: { email: 'budi@contoh.com' }, tier: { lt: 2 }, status: 'ACTIVE' });
  });

  it('upgrade: tanpa login (tanpa email) harga penuh', async () => {
    const s = setup();
    s.prisma.enrollment.findFirst.mockResolvedValue({ planCode: 'standar' });
    await expect(s.service.publicQuote({ productSlug: 'kelas', planCode: 'standar' })).resolves.toMatchObject({ upgrade: null, subtotal: 150000 });
    expect(s.prisma.enrollment.findFirst).not.toHaveBeenCalled();
  });

  it('upgrade: potongan dibatasi nominal yang dibayar (kelas dari bundel = bagian harganya)', async () => {
    const s = setup();
    const pro = { ...plan, id: 'plan-pro', code: 'pro', name: 'Pro', tier: 2, price: 400000 };
    s.prisma.product.findUnique.mockResolvedValue({ ...product, plans: [plan, pro] });
    s.prisma.enrollment.findFirst.mockResolvedValueOnce({ planCode: 'standar', userId: 'u1' }).mockResolvedValueOnce(null);
    // Dapat paket standar lewat bundel: bagian harga 90 rb, lalu kupon 10% di order bundel
    s.prisma.orderItem.findMany.mockResolvedValue([{ unitPrice: 90000, qty: 1, order: { subtotal: 200000, total: 180000 } }]);
    const q = await s.service.publicQuote({ productSlug: 'kelas', planCode: 'pro' }, 'budi@contoh.com');
    expect(q).toMatchObject({ upgrade: { credit: 81000 }, subtotal: 319000 });
    expect(s.prisma.orderItem.findMany.mock.calls[0][0].where).toEqual({ productId: product.id, order: { userId: 'u1', status: 'PAID' } });
  });

  it('upgrade: akses pemberian admin (tanpa pembayaran) tidak mendapat potongan', async () => {
    const s = setup();
    const pro = { ...plan, id: 'plan-pro', code: 'pro', name: 'Pro', tier: 2, price: 400000 };
    s.prisma.product.findUnique.mockResolvedValue({ ...product, plans: [plan, pro] });
    s.prisma.enrollment.findFirst.mockResolvedValueOnce({ planCode: 'standar', userId: 'u1' }).mockResolvedValueOnce(null);
    s.prisma.orderItem.findMany.mockResolvedValue([]);
    await expect(s.service.publicQuote({ productSlug: 'kelas', planCode: 'pro' }, 'budi@contoh.com')).resolves.toMatchObject({ upgrade: null, total: 400000 });
  });

  it('kupon UPGRADE: ditolak tanpa upgrade, dan ditolak di bundel', async () => {
    const s = setup();
    s.prisma.coupon.findUnique.mockResolvedValue(coupon({ code: 'NAIK', appliesTo: 'UPGRADE', type: 'FIXED', value: 100000 }));
    await expect(s.service.publicQuote({ productSlug: 'kelas', planCode: 'standar', couponCode: 'naik' })).rejects.toThrow('hanya untuk upgrade');
    s.prisma.bundle.findUnique.mockResolvedValue({ id: 'b1', slug: 'bnd', title: 'Paket Pelajar', price: 300000, isActive: true, items: [{ plan: { ...plan, isActive: true, product: { id: product.id, slug: 'kelas', title: 'Kelas AI', isPublished: true } } }] });
    await expect(s.service.publicQuote({ bundleSlug: 'bnd', couponCode: 'naik' })).rejects.toThrow('hanya untuk upgrade');
  });

  it('kupon UPGRADE dengan syarat bundel: hanya untuk yang mendapat kelasnya dari bundel itu', async () => {
    const s = setup();
    const pro = { ...plan, id: 'plan-pro', code: 'pro', name: 'Pro', tier: 2, price: 400000 };
    s.prisma.product.findUnique.mockResolvedValue({ ...product, plans: [plan, pro] });
    s.prisma.coupon.findUnique.mockResolvedValue(coupon({ code: 'NAIK', appliesTo: 'UPGRADE', requiresBundleId: 'b1', type: 'FIXED', value: 100000 }));
    (s.prisma as any).orderItem.count = vi.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    s.prisma.bundle.findUnique.mockResolvedValue({ title: 'Paket Pelajar' });
    // Gagal di kupon (sebelum cek 409): hanya satu pencarian enrollment
    s.prisma.enrollment.findFirst.mockResolvedValueOnce({ planCode: 'standar', userId: 'u1' });
    await expect(s.service.publicQuote({ productSlug: 'kelas', planCode: 'pro', couponCode: 'naik' }, 'budi@contoh.com')).rejects.toThrow('khusus pembeli Paket Pelajar');
    s.prisma.enrollment.findFirst.mockResolvedValueOnce({ planCode: 'standar', userId: 'u1' }).mockResolvedValueOnce(null);
    const q = await s.service.publicQuote({ productSlug: 'kelas', planCode: 'pro', couponCode: 'naik' }, 'budi@contoh.com');
    expect(q).toMatchObject({ upgrade: { credit: 150000 }, subtotal: 250000, discount: 100000, total: 150000, upgradeCoupon: null });
  });

  it('saran kupon upgrade: potongan terbesar yang berlaku untuk member ini', async () => {
    const s = setup();
    const pro = { ...plan, id: 'plan-pro', code: 'pro', name: 'Pro', tier: 2, price: 400000 };
    s.prisma.product.findUnique.mockResolvedValue({ ...product, plans: [plan, pro] });
    s.prisma.enrollment.findFirst.mockResolvedValueOnce({ planCode: 'standar', userId: 'u1' }).mockResolvedValueOnce(null);
    s.prisma.coupon.findMany.mockResolvedValue([
      coupon({ code: 'KECIL', appliesTo: 'UPGRADE', type: 'FIXED', value: 50000 }),
      coupon({ code: 'BESAR', appliesTo: 'UPGRADE', type: 'PERCENT', value: 40 }),
      coupon({ code: 'BUNDEL', appliesTo: 'UPGRADE', type: 'FIXED', value: 200000, requiresBundleId: 'b9' }),
    ]);
    (s.prisma as any).orderItem.count = vi.fn().mockResolvedValue(0); // bukan pembeli bundel b9
    const q = await s.service.publicQuote({ productSlug: 'kelas', planCode: 'pro' }, 'budi@contoh.com');
    expect(q.upgradeCoupon).toEqual({ code: 'BESAR', discount: 100000 });
    // tanpa login tidak ada saran
    await expect(s.service.publicQuote({ productSlug: 'kelas', planCode: 'pro' })).resolves.toMatchObject({ upgradeCoupon: null });
  });

  it('quote untuk paket setara/lebih rendah milik pembeli yang login → 409', async () => {
    const s = setup();
    s.prisma.enrollment.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'e1' });
    await expect(s.service.publicQuote({ productSlug: 'kelas', planCode: 'standar' }, 'budi@contoh.com')).rejects.toBeInstanceOf(ConflictException);
  });

  it('upgrade di checkout: order, item, dan baris DOKU memakai harga selisih', async () => {
    const s = setup();
    const pro = { ...plan, id: 'plan-pro', code: 'pro', name: 'Pro', tier: 2, price: 400000 };
    s.prisma.product.findUnique.mockResolvedValue({ ...product, plans: [plan, pro] });
    // 1) cari paket yang dimiliki (kredit), 2) cek sudah punya tier setara → belum
    s.prisma.enrollment.findFirst.mockResolvedValueOnce({ planCode: 'standar', userId: 'u1' }).mockResolvedValueOnce(null);
    await s.service.checkout({ ...dto, planCode: 'pro' });
    const data = s.prisma.order.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ subtotal: 250000, discount: 0, total: 250000 });
    expect(data.items.create[0]).toMatchObject({ planCode: 'pro', tier: 2, unitPrice: 250000 });
  });

  it('bundel: harga tetap, satu item per kelas, harga dibagi sebanding & jumlahnya tepat', async () => {
    const s = setup();
    const p = (id: string, productId: string, title: string, price: number) => ({ id, productId, code: 'pro', name: 'Pro', tier: 2, price, isActive: true, product: { id: productId, slug: id, title, isPublished: true } });
    s.prisma.bundle.findUnique.mockResolvedValue({ id: 'b1', slug: 'hemat', title: 'Paket Hemat', price: 349000, isActive: true, items: [{ plan: p('a', 'pa', 'A', 299000) }, { plan: p('b', 'pb', 'B', 199000) }] });
    s.prisma.enrollment.findMany.mockResolvedValue([]);
    await s.service.checkout({ ...dto, productSlug: undefined as any, planCode: undefined as any, bundleSlug: 'hemat' });
    const data = s.prisma.order.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ subtotal: 349000, total: 349000, bundleId: 'b1' });
    const items = data.items.create;
    expect(items).toHaveLength(2);
    expect(items.reduce((t: number, i: any) => t + i.unitPrice, 0)).toBe(349000);
    expect(items[0]).toMatchObject({ productId: 'pa', tier: 2, unitPrice: Math.floor((349000 * 299000) / 498000) });
  });

  it('bundel: 409 bila semua kelas di dalamnya sudah dimiliki', async () => {
    const s = setup();
    const plan = { id: 'a', productId: 'pa', code: 'pro', name: 'Pro', tier: 2, price: 1, isActive: true, product: { id: 'pa', slug: 'a', title: 'A', isPublished: true } };
    s.prisma.bundle.findUnique.mockResolvedValue({ id: 'b1', slug: 'x', title: 'X', price: 1, isActive: true, items: [{ plan }] });
    s.prisma.enrollment.findMany.mockResolvedValue([{ productId: 'pa', tier: 2 }]);
    await expect(s.service.checkout({ ...dto, bundleSlug: 'x' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('bundel nonaktif tidak bisa dibeli', async () => {
    const s = setup();
    s.prisma.bundle.findUnique.mockResolvedValue({ id: 'b1', isActive: false, items: [] });
    await expect(s.service.publicQuote({ bundleSlug: 'x' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('tanpa kupon: diskon 0', async () => {
    const s = setup();
    await expect(s.service.publicQuote({ productSlug: 'kelas', planCode: 'standar' })).resolves.toMatchObject({ coupon: null, discount: 0, total: 150000 });
  });

  it('tidak membuat order', async () => {
    const s = setup();
    await s.service.publicQuote({ productSlug: 'kelas', planCode: 'standar' });
    expect(s.prisma.order.create).not.toHaveBeenCalled();
  });

  it('kupon tidak berlaku dan paket tidak ada ditolak dengan pesan yang sama seperti checkout', async () => {
    const s = setup();
    s.prisma.coupon.findUnique.mockResolvedValue(coupon({ isActive: false }));
    await expect(s.service.publicQuote({ productSlug: 'kelas', planCode: 'standar', couponCode: 'X' })).rejects.toThrow('Kupon tidak berlaku');
    await expect(s.service.publicQuote({ productSlug: 'kelas', planCode: 'vip' })).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('OrdersService.expireStaleOrders', () => {
  it('menutup order PENDING yang lewat batas + jeda 15 menit, dan pembayarannya', async () => {
    const s = setup();
    s.prisma.order.findMany.mockResolvedValue([{ id: 'o1' }, { id: 'o2' }]);
    s.prisma.order.updateMany.mockResolvedValue({ count: 2 });
    await expect(s.service.expireStaleOrders()).resolves.toBe(2);

    const q = s.prisma.order.findMany.mock.calls[0][0];
    expect(q.where.status).toBe('PENDING');
    expect(Math.abs(q.where.expiresAt.lt.getTime() - (Date.now() - 15 * 60_000))).toBeLessThan(1000);
    expect(q.take).toBe(500);
    expect(s.prisma.order.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['o1', 'o2'] }, status: 'PENDING' }, data: { status: 'EXPIRED' } });
    expect(s.prisma.payment.updateMany).toHaveBeenCalledWith({ where: { orderId: { in: ['o1', 'o2'] }, status: 'PENDING' }, data: { status: 'EXPIRED' } });
  });

  it('tidak ada order basi: tidak ada update', async () => {
    const s = setup();
    s.prisma.order.findMany.mockResolvedValue([]);
    await expect(s.service.expireStaleOrders()).resolves.toBe(0);
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('Produk lain (DOWNLOAD / SERVICE / LINK)', () => {
  const other = (over: Record<string, unknown> = {}) => ({ id: 'op1', slug: 'paket-sfx', kind: 'DOWNLOAD', title: 'Paket SFX', price: 80000, isActive: true, ...over });
  const buy = { otherProductSlug: 'paket-sfx', buyerEmail: 'budi@contoh.com', buyerName: 'Budi' } as any;

  it('beli langsung: item order hanya otherProductId, harga dari server', async () => {
    const s = setup();
    s.prisma.otherProduct.findUnique.mockResolvedValue(other());
    await s.service.checkout(buy);
    const data = s.prisma.order.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ subtotal: 80000, total: 80000 });
    expect(data.items.create).toEqual([{ otherProductId: 'op1', unitPrice: 80000 }]);
    expect(s.doku.createCheckout.mock.calls[0][0].lineItems).toEqual([{ name: 'Paket SFX', price: 80000, quantity: 1 }]);
  });

  it('LINK -> 400, tidak aktif / tidak ada -> 404', async () => {
    const s = setup();
    s.prisma.otherProduct.findUnique.mockResolvedValue(other({ kind: 'LINK' }));
    await expect(s.service.checkout(buy)).rejects.toBeInstanceOf(BadRequestException);
    s.prisma.otherProduct.findUnique.mockResolvedValue(other({ isActive: false }));
    await expect(s.service.checkout(buy)).rejects.toBeInstanceOf(NotFoundException);
    s.prisma.otherProduct.findUnique.mockResolvedValue(null);
    await expect(s.service.publicQuote(buy)).rejects.toBeInstanceOf(NotFoundException);
    expect(s.prisma.order.create).not.toHaveBeenCalled();
  });

  it('DOWNLOAD yang sudah dimiliki -> 409; SERVICE boleh dibeli lagi', async () => {
    const s = setup();
    s.prisma.productPurchase.findMany.mockResolvedValue([{ otherProductId: 'op1' }]);
    s.prisma.otherProduct.findUnique.mockResolvedValue(other());
    await expect(s.service.checkout(buy)).rejects.toBeInstanceOf(ConflictException);
    await expect(s.service.publicQuote(buy, 'budi@contoh.com')).rejects.toBeInstanceOf(ConflictException);
    s.prisma.otherProduct.findUnique.mockResolvedValue(other({ kind: 'SERVICE', slug: 'jasa-edit' }));
    await expect(s.service.checkout({ ...buy, otherProductSlug: 'jasa-edit' })).rejects.toBeInstanceOf(BadRequestException); // brief wajib
    await expect(s.service.checkout({ ...buy, otherProductSlug: 'jasa-edit', brief: '  Edit vlog 10 menit  ' })).resolves.toMatchObject({ status: 'PENDING' });
    expect(s.prisma.order.create.mock.calls[0][0].data.items.create).toEqual([{ otherProductId: 'op1', unitPrice: 80000, brief: 'Edit vlog 10 menit', fulfillment: 'NEW' }]);
  });

  it('quote publik produk lain', async () => {
    const s = setup();
    s.prisma.otherProduct.findUnique.mockResolvedValue(other());
    await expect(s.service.publicQuote(buy)).resolves.toMatchObject({
      otherProduct: { slug: 'paket-sfx', kind: 'DOWNLOAD' }, product: null, bundle: null, price: 80000, total: 80000,
    });
  });

  it('bundel campuran: harga dibagi ke kelas dan produk lain, item order sesuai jenisnya', async () => {
    const s = setup();
    s.prisma.bundle.findUnique.mockResolvedValue({
      id: 'b1', slug: 'paket', title: 'Paket', price: 200000, isActive: true,
      items: [
        { plan: { ...plan, productId: 'p1', product: { id: 'p1', slug: 'kelas', title: 'Kelas AI', isPublished: true } }, otherProduct: null },
        { plan: null, otherProduct: other() },
      ],
    });
    await s.service.checkout({ bundleSlug: 'paket', buyerEmail: 'budi@contoh.com', buyerName: 'Budi' } as any);
    const items = s.prisma.order.create.mock.calls[0][0].data.items.create;
    expect(items).toEqual([
      { productId: 'p1', planId: 'plan-1', planCode: 'standar', tier: 1, unitPrice: 130434 },
      { otherProductId: 'op1', unitPrice: 69566 },
    ]);
    expect(items.reduce((t: number, i: any) => t + i.unitPrice, 0)).toBe(200000);
  });

  it('bundel berisi LINK / produk nonaktif tidak bisa dibeli (404)', async () => {
    const s = setup();
    s.prisma.bundle.findUnique.mockResolvedValue({
      id: 'b1', slug: 'paket', title: 'Paket', price: 1, isActive: true,
      items: [{ plan: null, otherProduct: other({ kind: 'LINK' }) }, { plan: null, otherProduct: other({ id: 'op2' }) }],
    });
    await expect(s.service.checkout({ bundleSlug: 'paket', buyerEmail: 'a@b.co', buyerName: 'A' } as any)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('splitPrice: jumlah selalu tepat', () => {
    const r = splitPrice([{ price: 100 }, { price: 50 }, { price: 33 }], 100);
    expect(r.reduce((t, x) => t + x.unitPrice, 0)).toBe(100);
  });

  it('fulfill: membuat ProductPurchase, email memuat jasa', async () => {
    const s = setup();
    s.tx.order.findUniqueOrThrow.mockResolvedValue({
      id: 'o1', orderNo: 'INV-1', userId: null, buyerEmail: 'budi@contoh.com', buyerName: 'Budi', buyerPhone: null, couponId: null,
      subtotal: 280000, discount: 0, total: 280000, paidAt: new Date('2026-11-22T17:30:00Z'),
      items: [
        { productId: null, planCode: null, tier: null, otherProductId: 'op1', unitPrice: 80000, qty: 1, product: null, plan: null, otherProduct: { title: 'Paket SFX', kind: 'DOWNLOAD' } },
        { productId: null, planCode: null, tier: null, otherProductId: 'op2', unitPrice: 200000, qty: 1, product: null, plan: null, otherProduct: { title: 'Jasa Edit', kind: 'SERVICE' } },
      ],
    });
    await s.service.fulfill('o1', { method: 'QRIS' });
    expect(s.tx.enrollment.upsert).not.toHaveBeenCalled();
    // Hanya unduhan yang jadi kepemilikan; jasa dilacak lewat item order
    expect(s.tx.productPurchase.upsert.mock.calls.map((c: any) => c[0].create)).toEqual([{ userId: 'new-user', otherProductId: 'op1', orderId: 'o1' }]);
    expect(s.tx.productPurchase.upsert.mock.calls[0][0].update).toEqual({ status: 'ACTIVE', orderId: 'o1' });
    expect(s.mail.send.mock.calls[0][1].text).toContain('Tim kami akan menghubungimu');
  });

  it('refund: kepemilikan dicabut, atau kembali ke order lunas lain berisi produk sama', async () => {
    const s = setup();
    s.tx.order.updateMany.mockResolvedValueOnce({ count: 1 });
    s.tx.productPurchase.findMany.mockResolvedValue([{ id: 'pu1', userId: 'u1', otherProductId: 'op1' }, { id: 'pu2', userId: 'u1', otherProductId: 'op2' }]);
    s.tx.orderItem.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ orderId: 'o-lain' });
    await s.service.refund('o1', 'admin-1', { reason: 'batal' });
    expect(s.tx.productPurchase.update).toHaveBeenCalledWith({ where: { id: 'pu1' }, data: { status: 'REVOKED' } });
    expect(s.tx.productPurchase.update).toHaveBeenCalledWith({ where: { id: 'pu2' }, data: { status: 'ACTIVE', orderId: 'o-lain' } });
  });
});
