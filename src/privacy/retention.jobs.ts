import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { describeError } from '../common/errors.js';
import { RetentionService } from './retention.service.js';

@Injectable()
export class RetentionJobs {
  private readonly log = new Logger(RetentionJobs.name);

  constructor(private readonly retention: RetentionService) {}

  /** Terapkan masa simpan data pribadi setiap hari 02.00. Aman diulang: setiap aturan idempoten. */
  @Cron(CronExpression.EVERY_DAY_AT_2AM, { name: 'apply-data-retention' })
  async applyRetention() {
    try {
      const r = await this.retention.run();
      const done = Object.entries(r).filter(([, n]) => n > 0);
      if (done.length) this.log.log(`Masa simpan data: ${done.map(([k, n]) => `${k}=${n}`).join(', ')}`);
    } catch (e) {
      this.log.error(`Gagal menerapkan masa simpan data: ${describeError(e)}`);
    }
  }
}
