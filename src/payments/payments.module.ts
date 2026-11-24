import { Module } from '@nestjs/common';
import { DokuClient } from './doku.client.js';
import { OrdersService } from './orders.service.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsJobs } from './payments.jobs.js';
import { PaymentPageService } from './payment-page.service.js';
import { InvoiceService } from './invoice.service.js';

@Module({
  controllers: [PaymentsController],
  providers: [DokuClient, OrdersService, PaymentPageService, InvoiceService, PaymentsJobs],
})
export class PaymentsModule {}
