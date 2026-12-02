import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ownedOrdersWhere, type AuthUser } from '../common/decorators.js';
import { decryptField } from '../common/field-crypto.js';
import type { Prisma } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ANONYMIZED_NAME } from '../privacy/privacy.service.js';

const INVOICE_INCLUDE = {
  items: { select: { planCode: true, tier: true, qty: true, unitPrice: true, product: { select: { title: true } }, plan: { select: { name: true } }, otherProduct: { select: { title: true, kind: true } } } },
  payments: { where: { status: 'SUCCESS' as const }, orderBy: { paidAt: 'desc' as const }, take: 1, select: { method: true, paidAt: true, invoiceNo: true } },
  coupon: { select: { code: true } },
  refund: { select: { amount: true, reason: true, createdAt: true } },
} satisfies Prisma.OrderInclude;
type InvoiceOrder = Prisma.OrderGetPayload<{ include: typeof INVOICE_INCLUDE }>;

/**
 * Data invoice untuk order lunas (PAID/REFUNDED). Frontend merender halaman siap cetak ("Unduh PDF" lewat
 * cetak browser). Tanpa id internal maupun data mentah DOKU. Nomor invoice = nomor order (unik & tetap).
 */
@Injectable()
export class InvoiceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
  ) {}

  /** Pembeli: order milik akun, atau order tamu dengan email akun yang sudah terverifikasi. */
  async forBuyer(user: AuthUser, orderNo: string) {
    const order = await this.prisma.order.findFirst({ where: { orderNo, ...ownedOrdersWhere(user) }, include: INVOICE_INCLUDE });
    if (!order) throw new NotFoundException('Pesanan tidak ditemukan.');
    return this.build(order, { admin: false });
  }

  async forAdmin(orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, include: INVOICE_INCLUDE });
    if (!order) throw new NotFoundException('Order tidak ditemukan.');
    return this.build(order, { admin: true });
  }

  /** Penjual dari INVOICE_SELLER_*; nama selalu ada (bawaan: nama brand) supaya halaman tetap bisa dirender. */
  private seller() {
    const v = (k: string) => this.config.get<string>(k)?.trim() || null;
    return {
      name: v('INVOICE_SELLER_NAME') ?? this.mail.brand,
      address: v('INVOICE_SELLER_ADDRESS'),
      email: v('INVOICE_SELLER_EMAIL'),
      phone: v('INVOICE_SELLER_PHONE'),
      taxId: v('INVOICE_SELLER_TAX_ID'),
    };
  }

  private build(o: InvoiceOrder, { admin }: { admin: boolean }) {
    if (o.status !== 'PAID' && o.status !== 'REFUNDED') {
      throw new ConflictException('Invoice hanya tersedia untuk pesanan yang sudah dibayar.');
    }
    // Pembeli yang menghapus akunnya (UU PDP): identitas tidak ditampilkan lagi
    const anonymized = o.buyerName === ANONYMIZED_NAME;
    const paid = o.payments[0];
    return {
      invoiceNo: o.orderNo,
      orderNo: o.orderNo,
      issuedAt: o.paidAt,
      status: o.status,
      seller: this.seller(),
      buyer: anonymized
        ? { name: ANONYMIZED_NAME, email: null, phone: null }
        : { name: o.buyerName, email: o.buyerEmail, phone: decryptField(o.buyerPhone) ?? null },
      items: o.items.map((i) => ({ kind: i.otherProduct ? ('OTHER' as const) : ('COURSE' as const), title: i.product?.title ?? i.otherProduct?.title ?? '', planName: i.plan?.name ?? (i.otherProduct?.kind === 'SERVICE' ? 'Jasa' : 'Unduhan'), tier: i.tier, qty: i.qty, unitPrice: i.unitPrice, amount: i.unitPrice * i.qty })),
      subtotal: o.subtotal,
      discount: o.discount,
      coupon: o.coupon ? { code: o.coupon.code } : null,
      total: o.total,
      currency: o.currency,
      payment: paid ? { method: paid.method, paidAt: paid.paidAt, invoiceNo: paid.invoiceNo } : null,
      refund: o.refund ? { amount: o.refund.amount, createdAt: o.refund.createdAt, ...(admin ? { reason: o.refund.reason } : {}) } : null,
    };
  }
}
