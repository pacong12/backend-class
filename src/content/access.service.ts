import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface Access {
  tier: number;
  isAdmin: boolean;
}

@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  /** Akses aktif user ke produk. SUPERADMIN selalu lolos (termasuk draf). */
  async resolve(user: AuthUser, productId: string): Promise<Access | null> {
    if (user.role === 'SUPERADMIN') return { tier: Number.MAX_SAFE_INTEGER, isAdmin: true };
    const e = await this.prisma.enrollment.findUnique({
      where: { userId_productId: { userId: user.id, productId } },
    });
    if (!e || e.status !== 'ACTIVE' || (e.expiresAt && e.expiresAt < new Date())) return null;
    return { tier: e.tier, isAdmin: false };
  }

  async requireProduct(user: AuthUser, slug: string) {
    const product = await this.prisma.product.findUnique({ where: { slug } });
    if (!product || (!product.isPublished && user.role !== 'SUPERADMIN')) {
      throw new NotFoundException('Kelas tidak ditemukan.');
    }
    const access = await this.resolve(user, product.id);
    if (!access) throw new ForbiddenException('Kamu belum punya akses ke kelas ini.');
    return { product, access };
  }
}
