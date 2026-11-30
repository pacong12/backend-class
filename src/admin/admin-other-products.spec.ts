import { BadRequestException, NotFoundException, ValidationPipe, type Type } from '@nestjs/common';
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
  const prisma = { otherProduct, $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)) };
  const audit = { log: vi.fn() };
  return { svc: new AdminOtherProductsService(prisma as any, new AdminWriter(audit as any)), otherProduct, audit };
}

const validate = (type: Type, body: object) =>
  new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }).transform(body, { type: 'body', metatype: type });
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
    s.otherProduct.findUnique.mockResolvedValue({ price: 99_000, compareAtPrice: 150_000 });
    await expect(s.svc.update(actor, 'o1', { price: 150_000 })).rejects.toThrow(BadRequestException);
    await expect(s.svc.update(actor, 'o1', { compareAtPrice: 50_000 })).rejects.toThrow(BadRequestException);
    expect(s.otherProduct.update).not.toHaveBeenCalled();
    await expect(s.svc.update(actor, 'o1', { price: 150_000, compareAtPrice: null })).resolves.toMatchObject({ compareAtPrice: null });
  });

  it('404 bila tidak ada', async () => {
    const s = setup();
    s.otherProduct.findUnique.mockResolvedValue(null);
    await expect(s.svc.update(actor, 'x', { price: 1 })).rejects.toThrow(NotFoundException);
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
