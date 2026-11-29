import { Body, Controller, Get, HttpCode, Logger, Param, ParseUUIDPipe, Post, Query, Req, UnauthorizedException, type RawBodyRequest } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser, Public, Roles, type AuthUser } from '../common/decorators.js';
import { DokuClient } from './doku.client.js';
import { OrdersService } from './orders.service.js';
import { CacheControl, PUBLIC_SHORT } from '../common/cache-control.js';
import { PaymentPageService } from './payment-page.service.js';
import { ChangePaymentMethodDto, CheckoutDto, PaymentMethodDto, QuoteDto, RefundDto, ViewTokenQuery } from './payments.dto.js';
import { InvoiceService } from './invoice.service.js';

export const DOKU_NOTIFY_PATH = '/api/payments/doku/notify';

@ApiTags('Checkout & pembayaran')
@ApiBearerAuth()
@Controller()
export class PaymentsController {
  private readonly log = new Logger(PaymentsController.name);

  constructor(
    private readonly orders: OrdersService,
    private readonly paymentPage: PaymentPageService,
    private readonly invoices: InvoiceService,
    private readonly doku: DokuClient,
  ) {}

  /** Cek harga & kupon sebelum bayar. Tidak membuat order. */
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(200)
  @Post('checkout/quote')
  quote(@Body() dto: QuoteDto, @Req() req: { user?: AuthUser }) {
    // Pembeli yang login melihat harga upgrade (selisih); anonim melihat harga penuh
    return this.orders.publicQuote(dto, req.user?.email);
  }

  /** Buat order & dapatkan payUrl DOKU. Kupon 100% → langsung PAID tanpa DOKU. 409 bila sudah punya akses */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('checkout')
  checkout(@Body() dto: CheckoutDto) {
    return this.orders.checkout(dto);
  }

  /** Metode bayar untuk pilihan di halaman checkout (code dikirim sebagai `paymentMethod` saat checkout) */
  @Public()
  @CacheControl(PUBLIC_SHORT)
  @Get('payment-methods')
  paymentMethods() {
    return this.paymentPage.methods();
  }

  /** Halaman bayar: status & instruksi bayar terkini. Butuh viewToken dari respons checkout. */
  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('orders/:orderNo/payment')
  payment(@Param('orderNo') orderNo: string, @Query() q: ViewTokenQuery) {
    return this.paymentPage.view(orderNo, q.token);
  }

  /** Ganti metode bayar untuk order yang belum dibayar (membuat halaman bayar DOKU baru untuk metode itu) */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('orders/:orderNo/payment')
  changePaymentMethod(@Param('orderNo') orderNo: string, @Body() dto: ChangePaymentMethodDto) {
    return this.paymentPage.changeMethod(orderNo, dto.token, dto.paymentMethod);
  }

  /** Invoice pesanan lunas (PAID/REFUNDED) milik pembeli; frontend merender halaman siap cetak */
  @Get('auth/me/orders/:orderNo/invoice')
  myInvoice(@CurrentUser() u: AuthUser, @Param('orderNo') orderNo: string) {
    return this.invoices.forBuyer(u, orderNo);
  }

  /** Admin: invoice order mana pun (termasuk pembeli yang sudah dianonimkan) */
  @Roles('SUPERADMIN')
  @Get('admin/orders/:id/invoice')
  adminInvoice(@Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.forAdmin(id);
  }

  /** Halaman bayar untuk pembeli yang login ("Lanjut bayar" di riwayat pembelian): tanpa token */
  @Get('auth/me/orders/:orderNo/payment')
  myPayment(@CurrentUser() u: AuthUser, @Param('orderNo') orderNo: string) {
    return this.paymentPage.viewForUser(orderNo, u);
  }

  /** Ganti metode bayar untuk order milik pembeli yang login */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('auth/me/orders/:orderNo/payment')
  changeMyPaymentMethod(@CurrentUser() u: AuthUser, @Param('orderNo') orderNo: string, @Body() dto: PaymentMethodDto) {
    return this.paymentPage.changeMethodForUser(orderNo, u, dto.paymentMethod);
  }

  /** Status order untuk halaman terima kasih setelah kembali dari DOKU */
  @Public()
  @Get('orders/:orderNo/status')
  status(@Param('orderNo') orderNo: string) {
    return this.orders.publicStatus(orderNo);
  }

  /**
   * URL notifikasi yang didaftarkan di Back Office DOKU: <APP_URL>/api/payments/doku/notify
   * 200 = diterima (termasuk yang sengaja diabaikan); 401 = signature salah; 5xx = gagal diproses.
   * DOKU mengulang notifikasi yang tidak dijawab 2xx.
   */
  @Public()
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @HttpCode(200)
  @Post('payments/doku/notify')
  async notify(@Req() req: RawBodyRequest<Request>) {
    const raw = req.rawBody ?? Buffer.from('');
    const h = req.headers;
    const valid = this.doku.verifyNotification(
      {
        clientId: h['client-id'] as string,
        requestId: h['request-id'] as string,
        timestamp: h['request-timestamp'] as string,
        signature: h['signature'] as string,
      },
      DOKU_NOTIFY_PATH,
      raw,
    );
    if (!valid) this.log.warn(`Notifikasi DOKU dengan signature tidak valid (request-id ${String(h['request-id'])})`);
    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      payload = { unparsable: raw.toString('utf8').slice(0, 2000) };
    }
    const key = (h['request-id'] as string) || `no-id-${Date.now()}`;
    const result = await this.orders.handleNotification(valid ? key : `invalid:${key}`, payload, valid);
    if (!valid) throw new UnauthorizedException('Signature notifikasi tidak valid.');
    return result;
  }

  /** Admin: cek status langsung ke DOKU bila notifikasi tidak sampai */
  @Roles('SUPERADMIN')
  @HttpCode(200)
  @Post('admin/orders/:id/reconcile')
  reconcile(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.reconcile(id);
  }

  /** Admin: catat refund `{ reason, amount? }` (default penuh), order → REFUNDED, akses disesuaikan. Dana dikembalikan di dashboard DOKU */
  @Roles('SUPERADMIN')
  @HttpCode(200)
  @Post('admin/orders/:id/refund')
  refund(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RefundDto) {
    return this.orders.refund(id, u.id, dto);
  }
}
