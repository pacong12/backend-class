import { BadRequestException, ConflictException, NotFoundException, ValidationPipe, type Type } from '@nestjs/common';
import { OtherProductsController } from '../catalog/other-products.controller.js';
import { IS_PUBLIC_KEY, ROLES_KEY } from '../common/decorators.js';
import { AdminOtherProductsController } from './admin-other-products.controller.js';
import * as D from './admin-other-products.dto.js';
import { AdminOtherProductsService } from './admin-other-products.service.js';
import { AdminWriter } from './admin-writer.service.js';

const actor = { id: 'admin-1', email: 'admin@a.com', role: 'SUPERADMIN' as const };

function setup() {
  const otherProduct = {
    findMany: vi.fn(), findUnique: vi.fn(), delete: vi.fn(),
    aggregate: vi.fn().mockResolvedValue({ _max: { position: 4 } }),
    create: vi.fn(async ({ data }: any) => ({ id: 'o1', ...data })),
    update: vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
  };
  const otherProductFile = {
    findMany: vi.fn(), findFirst: vi.fn(), delete: vi.fn(), aggregate: vi.fn().mockResolvedValue({ _max: { position: 2 } }),
    create: vi.fn(async ({ data }: any) => ({ id: 'f1', asset: { sizeBytes: 2048n }, ...data })), update: vi.fn(async ({ where, data }: any) => ({ id: where.id, asset: { sizeBytes: null }, ...data })),
  };
  const mediaAsset = { findUnique: vi.fn().mockResolvedValue({ provider: 'R2' }) };
  const orderItem = { findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), update: vi.fn() };
  const prisma = { otherProduct, otherProductFile, mediaAsset, orderItem, $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)) };
  const audit = { log: vi.fn() };
  return { svc: new AdminOtherProductsService(prisma as any, new AdminWriter(audit as any)), otherProduct, otherProductFile, mediaAsset, orderItem, audit };
}

const validate = (type: Type, body: object) =>
  new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }).transform(body, { type: 'body', metatype: type });
const row = { kind: 'LINK', slug: null, price: 1, compareAtPrice: null, _count: { files: 0, purchases: 0, orderItems: 0, bundleItems: 0 } };
const valid = { title: 'SFX', description: 'x', price: 99_000 };

