import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { OrdersService } from './orders.service.js';
import { describeError } from '../common/errors.js';

@Injectable()
export class PaymentsJobs {
  private readonly log = new Logger(PaymentsJobs.name);
  private running = false;

  constructor(private readonly orders: OrdersService) {}

  /** Aman dijalankan di beberapa instance sekaligus: update-nya bersyarat (hanya status PENDING). */
  @Cron(CronExpression.EVERY_10_MINUTES, { name: 'expire-stale-orders' })
  async expireStaleOrders() {
    if (this.running) return;
    this.running = true;
    try {
      const n = await this.orders.expireStaleOrders();
      if (n) this.log.log(`${n} order kedaluwarsa ditutup`);
    } catch (e) {
      this.log.error(`Gagal menutup order kedaluwarsa: ${describeError(e)}`);
    } finally {
      this.running = false;
    }
  }
}
