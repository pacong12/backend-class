import { Body, Controller, Get, HttpCode, Logger, Param, ParseUUIDPipe, Post, Req, type RawBodyRequest } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser, Public, Roles, type AuthUser } from '../common/decorators.js';
import { DokuClient } from './doku.client.js';
import { OrdersService } from './orders.service.js';
import { CheckoutDto, QuoteDto } from './payments.dto.js';

export const DOKU_NOTIFY_PATH = '/api/payments/doku/notify';

@ApiTags('Checkout & pembayaran')
@ApiBearerAuth()
@Controller()
export class PaymentsController {
  private readonly log = new Logger(PaymentsController.name);

  constructor(
    private readonly orders: OrdersService,
    private readonly doku: DokuClient,
  ) {}

  /** Cek harga & kupon sebelum bayar. Tidak membuat order. */
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(200)
  @Post('checkout/quote')
  quote(@Body() dto: QuoteDto) {
    return this.orders.publicQuote(dto);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('checkout')
  checkout(@Body() dto: CheckoutDto) {
    return this.orders.checkout(dto);
  }

  @Public()
  @Get('orders/:orderNo/status')
  status(@Param('orderNo') orderNo: string) {
    return this.orders.publicStatus(orderNo);
  }

  /**
   * URL notifikasi yang didaftarkan di Back Office DOKU: <APP_URL>/api/payments/doku/notify
   * Selalu dijawab 200 setelah dicatat, supaya DOKU tidak mengulang notifikasi yang sudah diterima.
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
    if (!valid) this.log.warn(`Notifikasi DOKU dengan signature tidak valid (request-id ${h['request-id']})`);
    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      payload = { unparsable: raw.toString('utf8').slice(0, 2000) };
    }
    const key = (h['request-id'] as string) || `no-id-${Date.now()}`;
    return this.orders.handleNotification(valid ? key : `invalid:${key}`, payload, valid);
  }

  @Roles('SUPERADMIN')
  @Post('admin/orders/:id/reconcile')
  reconcile(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.reconcile(id);
  }

  @Roles('SUPERADMIN')
  @Post('admin/orders/:id/refund')
  refund(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.refund(id, u.id);
  }
}
