import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import { decryptField } from '../common/field-crypto.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lineItemsFor, OrdersService, paymentInstruction } from './orders.service.js';
import { enabledPaymentMethods } from './payment-methods.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ownedOrdersWhere, type AuthUser } from '../common/decorators.js';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const ORDER_INCLUDE = {
  payments: { orderBy: { createdAt: 'asc' as const } },
  items: { include: { product: { select: { title: true } }, plan: { select: { name: true, price: true } }, otherProduct: { select: { title: true } } } },
  bundle: { select: { title: true } },
} satisfies Prisma.OrderInclude;
type LoadedOrder = Prisma.OrderGetPayload<{ include: typeof ORDER_INCLUDE }>;
/** Ganti metode hanya bila masih ada waktu yang wajar untuk membayar */
const MIN_REMAINING_MS = 2 * 60_000;

/**
 * Halaman bayar di situs kita: pembeli memilih metode, lalu diarahkan ke halaman DOKU untuk metode itu.
 * Instruksi bayar hanya bisa dibuka dengan viewToken (dari respons checkout), bukan dengan nomor order saja.
 */
@Injectable()
export class PaymentPageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly config: ConfigService,
  ) {}

  methods() {
    return enabledPaymentMethods(this.config);
  }

  async view(orderNo: string, token: string) {
    return this.page(await this.loadByToken(orderNo, token));
  }

  /** Halaman bayar untuk pembeli yang login (mis. "Lanjut bayar" di riwayat pembelian): tanpa token. */
  async viewForUser(orderNo: string, user: AuthUser) {
    return this.page(await this.loadForUser(orderNo, user));
  }

  changeMethod(orderNo: string, token: string, paymentMethod: string) {
    return this.change(() => this.loadByToken(orderNo, token), paymentMethod);
  }

  changeMethodForUser(orderNo: string, user: AuthUser, paymentMethod: string) {
    return this.change(() => this.loadForUser(orderNo, user), paymentMethod);
  }

  /**
   * Ganti metode untuk order yang belum dibayar: membuat percobaan bayar baru (invoice baru) dengan sisa waktu
   * order. Percobaan lama tetap sah sampai kedaluwarsa; bila ternyata dibayar, order tetap dipenuhi sekali.
   */
  private async change(load: () => Promise<LoadedOrder>, paymentMethod: string) {
    const method = this.orders.assertMethod(paymentMethod)!;
    const order = await load();
    const remaining = (order.expiresAt?.getTime() ?? 0) - Date.now();
    if (order.status !== 'PENDING' || remaining < MIN_REMAINING_MS) {
      throw new ConflictException('Order ini sudah tidak bisa dibayar. Silakan buat pesanan baru.');
    }
    const current = latestPending(order.payments);
    if (current?.method === method) return this.page(order); // pilihan sama: pakai halaman yang sudah ada

    const item = order.items[0];
    const payment = await this.prisma.payment.create({
      data: { orderId: order.id, invoiceNo: `${order.orderNo}M${order.payments.length}`, amount: order.total, expiresAt: order.expiresAt, method },
    });
    try {
      await this.orders.startDokuPayment(
        {
          orderNo: order.orderNo, buyerName: order.buyerName, buyerEmail: order.buyerEmail, total: order.total,
          phone: decryptField(order.buyerPhone) ?? null,
          lineItems: order.bundle
            ? lineItemsFor('Bundel', { name: order.bundle.title }, order.subtotal, order.discount, order.total)
            : item.plan
              ? lineItemsFor(item.product!.title, item.plan, item.unitPrice, order.discount, order.total)
              : lineItemsFor(item.otherProduct!.title, null, item.unitPrice, order.discount, order.total),
        },
        payment,
        Math.floor(remaining / 60_000),
      );
    } catch (e) {
      // Percobaan lama tetap berlaku; hanya percobaan baru yang gagal
      await this.prisma.payment.update({ where: { id: payment.id }, data: { status: 'FAILED' } });
      throw e;
    }
    return this.page(await load());
  }

  private find(where: Prisma.OrderWhereInput) {
    return this.prisma.order.findFirst({ where, include: ORDER_INCLUDE });
  }

  private async loadByToken(orderNo: string, token: string) {
    const order = await this.find({ orderNo });
    // Respons sama untuk order tak dikenal dan token salah: nomor order saja tidak membuka apa pun
    if (!order?.viewTokenHash || !safeEqual(order.viewTokenHash, sha256(token))) throw new NotFoundException('Pesanan tidak ditemukan.');
    return order;
  }

  /** Order milik akun, atau order tamu dengan email akun yang sudah terverifikasi; selain itu 404. */
  private async loadForUser(orderNo: string, user: AuthUser) {
    const order = await this.find({ orderNo, ...ownedOrdersWhere(user) });
    if (!order) throw new NotFoundException('Pesanan tidak ditemukan.');
    return order;
  }

  private page(order: { orderNo: string; status: string; total: number; expiresAt: Date | null; payments: Payment[] }) {
    const current = order.status === 'PENDING' ? latestPending(order.payments) : undefined;
    return { orderNo: order.orderNo, status: order.status, total: order.total, expiresAt: order.expiresAt, payment: current ? paymentInstruction(current) : null };
  }
}

type Payment = { status: string; method: string | null; payUrl: string | null; expiresAt: Date | null };
const latestPending = (payments: Payment[]) => payments.filter((p) => p.status === 'PENDING' && p.payUrl).at(-1);
const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