describe('Produk lain', () => {
  it('admin hanya SUPERADMIN, daftar publik terbuka', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminOtherProductsController)).toEqual(['SUPERADMIN']);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, OtherProductsController)).toBe(true);
  });

  it('produk baru di urutan terakhir dan tercatat di audit', async () => {
    const s = setup();
    await s.svc.create(actor, valid);
    expect(s.otherProduct.create.mock.calls[0][0].data).toMatchObject({ title: 'SFX', position: 5 });
    expect(s.audit.log).toHaveBeenCalledWith('admin-1', 'other-product.create', 'OtherProduct', 'o1', { title: 'SFX' });
  });

  it('harga coret harus di atas harga, juga bila hanya salah satunya yang diubah', async () => {
    const s = setup();
    await expect(s.svc.create(actor, { ...valid, compareAtPrice: 99_000 })).rejects.toThrow(BadRequestException);
    s.otherProduct.findUnique.mockResolvedValue({ ...row, price: 99_000, compareAtPrice: 150_000 });
    await expect(s.svc.update(actor, 'o1', { price: 150_000 })).rejects.toThrow(BadRequestException);
    await expect(s.svc.update(actor, 'o1', { compareAtPrice: 50_000 })).rejects.toThrow(BadRequestException);
    expect(s.otherProduct.update).not.toHaveBeenCalled();
    await expect(s.svc.update(actor, 'o1', { price: 150_000, compareAtPrice: null })).resolves.toMatchObject({ compareAtPrice: null });
  });

  it('404 bila tidak ada', async () => {
    const s = setup();
    s.otherProduct.findUnique.mockResolvedValue(null);
    await expect(s.svc.update(actor, 'x', { price: 1 })).rejects.toThrow(NotFoundException);
    await expect(s.svc.get('x')).rejects.toThrow(NotFoundException);
    await expect(s.svc.remove(actor, 'x')).rejects.toThrow(NotFoundException);
  });

  it('DOWNLOAD/SERVICE wajib punya slug; LINK tidak', async () => {
    const s = setup();
    await expect(s.svc.create(actor, { ...valid, kind: 'DOWNLOAD' })).rejects.toThrow(BadRequestException);
    await expect(s.svc.create(actor, { ...valid, kind: 'SERVICE', slug: null })).rejects.toThrow(BadRequestException);
    await expect(s.svc.create(actor, { ...valid, kind: 'DOWNLOAD', slug: 'paket-sfx' })).resolves.toMatchObject({ kind: 'DOWNLOAD', slug: 'paket-sfx' });
    await expect(s.svc.create(actor, valid)).resolves.toBeDefined();
    s.otherProduct.findUnique.mockResolvedValue(row);
    await expect(s.svc.update(actor, 'o1', { kind: 'SERVICE' })).rejects.toThrow(BadRequestException); // belum ada slug
    await expect(s.svc.update(actor, 'o1', { kind: 'SERVICE', slug: 'jasa' })).resolves.toBeDefined();
  });

  it('jenis tidak bisa diubah setelah pernah dibeli (409); ke LINK juga ditolak bila masih di bundel', async () => {
    const s = setup();
    s.otherProduct.findUnique.mockResolvedValue({ ...row, kind: 'DOWNLOAD', slug: 'a', _count: { ...row._count, purchases: 1 } });
    await expect(s.svc.update(actor, 'o1', { kind: 'LINK' })).rejects.toThrow(ConflictException);
    await expect(s.svc.update(actor, 'o1', { title: 'baru' })).resolves.toBeDefined(); // bukan ganti jenis
    s.otherProduct.findUnique.mockResolvedValue({ ...row, kind: 'DOWNLOAD', slug: 'a', _count: { ...row._count, bundleItems: 1 } });
    await expect(s.svc.update(actor, 'o1', { kind: 'LINK' })).rejects.toThrow(ConflictException);
    s.otherProduct.findUnique.mockResolvedValue({ ...row, kind: 'DOWNLOAD', slug: 'a' });
    await expect(s.svc.update(actor, 'o1', { kind: 'LINK' })).resolves.toBeDefined();
  });

  it('hapus: 409 bila sudah dipesan/dimiliki atau ada di bundel; bila bersih terhapus & tercatat', async () => {
    const s = setup();
    for (const k of ['orderItems', 'purchases', 'bundleItems']) {
      s.otherProduct.findUnique.mockResolvedValue({ _count: { ...row._count, [k]: 1 } });
      await expect(s.svc.remove(actor, 'o1')).rejects.toThrow(ConflictException);
    }
    expect(s.otherProduct.delete).not.toHaveBeenCalled();
    s.otherProduct.findUnique.mockResolvedValue({ _count: row._count });
    await s.svc.remove(actor, 'o1');
    expect(s.otherProduct.delete).toHaveBeenCalledWith({ where: { id: 'o1' } });
    expect(s.audit.log).toHaveBeenCalledWith('admin-1', 'other-product.delete', 'OtherProduct', 'o1', undefined);
  });

  it('file: hanya untuk DOWNLOAD, aset harus ada & bisa diunduh, urutan terakhir', async () => {
    const s = setup();
    const dto = { assetId: '3f1c3d7e-8f5a-4b0e-9d52-1c2a3b4c5d6e', title: ' Paket A ' };
    s.otherProduct.findUnique.mockResolvedValue({ kind: 'LINK' });
    await expect(s.svc.attachFile(actor, 'o1', dto)).rejects.toThrow(BadRequestException);
    s.otherProduct.findUnique.mockResolvedValue({ kind: 'DOWNLOAD' });
    s.mediaAsset.findUnique.mockResolvedValueOnce(null);
    await expect(s.svc.attachFile(actor, 'o1', dto)).rejects.toThrow(NotFoundException);
    s.mediaAsset.findUnique.mockResolvedValueOnce({ provider: 'YOUTUBE' });
    await expect(s.svc.attachFile(actor, 'o1', dto)).rejects.toThrow(BadRequestException);
    await s.svc.attachFile(actor, 'o1', dto);
    expect(s.otherProductFile.create.mock.calls[0][0].data).toEqual({ otherProductId: 'o1', assetId: dto.assetId, title: 'Paket A', position: 3 });
  });

  it('file: lepas, ganti judul, dan urutan (id harus milik produk ini)', async () => {
    const s = setup();
    s.otherProductFile.findFirst.mockResolvedValue(null);
    await expect(s.svc.detachFile(actor, 'o1', 'f1')).rejects.toThrow(NotFoundException);
    await expect(s.svc.renameFile(actor, 'o1', 'f1', { title: 'x' })).rejects.toThrow(NotFoundException);
    s.otherProductFile.findFirst.mockResolvedValue({ id: 'f1' });
    await s.svc.detachFile(actor, 'o1', 'f1');
    expect(s.otherProductFile.delete).toHaveBeenCalledWith({ where: { id: 'f1' } });
    s.otherProduct.findUnique.mockResolvedValue({ id: 'o1' });
    s.otherProductFile.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    await expect(s.svc.reorderFiles(actor, 'o1', ['a'])).rejects.toThrow(BadRequestException);
    await s.svc.reorderFiles(actor, 'o1', ['b', 'a']);
    expect(s.otherProductFile.update.mock.calls.map(([c]: any) => [c.where.id, c.data.position])).toEqual([['b', 1], ['a', 2]]);
  });

  it('pesanan jasa: hanya yang sudah dibayar bisa diproses; perubahan tercatat', async () => {
    const s = setup();
    s.orderItem.findFirst.mockResolvedValue(null);
    await expect(s.svc.updateServiceOrder(actor, 'INV1', { fulfillment: 'DONE' })).rejects.toThrow(NotFoundException);
    s.orderItem.findFirst.mockResolvedValue({ id: 'i1', orderId: 'o9', order: { status: 'PENDING' } });
    await expect(s.svc.updateServiceOrder(actor, 'INV1', { fulfillment: 'DONE' })).rejects.toThrow(ConflictException);
    s.orderItem.findFirst.mockResolvedValue({ id: 'i1', orderId: 'o9', order: { status: 'PAID' } });
    await expect(s.svc.updateServiceOrder(actor, 'INV1', { fulfillment: 'DONE', deliveryNote: ' https://x.test ' })).resolves.toEqual({ orderNo: 'INV1', fulfillment: 'DONE', deliveryNote: 'https://x.test' });
    expect(s.orderItem.update).toHaveBeenCalledWith({ where: { id: 'i1' }, data: { fulfillment: 'DONE', deliveryNote: 'https://x.test' } });
    expect(s.audit.log).toHaveBeenCalledWith('admin-1', 'service-order.update', 'Order', 'o9', expect.objectContaining({ orderNo: 'INV1' }));
  });

  it('daftar pesanan jasa: hanya SERVICE dari order lunas, filter status', async () => {
    const s = setup();
    s.orderItem.findMany.mockResolvedValue([{ brief: 'b', fulfillment: null, deliveryNote: null, order: { orderNo: 'INV1', buyerName: 'A', buyerEmail: 'a@a.co', paidAt: null }, otherProduct: { id: 'o', slug: 'jasa', title: 'Jasa' } }]);
    const r = await s.svc.serviceOrders({ status: 'NEW' });
    expect(s.orderItem.findMany.mock.calls[0][0].where).toEqual({ otherProduct: { kind: 'SERVICE' }, order: { status: 'PAID' }, fulfillment: 'NEW' });
    expect(r.items[0]).toMatchObject({ orderNo: 'INV1', fulfillment: 'NEW', brief: 'b' });
  });

  it.each(['Abc', 'a b', '-a', 'a--b'])('slug ditolak: %s', async (slug) => {
    await expect(validate(D.CreateOtherProductDto, { ...valid, kind: 'DOWNLOAD', slug })).rejects.toThrow(BadRequestException);
  });
  it('kind tidak dikenal ditolak', async () => {
    await expect(validate(D.CreateOtherProductDto, { ...valid, kind: 'LAIN' })).rejects.toThrow(BadRequestException);
    await expect(validate(D.CreateOtherProductDto, { ...valid, kind: 'DOWNLOAD', slug: 'paket-1' })).resolves.toBeDefined();
  });

  it('urutan: semua id, tersimpan sesuai daftar', async () => {
    const s = setup();
    s.otherProduct.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    await expect(s.svc.reorder(actor, ['a'])).rejects.toThrow(BadRequestException);
    await s.svc.reorder(actor, ['b', 'a']);
    expect(s.otherProduct.update.mock.calls.map(([c]: any) => [c.where.id, c.data.position])).toEqual([['b', 1], ['a', 2]]);
  });

  it.each(['https://wa.me/628123', 'https://shop.test/a?b=1', '/kelas', '/', null])('tautan diterima: %s', async (href) => {
    await expect(validate(D.CreateOtherProductDto, { ...valid, href })).resolves.toMatchObject({ href });
  });

  it.each(['javascript:alert(1)', 'data:text/html,x', 'http://a.test', '//evil.test', '/\\evil.test', 'https://', 'https:///x', 'https://a b', ''])('tautan ditolak: %s', async (href) => {
    await expect(validate(D.CreateOtherProductDto, { ...valid, href })).rejects.toThrow(BadRequestException);
  });

  it.each([{ title: ' ' }, { price: -1 }, { price: 1.5 }, { price: 3_000_000_000 }, { icon: 'lain' }, { isActive: null }, { position: 9 }])('isian ditolak: %o', async (over) => {
    await expect(validate(D.CreateOtherProductDto, { ...valid, ...over })).rejects.toThrow(BadRequestException);
  });

  it('PATCH: null hanya untuk harga coret dan tautan', async () => {
    await expect(validate(D.UpdateOtherProductDto, { compareAtPrice: null, href: null })).resolves.toEqual({ compareAtPrice: null, href: null });
    for (const k of ['title', 'description', 'price', 'icon', 'startsFrom', 'isActive']) {
      await expect(validate(D.UpdateOtherProductDto, { [k]: null }), k).rejects.toThrow(BadRequestException);
    }
  });
});
