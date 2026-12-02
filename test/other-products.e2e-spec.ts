import { StorageService } from '../src/storage/storage.service.js';
import { TAG, cleanup, createCourse, createTestApp, createUser, dokuNotify, email, login, PASSWORD, slug, trackUser, type TestApp } from './support/app.js';

let t: TestApp;
let admin: { Authorization: string };
let course: Awaited<ReturnType<typeof createCourse>>;

beforeAll(async () => {
  t = await createTestApp();
  // Penyimpanan R2 tidak aktif di tes: tanda tangan URL dipalsukan
  t.app.get(StorageService).readUrl = async (key: string) => ({ url: `https://r2.test/${key}?sig=1`, expiresAt: new Date(Date.now() + 600_000) });
  course = await createCourse(t, 'produk-lain');
  await createUser(t, 'admin-op', 'SUPERADMIN');
  admin = { Authorization: `Bearer ${(await login(t, email('admin-op'))).token}` };
});
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

const member = async (name: string) => {
  const u = await createUser(t, name);
  await t.prisma.user.update({ where: { id: u.id }, data: { emailVerifiedAt: new Date() } }); // akun terverifikasi: pembelian tidak mengganti password
  return u;
};
const notify = (orderNo: string, amount: number) =>
  dokuNotify(t, { order: { invoice_number: orderNo, amount }, transaction: { status: 'SUCCESS' }, channel: { id: 'QRIS' } });
const bearer = async (name: string) => ({ Authorization: `Bearer ${(await login(t, email(name))).token}` });
const asset = (name: string) =>
  t.prisma.mediaAsset.create({ data: { kind: 'FILE', provider: 'R2', ref: `${slug(name)}/${name}.zip`, filename: `${name}.zip`, mimeType: 'application/zip', sizeBytes: 2048n } });
const buy = async (body: object, expectCode = 201) => (await t.http().post('/api/checkout').send(body).expect(expectCode)).body;
const base = '/api/admin/other-products';
let sfx: { id: string };
let jasa: { id: string };
let tautan: { id: string };
let fileA: { id: string };

