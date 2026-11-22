import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { describeError } from '../common/errors.js';
import { LoginThrottleService } from './login-throttle.service.js';

@Injectable()
export class AuthJobs {
  private readonly log = new Logger(AuthJobs.name);

  constructor(private readonly loginThrottle: LoginThrottleService) {}

  /** Bersihkan catatan percobaan login lama setiap jam. */
  @Cron(CronExpression.EVERY_HOUR, { name: 'cleanup-login-throttle' })
  async cleanupLoginThrottle() {
    try {
      const n = await this.loginThrottle.cleanup();
      if (n) this.log.log(`${n} catatan percobaan login lama dihapus`);
    } catch (e) {
      this.log.error(`Gagal membersihkan catatan login: ${describeError(e)}`);
    }
  }
}
