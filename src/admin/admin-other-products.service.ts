import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isSignable } from '../storage/storage.service.js';
import { paged, pageArgs } from '../common/pagination.js';
import { fileSize } from '../payments/order-item-view.js';
import type * as D from './admin-other-products.dto.js';
import { AdminWriter, assertSameSet, nextPosition } from './admin-writer.service.js';

const COUNTS = { select: { files: true, purchases: true, orderItems: true, bundleItems: true } } as const;
const FILE_SELECT = { id: true, title: true, position: true, assetId: true, asset: { select: { id: true, filename: true, mimeType: true, sizeBytes: true } } } as const;

/**
 * Produk di luar sistem kelas: kartu tautan (LINK), file digital (DOWNLOAD), atau jasa (SERVICE).
 * DOWNLOAD/SERVICE bisa dibeli langsung dan dimasukkan ke bundel.
 */
@Injectable()
export class AdminOtherProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly writer: AdminWriter,
  ) {}

  list() {
    return this.prisma.otherProduct.findMany({ orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], include: { _count: COUNTS } });
  }

  /** Detail beserta file yang terlampir dan jumlah pembelian */
  async get(id: string) {
    const row = await this.prisma.otherProduct.findUnique({
      where: { id },
      include: { files: { orderBy: { position: 'asc' }, select: FILE_SELECT }, _count: COUNTS },
    });
    if (!row) throw new NotFoundException('Produk tidak ditemukan.');
    return { ...row, files: row.files.map(fileRow) };
  }

  /** File terlampir, urut tampil */
  async files(id: string) {
    if (!(await this.prisma.otherProduct.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Produk tidak ditemukan.');
    const rows = await this.prisma.otherProductFile.findMany({ where: { otherProductId: id }, orderBy: { position: 'asc' }, select: FILE_SELECT });
    return rows.map(fileRow);
  }

  async create(actor: AuthUser, dto: D.CreateOtherProductDto) {
    assertCompare(dto.price, dto.compareAtPrice);
    assertSlug(dto.kind ?? 'LINK', dto.slug);
    const position = await nextPosition(this.prisma.otherProduct.aggregate({ _max: { position: true } }));
    return this.writer.save(actor, 'other-product.create', 'OtherProduct', () => this.prisma.otherProduct.create({ data: { ...dto, position } }), { title: dto.title });
  }

  async update(actor: AuthUser, id: string, dto: D.UpdateOtherProductDto) {
    const row = await this.prisma.otherProduct.findUnique({ where: { id }, select: { price: true, compareAtPrice: true, kind: true, slug: true, _count: COUNTS } });
    if (!row) throw new NotFoundException('Produk tidak ditemukan.');
    assertCompare(dto.price ?? row.price, dto.compareAtPrice === undefined ? row.compareAtPrice : dto.compareAtPrice);
    const kind = dto.kind ?? row.kind;
    assertSlug(kind, dto.slug === undefined ? row.slug : dto.slug);
    if (kind !== row.kind) {
      const { purchases, orderItems, bundleItems } = row._count;
      if (purchases || orderItems) throw new ConflictException('Jenis produk tidak bisa diubah karena sudah pernah dibeli; nonaktifkan saja (isActive: false).');
      if (kind === 'LINK' && bundleItems) throw new ConflictException('Produk masih ada di bundel; keluarkan dulu dari bundel sebelum dijadikan tautan.');
    }
    return this.writer.save(actor, 'other-product.update', 'OtherProduct', () => this.prisma.otherProduct.update({ where: { id }, data: dto }), { changes: dto });
  }

  /** Produk yang pernah dipesan/dimiliki, atau ada di bundel, tidak dihapus (riwayat tetap utuh); nonaktifkan saja. */
  async remove(actor: AuthUser, id: string) {
    const row = await this.prisma.otherProduct.findUnique({ where: { id }, select: { _count: COUNTS } });
    if (!row) throw new NotFoundException('Produk tidak ditemukan.');
    if (row._count.orderItems || row._count.purchases) throw new ConflictException('Produk sudah pernah dibeli; nonaktifkan saja (isActive: false).');
    if (row._count.bundleItems) throw new ConflictException('Produk masih ada di bundel; keluarkan dulu dari bundel atau nonaktifkan (isActive: false).');
    await this.writer.run(actor, 'other-product.delete', 'OtherProduct', id, () => this.prisma.otherProduct.delete({ where: { id } }));
  }

  /** Urutan kartu: kirim semua id sesuai urutan tampil. */
  async reorder(actor: AuthUser, ids: string[]) {
    const rows = await this.prisma.otherProduct.findMany({ select: { id: true } });
    assertSameSet(rows.map((r) => r.id), ids);
    await this.writer.run(actor, 'other-product.reorder', 'OtherProduct', 'catalog', () =>
      this.prisma.$transaction(ids.map((id, i) => this.prisma.otherProduct.update({ where: { id }, data: { position: i + 1 } }))));
    return { ok: true };
  }

  // ───────── File produk DOWNLOAD ─────────
  /** Lampirkan aset yang sudah diunggah (R2); file baru di urutan terakhir. */
  async attachFile(actor: AuthUser, id: string, dto: D.AttachOtherProductFileDto) {
    const product = await this.prisma.otherProduct.findUnique({ where: { id }, select: { kind: true } });
    if (!product) throw new NotFoundException('Produk tidak ditemukan.');
    if (product.kind !== 'DOWNLOAD') throw new BadRequestException('File hanya bisa dilampirkan ke produk digital.');
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id: dto.assetId }, select: { provider: true } });
    if (!asset) throw new NotFoundException('Media tidak ditemukan.');
    if (!isSignable(asset.provider)) throw new BadRequestException('Media ini tidak tersimpan di penyimpanan yang bisa diunduh.');
    const position = await nextPosition(this.prisma.otherProductFile.aggregate({ where: { otherProductId: id }, _max: { position: true } }));
    const row = await this.writer.save(actor, 'other-product.file.attach', 'OtherProductFile', () =>
      this.prisma.otherProductFile.create({ data: { otherProductId: id, assetId: dto.assetId, title: dto.title.trim(), position }, select: FILE_SELECT }),
    { otherProductId: id, assetId: dto.assetId });
    return fileRow(row);
  }

  async renameFile(actor: AuthUser, id: string, fileId: string, dto: D.UpdateOtherProductFileDto) {
    await this.assertFile(id, fileId);
    const row = await this.writer.save(actor, 'other-product.file.update', 'OtherProductFile', () =>
      this.prisma.otherProductFile.update({ where: { id: fileId }, data: { title: dto.title.trim() }, select: FILE_SELECT }));
    return fileRow(row);
  }

  async detachFile(actor: AuthUser, id: string, fileId: string) {
    await this.assertFile(id, fileId);
    await this.writer.run(actor, 'other-product.file.detach', 'OtherProductFile', fileId, () => this.prisma.otherProductFile.delete({ where: { id: fileId } }));
  }

  /** Urutan file: kirim semua id file produk ini sesuai urutan. */
  async reorderFiles(actor: AuthUser, id: string, ids: string[]) {
    if (!(await this.prisma.otherProduct.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Produk tidak ditemukan.');
    const rows = await this.prisma.otherProductFile.findMany({ where: { otherProductId: id }, select: { id: true } });
    assertSameSet(rows.map((r) => r.id), ids);
    await this.writer.run(actor, 'other-product.file.reorder', 'OtherProduct', id, () =>
      this.prisma.$transaction(ids.map((fid, i) => this.prisma.otherProductFile.update({ where: { id: fid }, data: { position: i + 1 } }))));
    return { ok: true };
  }

  // ───────── Pesanan jasa (SERVICE) ─────────
  /** Pesanan jasa yang sudah dibayar (terbaru dulu), opsional per status pengerjaan. */
  async serviceOrders(q: D.ListServiceOrdersQuery) {
    const p = pageArgs(q);
    const where = { otherProduct: { kind: 'SERVICE' as const }, order: { status: 'PAID' as const }, ...(q.status ? { fulfillment: q.status } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.orderItem.findMany({
        where, orderBy: { order: { paidAt: 'desc' } }, skip: p.skip, take: p.take,
        select: {
          brief: true, fulfillment: true, deliveryNote: true,
          order: { select: { orderNo: true, buyerName: true, buyerEmail: true, paidAt: true } },
          otherProduct: { select: { id: true, slug: true, title: true } },
        },
      }),
      this.prisma.orderItem.count({ where }),
    ]);
    return paged(rows.map(({ order, otherProduct, fulfillment, ...i }) => ({
      orderNo: order.orderNo, buyerName: order.buyerName, buyerEmail: order.buyerEmail, paidAt: order.paidAt,
      product: otherProduct, fulfillment: fulfillment ?? 'NEW', brief: i.brief, deliveryNote: i.deliveryNote,
    })), total, p);
  }

  /** Ubah status pengerjaan (dan catatan hasil) jasa pada satu order lunas. */
  async updateServiceOrder(actor: AuthUser, orderNo: string, dto: D.UpdateServiceOrderDto) {
    const item = await this.prisma.orderItem.findFirst({
      where: { order: { orderNo }, otherProduct: { kind: 'SERVICE' } },
      select: { id: true, orderId: true, order: { select: { status: true } } },
    });
    if (!item) throw new NotFoundException('Pesanan jasa tidak ditemukan.');
    if (item.order.status !== 'PAID') throw new ConflictException('Hanya pesanan jasa yang sudah dibayar yang bisa diproses.');
    const data = { fulfillment: dto.fulfillment, ...(dto.deliveryNote !== undefined ? { deliveryNote: dto.deliveryNote?.trim() || null } : {}) };
    await this.writer.run(actor, 'service-order.update', 'Order', item.orderId, () => this.prisma.orderItem.update({ where: { id: item.id }, data }), { orderNo, ...data });
    return { orderNo, fulfillment: dto.fulfillment, deliveryNote: data.deliveryNote ?? null };
  }

  private async assertFile(id: string, fileId: string) {
    const f = await this.prisma.otherProductFile.findFirst({ where: { id: fileId, otherProductId: id }, select: { id: true } });
    if (!f) throw new NotFoundException('File tidak ditemukan.');
  }
}

/** sizeBytes dari BigInt aset menjadi angka biasa */
function fileRow<T extends { asset: { sizeBytes: bigint | null } }>(f: T) {
  return { ...f, sizeBytes: fileSize(f.asset) };
}

function assertCompare(price: number, compareAt?: number | null) {
  if (compareAt != null && compareAt <= price) throw new BadRequestException('Harga coret harus lebih tinggi dari harga jual.');
}

/** Produk yang bisa dibeli (DOWNLOAD/SERVICE) wajib punya slug */
function assertSlug(kind: string, slug?: string | null) {
  if (kind !== 'LINK' && !slug) throw new BadRequestException('Produk digital dan jasa wajib punya slug.');
}