describe('Admin: CRUD produk lain', () => {
  it('validasi: slug wajib untuk DOWNLOAD/SERVICE, format slug, kind tak dikenal, harga >= 0', async () => {
    const ok = { title: 'Paket SFX', description: 'Ratusan SFX', price: 99_000 };
    await t.http().post(base).set(admin).send({ ...ok, kind: 'DOWNLOAD' }).expect(400);
    await t.http().post(base).set(admin).send({ ...ok, kind: 'SERVICE', slug: null }).expect(400);
    await t.http().post(base).set(admin).send({ ...ok, kind: 'DOWNLOAD', slug: 'Slug Salah' }).expect(400);
    await t.http().post(base).set(admin).send({ ...ok, kind: 'LAIN', slug: slug('x') }).expect(400);
    await t.http().post(base).set(admin).send({ ...ok, kind: 'DOWNLOAD', slug: slug('x'), price: -1 }).expect(400);
  });

  it('membuat DOWNLOAD, SERVICE, LINK; slug unik (409); daftar & detail', async () => {
    sfx = (await t.http().post(base).set(admin).send({
      kind: 'DOWNLOAD', slug: slug('sfx'), title: 'Paket SFX', description: 'Ratusan SFX', longDescription: '# Isi paket', coverUrl: 'https://img.test/sfx.png', price: 99_000, isActive: true,
    }).expect(201)).body;
    jasa = (await t.http().post(base).set(admin).send({
      kind: 'SERVICE', slug: slug('jasa'), title: 'Jasa Edit', description: 'Edit video', price: 250_000, startsFrom: true, isActive: true,
    }).expect(201)).body;
    tautan = (await t.http().post(base).set(admin).send({ title: 'Kelas UI Motion', description: 'Segera hadir', price: 0, slug: slug('ui') }).expect(201)).body;
    expect(tautan).toMatchObject({ kind: 'LINK', isActive: false });
    await t.http().post(base).set(admin).send({ kind: 'DOWNLOAD', slug: slug('sfx'), title: 'Dobel', description: 'x', price: 1 }).expect(409);

    const list = (await t.http().get(base).set(admin).expect(200)).body as { id: string; _count: { purchases: number } }[];
    expect(list.map((x) => x.id)).toEqual(expect.arrayContaining([sfx.id, jasa.id, tautan.id]));
    const one = (await t.http().get(`${base}/${sfx.id}`).set(admin).expect(200)).body;
    expect(one).toMatchObject({ kind: 'DOWNLOAD', slug: slug('sfx'), longDescription: '# Isi paket', files: [], _count: { purchases: 0, orderItems: 0 } });
    await t.http().get(`${base}/00000000-0000-4000-8000-000000000000`).set(admin).expect(404);
    await t.http().get(base).expect(401);
  });

  it('ubah: harga coret, slug bentrok 409, kind LINK→DOWNLOAD butuh slug', async () => {
    await t.http().patch(`${base}/${sfx.id}`).set(admin).send({ compareAtPrice: 50_000 }).expect(400);
    await t.http().patch(`${base}/${sfx.id}`).set(admin).send({ compareAtPrice: 149_000, title: 'Paket SFX Ngedit' }).expect(200);
    await t.http().patch(`${base}/${jasa.id}`).set(admin).send({ slug: slug('sfx') }).expect(409);
    await t.http().patch(`${base}/${tautan.id}`).set(admin).send({ slug: null, kind: 'DOWNLOAD' }).expect(400);
  });

  it('file: lampirkan aset, daftar, ganti judul, urutan, lepas; hanya untuk DOWNLOAD', async () => {
    const a1 = await asset('satu');
    const a2 = await asset('dua');
    await t.http().post(`${base}/${jasa.id}/files`).set(admin).send({ assetId: a1.id, title: 'x' }).expect(400);
    await t.http().post(`${base}/${sfx.id}/files`).set(admin).send({ assetId: '00000000-0000-4000-8000-000000000000', title: 'x' }).expect(404);
    fileA = (await t.http().post(`${base}/${sfx.id}/files`).set(admin).send({ assetId: a1.id, title: 'Bagian 1' }).expect(201)).body;
    const fileB = (await t.http().post(`${base}/${sfx.id}/files`).set(admin).send({ assetId: a2.id, title: 'Bagian 2' }).expect(201)).body;
    expect(fileA).toMatchObject({ title: 'Bagian 1', sizeBytes: 2048, position: 1 });
    await t.http().post(`${base}/${sfx.id}/files`).set(admin).send({ assetId: a2.id, title: 'dobel' }).expect(409);

    expect((await t.http().get(`${base}/${sfx.id}/files`).set(admin).expect(200)).body.map((f: { title: string }) => f.title)).toEqual(['Bagian 1', 'Bagian 2']);
    await t.http().patch(`${base}/${sfx.id}/files/${fileB.id}`).set(admin).send({ title: 'Bagian dua' }).expect(200);
    await t.http().put(`${base}/${sfx.id}/files/order`).set(admin).send({ ids: [fileA.id] }).expect(400);
    await t.http().put(`${base}/${sfx.id}/files/order`).set(admin).send({ ids: [fileB.id, fileA.id] }).expect(200);
    expect((await t.http().get(`${base}/${sfx.id}`).set(admin).expect(200)).body.files.map((f: { title: string }) => f.title)).toEqual(['Bagian dua', 'Bagian 1']);
    await t.http().delete(`${base}/${sfx.id}/files/${fileB.id}`).set(admin).expect(204);
    await t.http().delete(`${base}/${sfx.id}/files/${fileB.id}`).set(admin).expect(404);
    // Aset yang masih terlampir tidak bisa dihapus dari media
    await t.http().delete(`/api/admin/media/${a1.id}`).set(admin).expect(409);
  });

  it('hapus: produk bersih terhapus (204)', async () => {
    const tmp = (await t.http().post(base).set(admin).send({ title: 'Sementara', description: 'x', price: 1 }).expect(201)).body;
    await t.http().delete(`${base}/${tmp.id}`).set(admin).expect(204);
    await t.http().delete(`${base}/${tmp.id}`).set(admin).expect(404);
  });
});

