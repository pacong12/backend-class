import { BadRequestException, Injectable } from '@nestjs/common';
import { itemView } from '../payments/order-item-view.js';
import type { AuthUser } from '../common/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { UpdateProfileDto } from './auth.dto.js';
import { decryptProps, encryptField } from '../common/field-crypto.js';
import { ownedOrdersWhere } from '../common/decorators.js';

/** Akun milik user yang sedang login: profil dan riwayat pembelian. */
@Injectable()
export class AccountService {
  constructor(private readonly prisma: PrismaService) {}

  /** Profil + kelas yang aksesnya aktif + status verifikasi email */
  async profile(user: AuthUser) {
    const { emailVerifiedAt, ...profile } = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: {
        id: true, email: true, name: true, phone: true, role: true, createdAt: true, emailVerifiedAt: true,
        enrollments: {
          where: { status: 'ACTIVE' },
          select: { productId: true, planCode: true, tier: true, expiresAt: true, product: { select: { slug: true, title: true } } },
        },
      },
    });
    // emailVerified=false → frontend menampilkan pengingat verifikasi
    return { ...decryptProps(profile, 'phone'), emailVerified: emailVerifiedAt !== null, emailVerifiedAt };
  }

  /** Hanya nama & nomor HP; email dan role tidak bisa diubah sendiri. phone=null menghapus nomor. */
  async updateProfile(user: AuthUser, dto: UpdateProfileDto) {
    if (dto.name === undefined && dto.phone === undefined) throw new BadRequestException('Tidak ada perubahan.');
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { ...(dto.name !== undefined ? { name: dto.name.trim() } : {}), ...(dto.phone !== undefined ? { phone: encryptField(dto.phone) } : {}) },
      select: { id: true, email: true, name: true, phone: true },
    });
    return decryptProps(updated, 'phone');
  }

  /**
   * Riwayat pembelian, termasuk order yang dibuat sebelum akun ada (dicocokkan lewat email pembeli).
   * payUrl hanya diisi untuk order yang masih bisa dibayar.
   */
  async orders(user: AuthUser) {
    const orders = await this.prisma.order.findMany({
      where: ownedOrdersWhere(user),
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        orderNo: true, status: true, subtotal: true, discount: true, total: true, createdAt: true, paidAt: true, expiresAt: true,
        items: { select: { planCode: true, unitPrice: true, otherProductId: true, product: { select: { slug: true, title: true } }, otherProduct: { select: { slug: true, title: true, kind: true } } } },
        payments: { orderBy: { createdAt: 'desc' }, take: 1, select: { payUrl: true, method: true, expiresAt: true } },
      },
    });
    const now = new Date();
    return orders.map(({ payments, items, ...o }) => {
      const p = payments[0];
      const canPay = o.status === 'PENDING' && !!p?.payUrl && (!p.expiresAt || p.expiresAt > now);
      return { ...o, items: items.map(itemView), paymentMethod: p?.method ?? null, payUrl: canPay ? p.payUrl : null };
    });
  }
}
