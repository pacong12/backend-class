import { ConflictException, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';
import { accountDeleted } from '../mail/templates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { decryptProps } from '../common/field-crypto.js';
import { ownedOrdersWhere } from '../common/decorators.js';

/** Email pengganti setelah anonimisasi: unik per akun dan tidak bisa menerima email (.invalid, RFC 2606). */
export const anonymizedEmail = (userId: string) => `deleted+${userId}@deleted.invalid`;
export const ANONYMIZED_NAME = 'Akun dihapus';

/**
 * Hak pemilik data (UU No. 27/2022 Pelindungan Data Pribadi): mendapatkan salinan data dan menghapus akun.
 *
 * Penghapusan = anonimisasi: catatan transaksi (nomor order, nominal, tanggal) tetap ada untuk pembukuan
 * & pajak, tetapi tidak lagi bisa dikaitkan dengan orangnya. Aktivitas belajar, sesi, dan akses dihapus.
 */
@Injectable()
export class PrivacyService {
  private readonly log = new Logger(PrivacyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  /** Salinan seluruh data pribadi milik user (JSON). */
  async exportData(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true, email: true, name: true, phone: true, role: true, createdAt: true, lastLoginAt: true, emailVerifiedAt: true,
        enrollments: { select: { planCode: true, tier: true, status: true, grantedAt: true, expiresAt: true, product: { select: { title: true } } } },
        lessonProgress: { select: { lastPositionSec: true, completedAt: true, updatedAt: true, lesson: { select: { title: true } } } },
        checklistProgress: { select: { doneAt: true, item: { select: { label: true } } } },
        sessions: { select: { createdAt: true, expiresAt: true, revokedAt: true, ip: true, userAgent: true }, orderBy: { createdAt: 'desc' } },
        brandProfiles: { select: { data: true, updatedAt: true, product: { select: { slug: true, title: true } } } },
        promptFavorites: { select: { createdAt: true, prompt: { select: { title: true } } } },
      },
    });
    if (!user) throw new NotFoundException('User tidak ditemukan.');
    const orders = await this.prisma.order.findMany({
      // Order tamu dengan email yang sama hanya bila email terverifikasi (memuat nama & HP pembeli)
      where: ownedOrdersWhere({ id: userId, email: user.email, emailVerified: !!user.emailVerifiedAt }),
      orderBy: { createdAt: 'desc' },
      select: {
        orderNo: true, status: true, buyerEmail: true, buyerName: true, buyerPhone: true, subtotal: true, discount: true, total: true,
        createdAt: true, paidAt: true,
        items: { select: { planCode: true, unitPrice: true, brief: true, fulfillment: true, deliveryNote: true, product: { select: { title: true } }, otherProduct: { select: { title: true, kind: true } } } },
        payments: { select: { method: true, amount: true, status: true, paidAt: true } },
      },
    });
    return {
      exportedAt: new Date(),
      ...decryptProps(user, 'phone'),
      sessions: user.sessions.map((s) => decryptProps(s, 'ip', 'userAgent')),
      orders: orders.map((o) => decryptProps(o, 'buyerPhone')),
    };
  }

  /** Hapus akun sendiri; wajib konfirmasi password. */
  async deleteOwnAccount(userId: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
    if (!user || !(await argon2.verify(user.passwordHash, password))) throw new UnauthorizedException('Password salah.');
    await this.anonymize(userId, { actorId: userId, by: 'self' });
  }

  /** Anonimkan akun beserta data pribadi di order, catatan pembayaran DOKU, dan audit log. */
  async anonymize(userId: string, ctx: { actorId: string; by: 'self' | 'admin' }) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User tidak ditemukan.');
    if (user.email === anonymizedEmail(userId)) throw new ConflictException('Akun ini sudah dihapus.');
    if (user.role === 'SUPERADMIN') {
      const others = await this.prisma.user.count({ where: { role: 'SUPERADMIN', isActive: true, id: { not: userId } } });
      if (others === 0) throw new ConflictException('Superadmin terakhir tidak bisa dihapus.');
    }
    const originalEmail = user.email;
    const lockedHash = await argon2.hash(randomBytes(32).toString('hex'));

    await this.prisma.$transaction(async (tx) => {
      const orders = await tx.order.findMany({
        where: { OR: [{ userId }, { buyerEmail: originalEmail }] },
        select: { id: true, payments: { select: { invoiceNo: true } } },
      });
      const orderIds = orders.map((o) => o.id);
      // Setiap percobaan bayar punya nomor invoice DOKU sendiri (<orderNo>, <orderNo>M1, …)
      const invoices = orders.flatMap((o) => o.payments.map((p) => p.invoiceNo));

      // Transaksi tetap ada (nominal, nomor, tanggal) tanpa identitas pembeli
      await tx.order.updateMany({ where: { id: { in: orderIds } }, data: { buyerEmail: anonymizedEmail(userId), buyerName: ANONYMIZED_NAME, buyerPhone: null } });
      await tx.payment.updateMany({ where: { orderId: { in: orderIds } }, data: { rawResponse: Prisma.DbNull, payUrl: null } });
      // Brief & catatan hasil jasa ditulis bebas dan bisa memuat data pribadi
      await tx.orderItem.updateMany({ where: { orderId: { in: orderIds } }, data: { brief: null, deliveryNote: null } });
      // Alasan refund ditulis bebas oleh admin dan bisa memuat nama pembeli
      await tx.refund.updateMany({ where: { orderId: { in: orderIds } }, data: { reason: '[dihapus: permintaan pemilik data]' } });
      if (invoices.length) {
        await tx.$executeRaw`
          UPDATE "PaymentWebhookEvent"
          SET "payload" = jsonb_build_object('redacted', true, 'invoice_number', "payload"->'order'->>'invoice_number')
          WHERE "payload"->'order'->>'invoice_number' = ANY(${invoices})`;
      }

      await tx.session.deleteMany({ where: { userId } });
      await tx.userToken.deleteMany({ where: { userId } });
      await tx.lessonProgress.deleteMany({ where: { userId } });
      // Profil brand (nama usaha, warna, dll.) & prompt favorit milik pemilik data
      await tx.brandProfile.deleteMany({ where: { userId } });
      await tx.promptFavorite.deleteMany({ where: { userId } });
      // Akun afiliasi: nama di kupon & catatan transfer bisa memuat identitas; nominal komisi tetap untuk pembukuan
      await tx.coupon.updateMany({ where: { affiliateUserId: userId }, data: { affiliateName: null } });
      await tx.affiliatePayout.updateMany({ where: { affiliateUserId: userId }, data: { note: null } });
      await tx.checklistProgress.deleteMany({ where: { userId } });
      await tx.enrollment.deleteMany({ where: { userId } });
      await tx.loginThrottle.deleteMany({ where: { key: originalEmail } });
      await tx.auditLog.updateMany({ where: { targetType: 'User', targetId: userId }, data: { meta: Prisma.DbNull } });
      // Audit refund menyalin alasan refund (bisa memuat nama pembeli)
      if (orderIds.length) {
        await tx.auditLog.updateMany({ where: { targetType: 'Order', targetId: { in: orderIds } }, data: { meta: Prisma.DbNull } });
      }

      await tx.user.update({
        where: { id: userId },
        data: { email: anonymizedEmail(userId), name: ANONYMIZED_NAME, phone: null, isActive: false, passwordHash: lockedHash, lastLoginAt: null },
      });
      await tx.auditLog.create({ data: { actorId: ctx.actorId === userId ? null : ctx.actorId, action: 'user.anonymize', targetType: 'User', targetId: userId, meta: { by: ctx.by, orders: orderIds.length } } });
    });

    this.log.log(`Akun ${userId} dianonimkan (${ctx.by})`);
    // Konfirmasi ke alamat asli; gagal kirim tidak membatalkan penghapusan
    await this.mail.send(originalEmail, accountDeleted({ brand: this.mail.brand, name: user.name }));
    return { ok: true };
  }
}