describe('Katalog publik produk lain', () => {
  it('daftar: hanya aktif, dengan kind/slug/coverUrl; detail tanpa URL file; nonaktif 404', async () => {
    const list = (await t.http().get('/api/other-products').expect(200)).body as { slug: string; kind: string; coverUrl: string | null }[];
    expect(list.find((x) => x.slug === slug('sfx'))).toMatchObject({ kind: 'DOWNLOAD', coverUrl: 'https://img.test/sfx.png' });
    expect(list.find((x) => x.slug === slug('jasa'))).toMatchObject({ kind: 'SERVICE' });
    expect(list.find((x) => x.slug === slug('ui'))).toBeUndefined(); // belum aktif

    const d = (await t.http().get(`/api/other-products/${slug('sfx')}`).expect(200)).body;
    expect(d).toMatchObject({ kind: 'DOWNLOAD', title: 'Paket SFX Ngedit', longDescription: '# Isi paket', price: 99_000, compareAtPrice: 149_000, files: [{ id: fileA.id, title: 'Bagian 1', sizeBytes: 2048 }] });
    expect(JSON.stringify(d)).not.toMatch(/r2\.test|\.zip|assetId/);
    await t.http().get(`/api/other-products/${slug('ui')}`).expect(404);
    await t.http().get('/api/other-products/tidak-ada').expect(404);
  });
});

