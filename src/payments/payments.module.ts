import { Module } from '@nestjs/common';
import { DokuClient } from './doku.client.js';
import { OrdersService } from './orders.service.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsJobs } from './payments.jobs.js';

@Module({
  controllers: [PaymentsController],
  providers: [DokuClient, OrdersService, PaymentsJobs],
})
export class PaymentsModule {}
