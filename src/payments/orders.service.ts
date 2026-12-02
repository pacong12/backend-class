import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { AuthService } from '../auth/auth.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { frontendUrl } from '../common/urls.js';
import { MailService } from '../mail/mail.service.js';
import { accessGranted } from '../mail/templates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DokuClient } from './doku.client.js';
import type { CheckoutDto } from './payments.dto.js';
import { encryptField, encryptJson } from '../common/field-crypto.js';
import { sealedPayload } from './webhook-payload.js';
import { enabledPaymentMethods } from './payment-methods.js';

const DUE_MINUTES = 60;

/** Mis. INV20261123A1B2C3D4E5: tanpa simbol (syarat Kartu Kredit Indonesia), 21 karakter (kartu kredit maks 30). */
const newOrderNo = () => {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `INV${d}${randomBytes(5).toString('hex').toUpperCase()}`;
};

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/** Line item DOKU: total harus sama dengan nominal tagihan (diskon dilebur ke satu baris). */
/**
 * Baris tagihan untuk DOKU: jumlahnya harus sama dengan total. `price` = harga paket yang ditagihkan
 * (sudah dikurangi kredit upgrade, = OrderItem.unitPrice).
 */
export const lineItemsFor = (title: string, plan: { name: string } | null, price: number, discount: number, total: number) => {
  const name = plan ? `${title} ${plan.name}` : title;
  return discount ? [{ name: `${name} setelah diskon`, price: total, quantity: 1 }] : [{ name, price, quantity: 1 }];
};

/**
 * Harga bundel dibagi ke tiap isi (kelas atau produk lain) sebanding harga satuannya (untuk OrderItem.unitPrice,
 * invoice & refund). Sisa pembulatan masuk ke item terakhir, jadi jumlahnya selalu tepat.
 */
export function splitPrice<P extends { price: number }>(entries: P[], total: number) {
  const worth = entries.reduce((t, p) => t + p.price, 0) || 1;
  let left = total;
  return entries.map((plan, i) => {
    const unitPrice = i === entries.length - 1 ? left : Math.floor((total * plan.price) / worth);
    left -= unitPrice;
    return { plan, unitPrice };
  });
}

type OtherInfo = { id: string; slug: string | null; kind: 'LINK' | 'DOWNLOAD' | 'SERVICE'; title: string; price: number };

/** Komisi afiliasi (rupiah, dibulatkan ke bawah) dari nominal yang tidak direfund. */
const SELF_COUPON = 'Kupon ini tidak bisa dipakai oleh pemiliknya.';
const affiliateOf = (c?: { affiliateUserId: string | null; commissionPercent: number } | null) =>
  c?.affiliateUserId ? { userId: c.affiliateUserId, percent: c.commissionPercent } : undefined;
export const commissionOf = (amount: number, percent: number) => Math.floor((Math.max(amount, 0) * percent) / 100);

/** Potongan kupon untuk subtotal (persen dibulatkan ke bawah, maksimal sebesar subtotal). */
export const couponDiscount = (c: { type: 'PERCENT' | 'FIXED'; value: number }, subtotal: number) =>
  Math.min(subtotal, c.type === 'PERCENT' ? Math.floor((subtotal * c.value) / 100) : c.value);

/** Instruksi bayar untuk frontend. Saat ini selalu REDIRECT ke halaman DOKU (langsung ke metode yang dipilih). */
export function paymentInstruction(p: { method: string | null; payUrl: string | null; expiresAt: Date | null }) {
  return p.payUrl ? { type: 'REDIRECT' as const, method: p.method, url: p.payUrl, expiresAt: p.expiresAt } : null;
}

@Injectable()
export class OrdersService {
  private readonly log = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly doku: DokuClient,
    private readonly auth: AuthService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  // ───────── Harga ─────────
  /**
   * Satu-satunya tempat harga dihitung, dipakai oleh cek harga (halaman jualan) dan checkout,
   * sehingga yang ditampilkan selalu sama dengan yang ditagihkan.
   */
  async quote(dto: { productSlug: string; planCode: string; couponCode?: string }, buyerEmail?: string) {
    const product = await this.prisma.product.findUnique({ where: { slug: dto.productSlug }, include: { plans: true } });
    const plan = product?.plans.find((p) => p.code === dto.planCode && p.isActive);
    if (!product || !product.isPublished || !plan) throw new NotFoundException('Produk atau paket tidak tersedia.');
    const upgrade = buyerEmail ? await this.upgradeCredit(product, plan, buyerEmail) : null;
    const subtotal = plan.price - (upgrade?.credit ?? 0);
    const coupon = dto.couponCode ? await this.validCoupon(dto.couponCode, product.id) : null;
    if (coupon) await this.assertCouponScope(coupon, { upgrade: !!upgrade, productId: product.id, buyerEmail });
    if (coupon?.affiliateUserId && buyerEmail) {
      const self = await this.prisma.user.findUnique({ where: { email: buyerEmail.trim().toLowerCase() }, select: { id: true } });
      if (self?.id === coupon.affiliateUserId) throw new BadRequestException(SELF_COUPON);
    }
    const discount = coupon ? couponDiscount(coupon, subtotal) : 0;
    return { product, plan, upgrade, coupon, subtotal, discount, total: subtotal - discount };
  }