describe('Beli produk DOWNLOAD', () => {
  it('LINK tidak bisa dibeli (400) di quote & checkout; produk nonaktif/tidak ada 404', async () => {
    await t.prisma.otherProduct.update({ where: { id: tautan.id }, data: { isActive: true } });
    await t.http().post('/api/checkout/quote').send({ otherProductSlug: slug('ui') }).expect(400);
    await buy({ otherProductSlug: slug('ui'), buyerEmail: email('pembeli-link'), buyerName: 'L' }, 400);
    await buy({ otherProductSlug: 'tidak-ada', buyerEmail: email('pembeli-link'), buyerName: 'L' }, 404);
    expect(await t.prisma.order.count({ where: { buyerEmail: email('pembeli-link') } })).toBe(0);
  });

  it('beli → bayar → kepemilikan, "Produk saya", link unduh berumur pendek, email', async () => {
    await member('pembeli-sfx');
    const auth = await bearer('pembeli-sfx');
    const quote = (await t.http().post('/api/checkout/quote').send({ otherProductSlug: slug('sfx') }).expect(200)).body;
    expect(quote).toMatchObject({ otherProduct: { slug: slug('sfx'), kind: 'DOWNLOAD' }, price: 99_000, total: 99_000, product: null, bundle: null });

    // Belum bayar: belum punya akses
    const order = await buy({ otherProductSlug: slug('sfx'), buyerEmail: email('pembeli-sfx'), buyerName: 'Pembeli' });
    expect(order.total).toBe(99_000);
    expect((await t.http().get('/api/auth/me/products').set(auth).expect(200)).body).toEqual([]);
    await notify(order.orderNo, 99_000).expect(200, { fulfilled: true });

    const mine = (await t.http().get('/api/auth/me/products').set(auth).expect(200)).body;
    expect(mine).toEqual([{
      product: { slug: slug('sfx'), title: 'Paket SFX Ngedit', kind: 'DOWNLOAD', coverUrl: 'https://img.test/sfx.png' },
      purchasedAt: expect.any(String), orderNo: order.orderNo,
      files: [{ id: fileA.id, title: 'Bagian 1', sizeBytes: 2048 }], service: null,
    }]);
    const link = (await t.http().get(`/api/auth/me/products/${slug('sfx')}/files/${fileA.id}/download`).set(auth).expect(200)).body;
    expect(link.url).toContain('r2.test');
    expect(new Date(link.expiresAt).getTime()).toBeGreaterThan(Date.now());

    // Bukan pemilik / tanpa login / file milik produk lain
    await member('bukan-pemilik');
    await t.http().get(`/api/auth/me/products/${slug('sfx')}/files/${fileA.id}/download`).set(await bearer('bukan-pemilik')).expect(404);
    await t.http().get(`/api/auth/me/products/${slug('sfx')}/files/${fileA.id}/download`).expect(401);
    await t.http().get(`/api/auth/me/products/${slug('jasa')}/files/${fileA.id}/download`).set(auth).expect(404);

    // Sudah punya → 409 di quote (login) & checkout
    await t.http().post('/api/checkout/quote').set(auth).send({ otherProductSlug: slug('sfx') }).expect(409);
    await buy({ otherProductSlug: slug('sfx'), buyerEmail: email('pembeli-sfx'), buyerName: 'Pembeli' }, 409);

    const mail = t.mails.find((m) => m.to === email('pembeli-sfx'))!;
    expect(mail.msg.subject).toContain('Paket SFX Ngedit');
    expect(mail.msg.text).toContain('Produk saya');
    expect(mail.msg.text).toContain('/produk-saya');
  });

  it('pembeli tamu: akun dibuat seperti checkout kelas, email berisi tautan atur password', async () => {
    const order = await buy({ otherProductSlug: slug('sfx'), buyerEmail: email('tamu-sfx'), buyerName: 'Tamu' });
    await notify(order.orderNo, 99_000).expect(200);
    const user = await t.prisma.user.findUniqueOrThrow({ where: { email: email('tamu-sfx') } });
    expect(await t.prisma.productPurchase.findFirst({ where: { userId: user.id, status: 'ACTIVE' } })).not.toBeNull();
    expect(t.mails.find((m) => m.to === email('tamu-sfx'))!.msg.text).toContain('atur-password');
  });

  it('kupon umum berlaku untuk produk lain', async () => {
    const code = `${TAG.toUpperCase()}KP`;
    await t.http().post('/api/admin/coupons').set(admin).send({ code, type: 'PERCENT', value: 10 }).expect(201);
    const q = (await t.http().post('/api/checkout/quote').send({ otherProductSlug: slug('sfx'), couponCode: code }).expect(200)).body;
    expect(q).toMatchObject({ subtotal: 99_000, discount: 9_900, total: 89_100 });
  });

  it('hapus/ubah jenis diblok setelah pernah dibeli; nonaktifkan masih bisa', async () => {
    const res = await t.http().delete(`${base}/${sfx.id}`).set(admin).expect(409);
    expect(res.body.detail).toMatch(/isActive/);
    await t.http().patch(`${base}/${sfx.id}`).set(admin).send({ kind: 'LINK' }).expect(409);
    await t.http().patch(`${base}/${sfx.id}`).set(admin).send({ isActive: false }).expect(200);
    await t.http().get(`/api/other-products/${slug('sfx')}`).expect(404);
    await t.http().post('/api/checkout/quote').send({ otherProductSlug: slug('sfx') }).expect(404);
    await t.http().patch(`${base}/${sfx.id}`).set(admin).send({ isActive: true }).expect(200);
  });
});

