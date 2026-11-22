import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminWriter } from './admin-writer.service.js';
import type * as D from './admin.dto.js';

/** Produk (kelas) dan paketnya. */
@Injectable()
export class AdminProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly writer: AdminWriter,
  ) {}

  list() {
    return this.prisma.product.findMany({ include: { plans: true }, orderBy: { createdAt: 'asc' } });
  }

  create(actor: AuthUser, dto: D.CreateProductDto) {
    return this.writer.save(actor, 'product.create', 'Product', () => this.prisma.product.create({ data: dto }));
  }

  update(actor: AuthUser, id: string, dto: D.UpdateProductDto) {
    return this.writer.save(actor, 'product.update', 'Product', () => this.prisma.product.update({ where: { id }, data: dto }));
  }

  /** Produk yang sudah pernah dibeli tidak bisa dihapus (409); nonaktifkan dengan isPublished=false. */
  remove(actor: AuthUser, id: string) {
    return this.writer.run(actor, 'product.delete', 'Product', id, () => this.prisma.product.delete({ where: { id } }));
  }

  createPlan(actor: AuthUser, productId: string, dto: D.CreatePlanDto) {
    return this.writer.save(actor, 'plan.create', 'ProductPlan', () => this.prisma.productPlan.create({ data: { ...dto, productId } }));
  }

  updatePlan(actor: AuthUser, id: string, dto: D.UpdatePlanDto) {
    return this.writer.save(actor, 'plan.update', 'ProductPlan', () => this.prisma.productPlan.update({ where: { id }, data: dto }));
  }
}