  /**
   * Upgrade cukup bayar selisih: pemilik paket tier lebih rendah yang masih aktif mendapat potongan sebesar
   * harga paket yang dimilikinya sekarang, tetapi tidak lebih dari yang benar-benar ia bayar untuk kelas ini
   * (kelas dari bundel dihitung bagian harganya, akses pemberian admin = 0) dan tidak lebih dari harga tujuan.
   */
  private async upgradeCredit(product: { id: string; plans: { code: string; name: string; price: number }[] }, plan: { tier: number; price: number }, email: string) {
    const current = await this.prisma.enrollment.findFirst({
      where: { productId: product.id, user: { email: email.trim().toLowerCase() }, status: 'ACTIVE', tier: { lt: plan.tier }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      orderBy: { tier: 'desc' },
      select: { planCode: true, userId: true },
    });
    const from = current && product.plans.find((p) => p.code === current.planCode);
    if (!from) return null;
    const credit = Math.min(from.price, plan.price, await this.paidFor(current.userId, product.id));
    return credit > 0 ? { fromPlan: { code: from.code, name: from.name }, credit } : null;
  }

  /**
   * Total yang sudah dibayar user untuk satu kelas dari order lunas: harga item setelah diskon kupon dibagi
   * proporsional (item bundel memakai bagian harganya). Order yang direfund tidak dihitung.
   */
  private async paidFor(userId: string, productId: string) {
    const items = await this.prisma.orderItem.findMany({
      where: { productId, order: { userId, status: 'PAID' } },
      select: { unitPrice: true, qty: true, order: { select: { subtotal: true, total: true } } },
    });
    return items.reduce((sum, i) => sum + (i.order.subtotal > 0 ? Math.round((i.unitPrice * i.qty * i.order.total) / i.order.subtotal) : 0), 0);
  }

  /**
   * Kupon UPGRADE hanya berlaku saat ada potongan upgrade; bila punya syarat bundel, hanya untuk pemilik kelas
   * yang didapat dari bundel itu (order lunas berisi kelas ini dari bundel tersebut).
   */
  private async assertCouponScope(
    c: { appliesTo: 'ANY' | 'UPGRADE'; requiresBundleId: string | null },
    ctx: { upgrade: boolean; productId: string | null; buyerEmail?: string },
  ) {
    if (c.appliesTo !== 'UPGRADE') return;
    if (!ctx.upgrade) throw new BadRequestException('Kupon ini hanya untuk upgrade paket.');
    if (c.requiresBundleId && !(ctx.productId && ctx.buyerEmail && (await this.gotFromBundle(ctx.buyerEmail, ctx.productId, c.requiresBundleId)))) {
      const b = await this.prisma.bundle.findUnique({ where: { id: c.requiresBundleId }, select: { title: true } });
      throw new BadRequestException(`Kupon ini khusus pembeli ${b?.title ?? 'paket bundel tertentu'}.`);
    }
  }

  private async gotFromBundle(email: string, productId: string, bundleId: string) {
    const n = await this.prisma.orderItem.count({
      where: { productId, order: { status: 'PAID', bundleId, user: { email: email.trim().toLowerCase() } } },
    });
    return n > 0;
  }

  /**
   * Saran kupon upgrade untuk member yang login: kupon UPGRADE aktif yang berlaku untuknya (kelas ini atau semua
   * kelas, syarat bundel terpenuhi, kuota tersisa) dengan potongan terbesar. Kode hanya diberikan ke yang berhak.
   */
  private async suggestUpgradeCoupon(productId: string, subtotal: number, buyerEmail: string) {
    const now = new Date();
    const candidates = await this.prisma.coupon.findMany({
      where: {
        appliesTo: 'UPGRADE', isActive: true,
        OR: [{ productId: null }, { productId }],
        AND: [{ OR: [{ validFrom: null }, { validFrom: { lte: now } }] }, { OR: [{ validUntil: null }, { validUntil: { gte: now } }] }],
      },
    });
    let best: { code: string; discount: number } | null = null;
    for (const c of candidates) {
      if (c.requiresBundleId && !(await this.gotFromBundle(buyerEmail, productId, c.requiresBundleId))) continue;
      if (c.maxUses !== null) {
        const used = await this.prisma.order.count({ where: { couponId: c.id, OR: [{ status: 'PAID' }, { status: 'PENDING', expiresAt: { gt: now } }] } });
        if (used >= c.maxUses) continue;
      }
      const discount = couponDiscount(c, subtotal);
      if (discount > 0 && (!best || discount > best.discount)) best = { code: c.code, discount };
    }
    return best;
  }

  /** Produk lain yang dijual langsung: aktif dan bukan LINK (400). */
  async quoteOther(dto: { otherProductSlug: string; couponCode?: string }) {
    const other = await this.prisma.otherProduct.findUnique({ where: { slug: dto.otherProductSlug } });
    if (!other || !other.isActive) throw new NotFoundException('Produk tidak tersedia.');
    if (other.kind === 'LINK') throw new BadRequestException('Produk ini tidak dijual lewat checkout.');
    const subtotal = other.price;
    const coupon = dto.couponCode ? await this.validCoupon(dto.couponCode, null) : null;
    if (coupon) await this.assertCouponScope(coupon, { upgrade: false, productId: null });
    const discount = coupon ? couponDiscount(coupon, subtotal) : 0;
    return { other, coupon, subtotal, discount, total: subtotal - discount };
  }

  /** DOWNLOAD yang sudah dimiliki tidak ditagih lagi (409); jasa boleh dibeli berulang. */
  private async assertOtherNotOwned(other: OtherInfo, email: string) {
    if (other.kind !== 'DOWNLOAD') return;
    if ((await this.ownedOthers([other], email)).size) throw new ConflictException('Email ini sudah memiliki produk tersebut.');
  }

  /** Produk DOWNLOAD yang sudah dimiliki email ini (akses aktif), dari daftar produk lain. */
  private async ownedOthers(others: OtherInfo[], email: string) {
    const digital = others.filter((o) => o.kind === 'DOWNLOAD');
    if (!digital.length) return new Set<string>();
    const rows = await this.prisma.productPurchase.findMany({
      where: { user: { email: email.trim().toLowerCase() }, status: 'ACTIVE', otherProductId: { in: digital.map((o) => o.id) } },
      select: { otherProductId: true },
    });
    return new Set(rows.map((r) => r.otherProductId));
  }

  /** Sudah punya akses aktif dengan tier setara/lebih tinggi → jangan ditawari/ditagih lagi (409). */
  private async assertNotOwned(productId: string, tier: number, email: string) {
    const existing = await this.prisma.enrollment.findFirst({
      where: { productId, user: { email: email.trim().toLowerCase() }, status: 'ACTIVE', tier: { gte: tier }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      select: { id: true },
    });
    if (existing) throw new ConflictException('Email ini sudah punya akses ke paket tersebut.');
  }

  /**
   * Paket bundel: harga tetap untuk beberapa kelas sekaligus. Hanya kupon umum (tanpa produk) yang
   * berlaku. Semua paket di dalamnya harus aktif dan kelasnya terbit.
   */
  async quoteBundle(dto: { bundleSlug: string; couponCode?: string }) {
    const bundle = await this.prisma.bundle.findUnique({
      where: { slug: dto.bundleSlug },
      include: {
        items: {
          include: {
            plan: { include: { product: { select: { id: true, slug: true, title: true, isPublished: true } } } },
            otherProduct: true,
          },
        },
      },
    });
    const valid = (i: NonNullable<typeof bundle>['items'][number]) =>
      i.plan ? i.plan.isActive && i.plan.product.isPublished : !!i.otherProduct && i.otherProduct.isActive && i.otherProduct.kind === 'DOWNLOAD';
    if (!bundle || !bundle.isActive || !bundle.items.length || !bundle.items.every(valid)) {
      throw new NotFoundException('Paket bundel tidak tersedia.');
    }
    const plans = bundle.items.flatMap((i) => (i.plan ? [i.plan] : [])).sort((a, b) => a.product.title.localeCompare(b.product.title));
    const others = bundle.items.flatMap((i) => (i.otherProduct ? [i.otherProduct] : [])).sort((a, b) => a.title.localeCompare(b.title));
    const subtotal = bundle.price;
    const coupon = dto.couponCode ? await this.validCoupon(dto.couponCode, null) : null;
    if (coupon) await this.assertCouponScope(coupon, { upgrade: false, productId: null });
    const discount = coupon ? couponDiscount(coupon, subtotal) : 0;
    return { bundle, plans, others, coupon, subtotal, discount, total: subtotal - discount };
  }

  /** Kelas di bundel yang sudah dimiliki email ini dengan tier setara/lebih tinggi */
  private async ownedInBundle(plans: { productId: string; tier: number }[], email: string) {
    const rows = await this.prisma.enrollment.findMany({
      where: {
        user: { email: email.trim().toLowerCase() }, status: 'ACTIVE', productId: { in: plans.map((p) => p.productId) },
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { productId: true, tier: true },
    });
    return new Set(plans.filter((p) => rows.some((r) => r.productId === p.productId && r.tier >= p.tier)).map((p) => p.productId));
  }

  /** Versi publik dari quote(): hanya data yang boleh dilihat calon pembeli. */
  async publicQuote(dto: { productSlug?: string; planCode?: string; bundleSlug?: string; otherProductSlug?: string; couponCode?: string }, buyerEmail?: string) {
    if (dto.bundleSlug) {
      const b = await this.quoteBundle({ bundleSlug: dto.bundleSlug, couponCode: dto.couponCode });
      const owned = buyerEmail ? await this.ownedInBundle(b.plans, buyerEmail) : new Set<string>();
      const ownedOther = buyerEmail ? await this.ownedOthers(b.others, buyerEmail) : new Set<string>();
      return {
        product: null,
        plan: null,
        bundle: {
          slug: b.bundle.slug,
          title: b.bundle.title,
          items: [
            ...b.plans.map((p) => ({
              kind: 'COURSE' as const,
              product: { slug: p.product.slug, title: p.product.title },
              plan: { code: p.code, name: p.name, tier: p.tier, price: p.price },
              /** Pembeli yang login sudah punya kelas ini (tier setara/lebih tinggi) */
              owned: owned.has(p.productId),
            })),
            ...b.others.map((o) => ({
              kind: 'OTHER' as const,
              otherProduct: { slug: o.slug, title: o.title, kind: o.kind, price: o.price },
              /** Hanya DOWNLOAD yang bisa "dimiliki"; jasa selalu bisa dibeli lagi */
              owned: ownedOther.has(o.id),
            })),
          ],
        },
        coupon: b.coupon ? { code: b.coupon.code, type: b.coupon.type, value: b.coupon.value } : null,
        upgrade: null,
        price: b.bundle.price,
        subtotal: b.subtotal,
        discount: b.discount,
        total: b.total,
        currency: 'IDR',
      };
    }
    if (dto.otherProductSlug) {
      const q = await this.quoteOther({ otherProductSlug: dto.otherProductSlug, couponCode: dto.couponCode });
      if (buyerEmail) await this.assertOtherNotOwned(q.other, buyerEmail);
      return {
        bundle: null, product: null, plan: null,
        otherProduct: { slug: q.other.slug, title: q.other.title, kind: q.other.kind },
        coupon: q.coupon ? { code: q.coupon.code, type: q.coupon.type, value: q.coupon.value } : null,
        upgrade: null,
        price: q.other.price,
        subtotal: q.subtotal,
        discount: q.discount,
        total: q.total,
        currency: 'IDR',
      };
    }
    const q = await this.quote(dto as { productSlug: string; planCode: string; couponCode?: string }, buyerEmail);
    if (buyerEmail) await this.assertNotOwned(q.product.id, q.plan.tier, buyerEmail);
    return {
      bundle: null,
      product: { slug: q.product.slug, title: q.product.title },
      plan: { code: q.plan.code, name: q.plan.name, tier: q.plan.tier },
      coupon: q.coupon ? { code: q.coupon.code, type: q.coupon.type, value: q.coupon.value } : null,
      /** Hanya untuk pembeli yang login: paket yang sudah dimiliki dan potongannya */
      upgrade: q.upgrade,
      /** Kupon upgrade yang berlaku untuk member ini (belum dipakai); null bila tidak ada atau kupon sudah diisi */
      upgradeCoupon: q.upgrade && !q.coupon && buyerEmail ? await this.suggestUpgradeCoupon(q.product.id, q.subtotal, buyerEmail) : null,
      price: q.plan.price,
      subtotal: q.subtotal,
      discount: q.discount,
      total: q.total,
      currency: 'IDR',
    };
  }

  // ───────── Checkout ─────────
  async checkout(dto: CheckoutDto) {
    const email = dto.buyerEmail.trim().toLowerCase();
    const method = this.assertMethod(dto.paymentMethod);

    if (dto.bundleSlug) {
      const b = await this.quoteBundle({ bundleSlug: dto.bundleSlug, couponCode: dto.couponCode });
      const owned = await this.ownedInBundle(b.plans, email);
      const ownedOther = await this.ownedOthers(b.others, email);
      // Jasa tidak pernah "dimiliki": bundel berisi jasa selalu bisa dibeli
      if (owned.size === b.plans.length && b.others.every((o) => ownedOther.has(o.id))) {
        throw new ConflictException('Email ini sudah punya semua isi bundel ini.');
      }
      const parts = [
        ...b.plans.map((plan) => ({ price: plan.price, plan, other: null as OtherInfo | null })),
        ...b.others.map((other) => ({ price: other.price, plan: null, other })),
      ];
      return this.placeOrder(dto, email, method, {
        subtotal: b.subtotal, discount: b.discount, total: b.total, couponId: b.coupon?.id, bundleId: b.bundle.id, affiliate: affiliateOf(b.coupon),
        items: splitPrice(parts, b.subtotal).map(({ plan: part, unitPrice }) =>
          part.plan
            ? { productId: part.plan.productId, planId: part.plan.id, planCode: part.plan.code, tier: part.plan.tier, unitPrice }
            : { otherProductId: part.other!.id, unitPrice }),
        lineItems: lineItemsFor('Bundel', { name: b.bundle.title }, b.subtotal, b.discount, b.total),
      });
    }

    if (dto.otherProductSlug) {
      const q = await this.quoteOther({ otherProductSlug: dto.otherProductSlug, couponCode: dto.couponCode });
      await this.assertOtherNotOwned(q.other, email);
      // Jasa: permintaan pembeli wajib (dikerjakan admin manual); produk lain mengabaikannya
      const brief = q.other.kind === 'SERVICE' ? dto.brief?.trim() : undefined;
      if (q.other.kind === 'SERVICE' && !brief) throw new BadRequestException('Tuliskan kebutuhanmu (brief) untuk pesanan jasa.');
      return this.placeOrder(dto, email, method, {
        subtotal: q.subtotal, discount: q.discount, total: q.total, couponId: q.coupon?.id, affiliate: affiliateOf(q.coupon),
        items: [{ otherProductId: q.other.id, unitPrice: q.subtotal, ...(brief ? { brief, fulfillment: 'NEW' as const } : {}) }],
        lineItems: lineItemsFor(q.other.title, null, q.subtotal, q.discount, q.total),
      });
    }

    const { product, plan, coupon, subtotal, discount, total } = await this.quote(dto, email);

    await this.assertNotOwned(product.id, plan.tier, email);

    return this.placeOrder(dto, email, method, {
      subtotal, discount, total, couponId: coupon?.id, affiliate: affiliateOf(coupon),
      items: [{ productId: product.id, planId: plan.id, planCode: plan.code, tier: plan.tier, unitPrice: subtotal }],
      lineItems: lineItemsFor(product.title, plan, subtotal, discount, total),
    });
  }

  /** Buat order + mulai pembayaran (DOKU), atau langsung penuhi bila total 0. */
  private async placeOrder(
    dto: CheckoutDto,
    email: string,
    method: string | undefined,
    o: {
      subtotal: number; discount: number; total: number; couponId?: string; bundleId?: string;
      affiliate?: { userId: string; percent: number };
      items: ({ productId: string; planId: string; planCode: string; tier: number; unitPrice: number } | { otherProductId: string; unitPrice: number; brief?: string; fulfillment?: 'NEW' })[];
      lineItems: { name: string; price: number; quantity: number }[];
    },
  ) {
    const { subtotal, discount, total } = o;
    const orderNo = newOrderNo();
    const expiresAt = new Date(Date.now() + DUE_MINUTES * 60_000);
    // Rahasia halaman bayar: membuka instruksi bayar / ganti metode tanpa login (hanya hash yang disimpan)
    const viewToken = randomBytes(24).toString('base64url');
    const user = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (user && o.affiliate?.userId === user.id) throw new BadRequestException(SELF_COUPON);

    const order = await this.prisma.order.create({
      data: {
        orderNo, userId: user?.id, buyerEmail: email, buyerName: dto.buyerName.trim(), buyerPhone: encryptField(dto.buyerPhone),
        subtotal, discount, total, couponId: o.couponId, bundleId: o.bundleId, affiliateUserId: o.affiliate?.userId, affiliatePercent: o.affiliate?.percent, expiresAt, viewTokenHash: sha256(viewToken),
        items: { create: o.items },
        payments: { create: { invoiceNo: orderNo, amount: total, expiresAt, method } },
      },
      include: { payments: true },
    });
    const payment = order.payments[0];

    // Gratis (mis. kupon 100%) → langsung dipenuhi tanpa DOKU
    if (total === 0) {
      await this.fulfill(order.id, { method: 'FREE' });
      return { orderNo, status: 'PAID' as const, total, expiresAt, viewToken, payUrl: null, payment: null };
    }

    try {
      const paid = await this.startDokuPayment(
        { ...order, phone: dto.buyerPhone ?? null, lineItems: o.lineItems },
        { ...payment, method: method ?? null },
        DUE_MINUTES,
      );
      return { orderNo, status: 'PENDING' as const, total, expiresAt, viewToken, payUrl: paid.payUrl, payment: paymentInstruction(paid) };
    } catch (e) {
      await this.prisma.$transaction([
        this.prisma.payment.update({ where: { id: payment.id }, data: { status: 'FAILED' } }),
        this.prisma.order.update({ where: { id: order.id }, data: { status: 'FAILED' } }),
      ]);
      throw e;
    }
  }

  /** Kode metode harus salah satu yang ditawarkan (GET /api/payment-methods); kosong = pilih di halaman DOKU. */
  assertMethod(code?: string) {
    if (!code) return undefined;
    if (!enabledPaymentMethods(this.config).some((m) => m.code === code)) {
      throw new BadRequestException('Metode bayar tidak tersedia. Pilih dari daftar metode bayar.');
    }
    return code;
  }

  /** Membuat halaman bayar DOKU untuk satu Payment (metode yang dipilih saja, atau semua metode). */
  async startDokuPayment(
    order: { orderNo: string; buyerName: string; buyerEmail: string; total: number; phone: string | null; lineItems: { name: string; price: number; quantity: number }[] },
    payment: { id: string; invoiceNo: string; method: string | null; expiresAt: Date | null },
    dueMinutes: number,
  ) {
    const res = await this.doku.createCheckout({
      invoiceNumber: payment.invoiceNo,
      amount: order.total,
      dueMinutes,
      callbackUrl: `${this.config.get<string>('CHECKOUT_RETURN_URL')?.trim() || frontendUrl(this.config)}?order=${order.orderNo}`,
      notificationUrl: this.notificationUrl(),
      customer: { name: order.buyerName, email: order.buyerEmail, phone: order.phone },
      lineItems: order.lineItems,
      methods: payment.method ? [payment.method] : undefined,
    });
    return this.prisma.payment.update({
      where: { id: payment.id },
      data: { payUrl: res.url, providerRef: res.tokenId, rawResponse: encryptJson(res.raw) },
    });
  }

  /** Hanya dikirim bila APP_URL publik (https); DOKU menolak URL notifikasi yang tidak bisa dijangkau. */
  private notificationUrl() {
    const base = this.config.get<string>('APP_URL') ?? '';
    return base.startsWith('https://') ? `${base.replace(/\/$/, '')}/api/payments/doku/notify` : undefined;
  }

  private async validCoupon(code: string, productId: string | null) {
    const c = await this.prisma.coupon.findUnique({ where: { code: code.trim().toUpperCase() } });
    const now = new Date();
    if (
      !c || !c.isActive ||
      (c.productId && c.productId !== productId) ||
      (c.validFrom && c.validFrom > now) ||
      (c.validUntil && c.validUntil < now)
    ) {
      throw new BadRequestException('Kupon tidak berlaku.');
    }
    if (c.maxUses !== null) {
      // Pemakaian dihitung dari order, bukan disimpan sebagai angka: order lunas + order yang masih menunggu
      // bayar (agar kuota tidak terlampaui). Order yang di-refund, kedaluwarsa, atau gagal otomatis tidak dihitung.
      const used = await this.prisma.order.count({
        where: { couponId: c.id, OR: [{ status: 'PAID' }, { status: 'PENDING', expiresAt: { gt: now } }] },
      });
      if (used >= c.maxUses) throw new BadRequestException('Kuota kupon sudah habis.');
    }
    return c;
  }

  /** Status untuk halaman "terima kasih" setelah redirect DOKU. Akses tetap hanya dari notifikasi. */
  async publicStatus(orderNo: string) {
    const o = await this.prisma.order.findUnique({ where: { orderNo }, select: { orderNo: true, status: true, total: true } });
    if (!o) throw new NotFoundException();
    return o;
  }

  // ───────── Notifikasi DOKU ─────────
  async handleNotification(eventKey: string, payload: any, signatureValid: boolean) {
    // Catat semua notifikasi; unique (provider, eventKey) mendeteksi notifikasi ganda
    try {
      await this.prisma.paymentWebhookEvent.create({ data: { provider: 'DOKU', eventKey, payload: sealedPayload(payload), signatureValid } });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      // Sudah pernah tercatat. Bila percobaan sebelumnya gagal di tengah proses (processedAt kosong),
      // proses ulang — kalau dibuang sebagai duplikat, pembayaran sah tidak pernah memberi akses.
      // Aman diulang: fulfill() hanya mengklaim order sekali.
      const prev = await this.prisma.paymentWebhookEvent.findUnique({ where: { provider_eventKey: { provider: 'DOKU', eventKey } } });
      if (prev?.processedAt || !prev?.signatureValid) return { duplicate: true };
    }
    if (!signatureValid) return { ignored: 'signature' };

    const invoice = payload?.order?.invoice_number;
    const amount = Number(payload?.order?.amount);
    const status = String(payload?.transaction?.status ?? '').toUpperCase();
    const payment = invoice ? await this.prisma.payment.findUnique({ where: { invoiceNo: invoice } }) : null;
    let result: object;

    if (!payment) {
      this.log.warn(`Notifikasi DOKU untuk invoice tak dikenal: ${invoice}`);
      result = { ignored: 'unknown-invoice' };
    } else if (amount !== payment.amount) {
      this.log.error(`Nominal tidak cocok untuk ${invoice}: notifikasi ${amount}, tagihan ${payment.amount}`);
      result = { ignored: 'amount-mismatch' };
    } else if (status === 'SUCCESS') {
      // false = order sudah dipenuhi sebelumnya (notifikasi berulang dengan Request-Id lain)
      result = { fulfilled: await this.fulfill(payment.orderId, { method: payload?.channel?.id ?? payload?.service?.id, raw: payload, invoiceNo: payment.invoiceNo }) };
    } else if (status === 'EXPIRED') {
      await this.markExpired(payment.orderId);
      result = { status };
    } else {
      // FAILED sengaja diabaikan: di DOKU Checkout pembeli masih bisa mencoba metode bayar lain
      // (https://developers.doku.com/get-started-with-doku-api/notification/best-practice).
      // PENDING/TIMEOUT/REDIRECT belum final; REFUNDED/VOIDED dicatat saja, refund diproses lewat admin.
      result = { ignored: `status-${status || 'kosong'}` };
    }
    await this.prisma.paymentWebhookEvent.update({
      where: { provider_eventKey: { provider: 'DOKU', eventKey } },
      data: { processedAt: new Date() },
    });
    return result;
  }

  /** Cek status langsung ke DOKU (untuk admin, bila notifikasi tidak sampai). */
  async reconcile(orderId: string) {
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { payments: { orderBy: { createdAt: 'desc' } } } });
    if (!order.payments.length) throw new NotFoundException('Order tanpa pembayaran.');
    // Pembeli bisa mengganti metode: cek setiap percobaan yang punya halaman bayar (terbaru dulu)
    const attempts: { invoiceNo: string; method: string | null; status: string; dokuStatus: string }[] = [];
    for (const payment of order.payments.filter((p) => p.payUrl)) {
      let dokuStatus: string;
      try {
        const res = await this.doku.checkStatus(payment.invoiceNo);
        dokuStatus = String(res?.transaction?.status ?? '').toUpperCase() || 'UNKNOWN';
        // Yang lunas memenuhi order (idempoten: order yang sudah PAID tidak diproses ulang)
        if (dokuStatus === 'SUCCESS' && Number(res?.order?.amount) === payment.amount) {
          await this.fulfill(order.id, { method: res?.channel?.id, raw: res, invoiceNo: payment.invoiceNo });
        }
      } catch (e) {
        if (!(e instanceof NotFoundException)) throw e;
        dokuStatus = 'NOT_FOUND'; // invoice tidak dikenal DOKU
      }
      attempts.push({ invoiceNo: payment.invoiceNo, method: payment.method, status: payment.status, dokuStatus });
    }
    // Order ditutup hanya bila semua percobaan sudah kedaluwarsa di DOKU
    if (attempts.length && attempts.every((a) => a.dokuStatus === 'EXPIRED')) await this.markExpired(order.id);
    // Status yang menentukan hasil: percobaan yang lunas, kalau tidak ada maka percobaan terbaru
    const decisive = attempts.find((a) => a.dokuStatus === 'SUCCESS') ?? attempts[0];
    return {
      dokuStatus: decisive?.dokuStatus ?? null,
      attempts,
      order: await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { orderNo: true, status: true } }),
    };
  }

  // ───────── Pemenuhan order ─────────
  /**
   * Idempoten: order hanya diklaim sekali menjadi PAID (conditional update), sehingga notifikasi ganda /
   * rekonsiliasi bersamaan tidak memberi akses dua kali. Order EXPIRED/FAILED ikut diklaim: bila DOKU
   * melaporkan SUCCESS, uangnya sudah diterima dan pembeli tetap berhak atas aksesnya.
   */
  async fulfill(orderId: string, info: { method?: string; raw?: unknown; invoiceNo?: string }) {
    const outcome = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const claimed = await tx.order.updateMany({
        where: { id: orderId, status: { in: ['PENDING', 'EXPIRED', 'FAILED'] } },
        data: { status: 'PAID', paidAt: now },
      });
      if (claimed.count === 0) return null;

      const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: { include: { product: true, plan: true, otherProduct: true } } } });
      const paidData = { status: 'SUCCESS' as const, paidAt: now, method: info.method, ...(info.raw ? { rawResponse: encryptJson(info.raw) } : {}) };
      if (info.invoiceNo) {
        // Hanya invoice yang benar-benar dibayar yang lunas; percobaan lain (pembeli ganti metode) ditutup
        await tx.payment.update({ where: { invoiceNo: info.invoiceNo }, data: paidData });
        await tx.payment.updateMany({ where: { orderId, status: 'PENDING', invoiceNo: { not: info.invoiceNo } }, data: { status: 'EXPIRED' } });
      } else {
        await tx.payment.updateMany({ where: { orderId, status: { not: 'SUCCESS' } }, data: paidData });
      }

      let user = await tx.user.findUnique({ where: { email: order.buyerEmail } });
      let isNewUser = false;
      if (!user) {
        // Password acak yang tidak diketahui siapa pun; pembeli mengatur sendiri lewat tautan email.
        // upsert (INSERT … ON CONFLICT) supaya dua pembayaran bersamaan dari email baru tidak bentrok;
        // hanya yang benar-benar membuat akun (hash-nya tersimpan) yang mengirim tautan atur password.
        const passwordHash = await argon2.hash(randomBytes(32).toString('hex'));
        user = await tx.user.upsert({
          where: { email: order.buyerEmail },
          create: { email: order.buyerEmail, name: order.buyerName, phone: encryptField(order.buyerPhone), passwordHash },
          update: {},
        });
        isNewUser = user.passwordHash === passwordHash;
      } else if (!user.emailVerifiedAt) {
        // Akun daftar-sendiri yang emailnya belum terbukti: siapa pun bisa mendaftar memakai email orang
        // lain. Supaya akses yang dibayar pemilik email tidak jatuh ke pendaftar itu, password diganti acak,
        // semua sesi dicabut, dan tautan atur password dikirim ke email tersebut (seperti akun baru).
        user = await tx.user.update({ where: { id: user.id }, data: { passwordHash: await argon2.hash(randomBytes(32).toString('hex')), credentialsChangedAt: now } });
        await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: now } });
        isNewUser = true;
      }
      if (!order.userId) await tx.order.update({ where: { id: orderId }, data: { userId: user.id } });
      // Komisi dari persen yang dibekukan saat order dibuat; pembeli = afiliasinya sendiri tidak berkomisi
      if (order.affiliateUserId && typeof order.affiliatePercent === 'number') {
        const commission = user.id === order.affiliateUserId ? 0 : commissionOf(order.total, order.affiliatePercent);
        await tx.order.update({ where: { id: orderId }, data: { affiliateCommission: commission } });
      }

      for (const item of order.items) {
        if (item.otherProductId) {
          // Jasa dilacak lewat item order (status pengerjaan), bukan kepemilikan; boleh dibeli berulang
          if (item.otherProduct?.kind === 'SERVICE') continue;
          // Download: kepemilikan baru atau dipulihkan (beli ulang setelah refund)
          await tx.productPurchase.upsert({
            where: { userId_otherProductId: { userId: user.id, otherProductId: item.otherProductId } },
            create: { userId: user.id, otherProductId: item.otherProductId, orderId },
            update: { status: 'ACTIVE', orderId },
          });
          continue;
        }
        if (!item.productId || !item.planCode || item.tier === null) continue;
        const current = await tx.enrollment.findUnique({ where: { userId_productId: { userId: user.id, productId: item.productId } } });
        const keepHigher = current?.status === 'ACTIVE' && current.tier > item.tier;
        await tx.enrollment.upsert({
          where: { userId_productId: { userId: user.id, productId: item.productId } },
          create: { userId: user.id, productId: item.productId, planCode: item.planCode, tier: item.tier, orderId },
          update: keepHigher ? {} : { planCode: item.planCode, tier: item.tier, status: 'ACTIVE', expiresAt: null, orderId, grantedAt: now },
        });
      }
      await tx.auditLog.create({ data: { action: 'order.paid', targetType: 'Order', targetId: orderId, meta: { method: info.method ?? null } } });
      return { user, isNewUser, order };
    });
    if (!outcome) return false;

    const { user, isNewUser, order } = outcome;
    const appUrl = frontendUrl(this.config);
    const setPasswordUrl = isNewUser ? `${appUrl}/atur-password?token=${await this.auth.createPasswordToken(user.id, 72)}` : undefined;
    await this.mail.send(user.email, accessGranted({
      brand: this.mail.brand,
      name: user.name,
      receipt: {
        orderNo: order.orderNo,
        items: order.items.map((i) =>
          i.otherProduct
            ? { title: i.otherProduct.title, kind: i.otherProduct.kind === 'SERVICE' ? ('SERVICE' as const) : ('DOWNLOAD' as const), price: i.unitPrice * i.qty }
            : { title: i.product!.title, plan: i.plan!.name, price: i.unitPrice * i.qty }),
        subtotal: order.subtotal,
        discount: order.discount,
        total: order.total,
        method: info.method ?? null,
        paidAt: order.paidAt ?? new Date(),
        timeZone: this.config.get<string>('APP_TIMEZONE')?.trim() || 'Asia/Jakarta',
      },
      setPasswordUrl,
      loginUrl: `${appUrl}/masuk`,
      productsUrl: `${appUrl}/produk-saya`,
    }));
    return true;
  }

  /**
   * Tutup order PENDING yang sudah lewat batas bayar + jeda. Jeda memberi waktu bagi pembeli yang
   * membayar di menit terakhir. Bila notifikasi SUCCESS datang setelahnya, fulfill() tetap memberi akses.
   */
  async expireStaleOrders(graceMinutes = 15, batch = 500) {
    const cutoff = new Date(Date.now() - graceMinutes * 60_000);
    const stale = await this.prisma.order.findMany({
      where: { status: 'PENDING', expiresAt: { lt: cutoff } },
      select: { id: true },
      take: batch,
    });
    if (!stale.length) return 0;
    const ids = stale.map((o) => o.id);
    const [orders] = await this.prisma.$transaction([
      // status ikut dicek lagi: order yang baru saja dibayar tidak ikut tertutup
      this.prisma.order.updateMany({ where: { id: { in: ids }, status: 'PENDING' }, data: { status: 'EXPIRED' } }),
      this.prisma.payment.updateMany({ where: { orderId: { in: ids }, status: 'PENDING' }, data: { status: 'EXPIRED' } }),
    ]);
    return orders.count;
  }

  private async markExpired(orderId: string) {
    await this.prisma.$transaction([
      this.prisma.order.updateMany({ where: { id: orderId, status: 'PENDING' }, data: { status: 'EXPIRED' } }),
      this.prisma.payment.updateMany({ where: { orderId, status: 'PENDING' }, data: { status: 'EXPIRED' } }),
    ]);
  }

  /** Refund dicatat di sini; pengembalian dana sendiri dilakukan di dashboard DOKU. */
  /**
   * Catat refund (alasan wajib, nominal default = total; bisa sebagian) dan sesuaikan akses.
   * Pengembalian dana sendiri dilakukan di dashboard DOKU.
   */
  async refund(orderId: string, actorId: string, dto: { reason: string; amount?: number }) {
    const changed = await this.prisma.$transaction(async (tx) => {
      const r = await tx.order.updateMany({ where: { id: orderId, status: 'PAID' }, data: { status: 'REFUNDED' } });
      if (r.count === 0) return false;
      const { total, affiliatePercent } = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { total: true, affiliatePercent: true } });
      const amount = dto.amount ?? total;
      if (amount > total) throw new BadRequestException(`Nominal refund melebihi total order (${total}).`);
      await tx.refund.create({ data: { orderId, amount, reason: dto.reason.trim(), actorId } });
      // Komisi afiliasi hanya dari uang yang tidak dikembalikan (refund penuh → 0)
      if (typeof affiliatePercent === 'number') {
        await tx.order.update({ where: { id: orderId }, data: { affiliateCommission: commissionOf(total - amount, affiliatePercent) } });
      }
      // Akses yang berasal dari order ini: kembali ke paket tertinggi dari order lunas lain untuk kelas
      // yang sama (mis. refund upgrade Pro → kembali ke Dasar yang sudah dibayar); bila tidak ada, dicabut.
      const enrollments = await tx.enrollment.findMany({ where: { orderId }, select: { id: true, userId: true, productId: true } });
      for (const e of enrollments) {
        const previous = await tx.orderItem.findFirst({
          where: { productId: e.productId, orderId: { not: orderId }, order: { userId: e.userId, status: 'PAID' } },
          orderBy: [{ tier: 'desc' }, { order: { paidAt: 'desc' } }],
          select: { orderId: true, planCode: true, tier: true },
        });
        await tx.enrollment.update({
          where: { id: e.id },
          data: previous?.planCode && previous.tier !== null
            ? { status: 'ACTIVE', planCode: previous.planCode, tier: previous.tier, orderId: previous.orderId }
            : { status: 'REVOKED' },
        });
      }
      // Produk lain dari order ini: kembali ke order lunas lain berisi produk sama (mis. jasa dibeli dua kali); bila tidak ada, dicabut
      const purchases = await tx.productPurchase.findMany({ where: { orderId }, select: { id: true, userId: true, otherProductId: true } });
      for (const pu of purchases) {
        const previous = await tx.orderItem.findFirst({
          where: { otherProductId: pu.otherProductId, orderId: { not: orderId }, order: { userId: pu.userId, status: 'PAID' } },
          orderBy: { order: { paidAt: 'desc' } },
          select: { orderId: true },
        });
        await tx.productPurchase.update({ where: { id: pu.id }, data: previous ? { status: 'ACTIVE', orderId: previous.orderId } : { status: 'REVOKED' } });
      }
      await tx.auditLog.create({ data: { actorId, action: 'order.refund', targetType: 'Order', targetId: orderId, meta: { amount, reason: dto.reason.trim() } } });
      return true;
    });
    if (!changed) throw new ConflictException('Hanya order berstatus PAID yang bisa direfund.');
    return { ok: true };
  }
}