describe('Jasa (SERVICE)', () => {
  it('brief wajib; order lunas muncul di admin; status terlihat pembeli; bisa dibeli berulang', async () => {
    await member('klien');
    const auth = await bearer('klien');
    const buyer = { otherProductSlug: slug('jasa'), buyerEmail: email('klien'), buyerName: 'Klien' };
    await buy(buyer, 400);
    await buy({ ...buyer, brief: '   ' }, 400);
    await buy({ ...buyer, brief: 'x'.repeat(2001) }, 400);
    const order = await buy({ ...buyer, brief: 'Edit vlog 10 menit, gaya cepat' });
    const item = await t.prisma.orderItem.findFirstOrThrow({ where: { order: { orderNo: order.orderNo } } });
    expect(item).toMatchObject({ brief: 'Edit vlog 10 menit, gaya cepat', fulfillment: 'NEW' });

    // Belum dibayar: tidak muncul di antrian admin
    const none = (await t.http().get('/api/admin/service-orders').set(admin).expect(200)).body;
    expect(none.items.map((x: { orderNo: string }) => x.orderNo)).not.toContain(order.orderNo);
    await t.http().patch(`/api/admin/service-orders/${order.orderNo}`).set(admin).send({ fulfillment: 'DONE' }).expect(409);

    await notify(order.orderNo, 250_000).expect(200);
    const mail = t.mails.filter((m) => m.to === email('klien')).at(-1)!;
    expect(mail.msg.text).toContain('Tim kami akan menghubungimu');

    const list = (await t.http().get('/api/admin/service-orders?status=NEW').set(admin).expect(200)).body;
    expect(list.items.find((x: { orderNo: string }) => x.orderNo === order.orderNo)).toMatchObject({
      buyerName: 'Klien', buyerEmail: email('klien'), product: { slug: slug('jasa'), title: 'Jasa Edit' },
      brief: 'Edit vlog 10 menit, gaya cepat', fulfillment: 'NEW', deliveryNote: null, paidAt: expect.any(String),
    });
    await t.http().get('/api/admin/service-orders?status=LAIN').set(admin).expect(400);
    await t.http().get('/api/admin/service-orders').set(await bearer('klien')).expect(403);

    await t.http().patch(`/api/admin/service-orders/${order.orderNo}`).set(admin).send({ fulfillment: 'SELESAI' }).expect(400);
    await t.http().patch('/api/admin/service-orders/INV-TIDAK-ADA').set(admin).send({ fulfillment: 'DONE' }).expect(404);
    await t.http().patch(`/api/admin/service-orders/${order.orderNo}`).set(admin).send({ fulfillment: 'IN_PROGRESS' }).expect(200);
    expect((await t.http().get('/api/admin/service-orders?status=NEW').set(admin).expect(200)).body.items.map((x: { orderNo: string }) => x.orderNo)).not.toContain(order.orderNo);
    await t.http().patch(`/api/admin/service-orders/${order.orderNo}`).set(admin).send({ fulfillment: 'DONE', deliveryNote: 'https://drive.test/hasil' }).expect(200);
    expect(await t.prisma.auditLog.count({ where: { action: 'service-order.update', meta: { path: ['orderNo'], equals: order.orderNo } } })).toBe(2);

    const mine = (await t.http().get('/api/auth/me/products').set(auth).expect(200)).body;
    expect(mine[0]).toMatchObject({
      product: { slug: slug('jasa'), kind: 'SERVICE' }, orderNo: order.orderNo, files: [],
      service: { fulfillment: 'DONE', deliveryNote: 'https://drive.test/hasil', brief: 'Edit vlog 10 menit, gaya cepat' },
    });
    // Beli lagi: boleh
    await buy({ ...buyer, brief: 'Edit video kedua' });
  });

  it('data pribadi: brief ada di ekspor data, dikosongkan saat akun dihapus', async () => {
    const user = await member('hapus-jasa');
    trackUser(user.id);
    const auth = await bearer('hapus-jasa');
    const order = await buy({ otherProductSlug: slug('jasa'), buyerEmail: email('hapus-jasa'), buyerName: 'H', brief: 'Brief rahasia pribadi' });
    await notify(order.orderNo, 250_000).expect(200);
    const exported = (await t.http().get('/api/auth/me/data').set(auth).expect(200)).body;
    expect(JSON.stringify(exported.orders)).toContain('Brief rahasia pribadi');
    await t.http().post('/api/auth/me/delete').set(auth).send({ password: PASSWORD }).expect(204);
    const item = await t.prisma.orderItem.findFirstOrThrow({ where: { order: { orderNo: order.orderNo } } });
    expect(item).toMatchObject({ brief: null, deliveryNote: null });
  });

  it('refund order jasa: hilang dari "Produk saya" dan antrian admin', async () => {
    await member('refund-jasa');
    const order = await buy({ otherProductSlug: slug('jasa'), buyerEmail: email('refund-jasa'), buyerName: 'R', brief: 'Brief' });
    await notify(order.orderNo, 250_000).expect(200);
    const id = (await t.prisma.order.findUniqueOrThrow({ where: { orderNo: order.orderNo } })).id;
    await t.http().post(`/api/admin/orders/${id}/refund`).set(admin).send({ reason: 'batal' }).expect(200);
    expect((await t.http().get('/api/auth/me/products').set(await bearer('refund-jasa')).expect(200)).body).toEqual([]);
    expect((await t.http().get('/api/admin/service-orders').set(admin).expect(200)).body.items.map((x: { orderNo: string }) => x.orderNo)).not.toContain(order.orderNo);
  });
});

