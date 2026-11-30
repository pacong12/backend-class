import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type * as D from './admin-other-products.dto.js';
import { AdminWriter, assertSameSet, nextPosition } from './admin-writer.service.js';

/** Produk di luar sistem kelas: kartu di katalog yang mengarah ke tempat belinya. */
@Injectable()
export class AdminOtherProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly writer: AdminWriter,
  ) {}

  list() {
    return this.prisma.otherProduct.findMany({ orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
  }

  async create(actor: AuthUser, dto: D.CreateOtherProductDto) {
    assertCompare(dto.price, dto.compareAtPrice);
    const position = await nextPosition(this.prisma.otherProduct.aggregate({ _max: { position: true } }));
    return this.writer.save(actor, 'other-product.create', 'OtherProduct', () => this.prisma.otherProduct.create({ data: { ...dto, position } }), { title: dto.title });
  }

  async update(actor: AuthUser, id: string, dto: D.UpdateOtherProductDto) {
    const row = await this.prisma.otherProduct.findUnique({ where: { id }, select: { price: true, compareAtPrice: true } });
    if (!row) throw new NotFoundException('Produk tidak ditemukan.');
    assertCompare(dto.price ?? row.price, dto.compareAtPrice === undefined ? row.compareAtPrice : dto.compareAtPrice);
    return this.writer.save(actor, 'other-product.update', 'OtherProduct', () => this.prisma.otherProduct.update({ where: { id }, data: dto }), { changes: dto });
  }

  async remove(actor: AuthUser, id: string) {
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
}

function assertCompare(price: number, compareAt?: number | null) {
  if (compareAt != null && compareAt <= price) throw new BadRequestException('Harga coret harus lebih tinggi dari harga jual.');
}