describe('Bundel berisi produk lain', () => {
  const planId = async (productId: string, code: string) => (await t.prisma.productPlan.findFirstOrThrow({ where: { productId, code } })).id;
  const makeBundle = (body: object) => t.http().post('/api/admin/bundles').set(admin).send({ price: 150_000, isActive: true, ...body });

  it('admin: minimal 2 item total, hanya DOWNLOAD (SERVICE & LINK ditolak)', async () => {
    const plan = await planId(course.product.id, 'dasar');
    await makeBundle({ slug: slug('b1'), title: 'B1', planIds: [plan] }).expect(400);
    await makeBundle({ slug: slug('b1'), title: 'B1', otherProductIds: [sfx.id] }).expect(400);
    await makeBundle({ slug: slug('b1'), title: 'B1', planIds: [plan], otherProductIds: [jasa.id] }).expect(400);
    await makeBundle({ slug: slug('b1'), title: 'B1', planIds: [plan], otherProductIds: [tautan.id] }).expect(400);
    await makeBundle({ slug: slug('b1'), title: 'B1', planIds: [plan], otherProductIds: ['00000000-0000-4000-8000-000000000000'] }).expect(400);
  });

  it('bundel kelas + DOWNLOAD: katalog, quote, bayar memberi akses ke keduanya; refund mencabut keduanya', async () => {
    const plan = await planId(course.product.id, 'dasar');
    const extra = (await t.http().post(base).set(admin).send({ kind: 'DOWNLOAD', slug: slug('template'), title: 'Template', description: 'x', price: 50_000, isActive: true }).expect(201)).body;
    const tf = await t.http().post(`${base}/${extra.id}/files`).set(admin).send({ assetId: (await asset('tmpl')).id, title: 'Template.zip' }).expect(201);
    const created = (await makeBundle({ slug: slug('paket'), title: 'Paket Campur', planIds: [plan], otherProductIds: [extra.id] }).expect(201)).body;
    expect(created.id).toBeDefined();

    const adminList = (await t.http().get('/api/admin/bundles').set(admin).expect(200)).body.find((b: { slug: string }) => b.slug === slug('paket'));
    expect(adminList).toMatchObject({ worth: 150_000, plans: [{ code: 'dasar' }], otherProducts: [{ slug: slug('template'), kind: 'DOWNLOAD' }] });

    const detail = (await t.http().get(`/api/catalog/bundles/${slug('paket')}`).expect(200)).body;
    expect(detail.worth).toBe(150_000);
    expect(detail.items.map((i: { kind: string }) => i.kind).sort()).toEqual(['COURSE', 'OTHER']);
    expect(detail.items.find((i: { kind: string }) => i.kind === 'OTHER').otherProduct).toMatchObject({ slug: slug('template'), kind: 'DOWNLOAD', title: 'Template' });

    await member('bundel-campur');
    const auth = await bearer('bundel-campur');
    const quote = (await t.http().post('/api/checkout/quote').set(auth).send({ bundleSlug: slug('paket') }).expect(200)).body;
    expect(quote.bundle.items.map((i: { kind: string; owned: boolean }) => [i.kind, i.owned]).sort()).toEqual([['COURSE', false], ['OTHER', false]]);

    const order = await buy({ bundleSlug: slug('paket'), buyerEmail: email('bundel-campur'), buyerName: 'B' });
    const items = await t.prisma.orderItem.findMany({ where: { order: { orderNo: order.orderNo } } });
    expect(items.reduce((s, i) => s + i.unitPrice, 0)).toBe(150_000);
    await notify(order.orderNo, 150_000).expect(200, { fulfilled: true });

    const user = await t.prisma.user.findUniqueOrThrow({ where: { email: email('bundel-campur') } });
    expect(await t.prisma.enrollment.findFirst({ where: { userId: user.id, productId: course.product.id }, select: { status: true } })).toEqual({ status: 'ACTIVE' });
    expect((await t.http().get('/api/auth/me/products').set(auth).expect(200)).body).toMatchObject([{ product: { slug: slug('template') }, files: [{ title: 'Template.zip' }] }]);
    await t.http().get(`/api/auth/me/products/${slug('template')}/files/${tf.body.id}/download`).set(auth).expect(200);

    // Sudah punya semua → 409
    await buy({ bundleSlug: slug('paket'), buyerEmail: email('bundel-campur'), buyerName: 'B' }, 409);

    // Order admin: item membawa kind + title
    const id = (await t.prisma.order.findUniqueOrThrow({ where: { orderNo: order.orderNo } })).id;
    const detailOrder = (await t.http().get(`/api/admin/orders/${id}`).set(admin).expect(200)).body;
    expect(detailOrder.items.map((i: { kind: string; title: string }) => [i.kind, i.title]).sort()).toEqual([['COURSE', `Kelas produk-lain`], ['OTHER', 'Template']]);
    const listed = (await t.http().get(`/api/admin/orders?search=${order.orderNo}`).set(admin).expect(200)).body.items[0];
    expect(listed.items.map((i: { kind: string }) => i.kind).sort()).toEqual(['COURSE', 'OTHER']);
    const invoice = (await t.http().get(`/api/auth/me/orders/${order.orderNo}/invoice`).set(auth).expect(200)).body;
    expect(invoice.items.map((i: { kind: string }) => i.kind).sort()).toEqual(['COURSE', 'OTHER']);

    await t.http().post(`/api/admin/orders/${id}/refund`).set(admin).send({ reason: 'uji refund campur' }).expect(200);
    expect(await t.prisma.enrollment.findFirst({ where: { userId: user.id, productId: course.product.id }, select: { status: true } })).toEqual({ status: 'REVOKED' });
    expect(await t.prisma.productPurchase.findFirst({ where: { userId: user.id }, select: { status: true } })).toEqual({ status: 'REVOKED' });
    expect((await t.http().get('/api/auth/me/products').set(auth).expect(200)).body).toEqual([]);
    await t.http().get(`/api/auth/me/products/${slug('template')}/files/${tf.body.id}/download`).set(auth).expect(404);

    // Beli ulang setelah refund memulihkan kepemilikan
    const again = await buy({ otherProductSlug: slug('template'), buyerEmail: email('bundel-campur'), buyerName: 'B' });
    await notify(again.orderNo, 50_000).expect(200);
    await t.http().get(`/api/auth/me/products/${slug('template')}/files/${tf.body.id}/download`).set(auth).expect(200);

    // Produk yang ada di bundel tidak bisa dihapus
    await t.http().delete(`${base}/${extra.id}`).set(admin).expect(409);
  });
});
