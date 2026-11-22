import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { describeError } from '../common/errors.js';
import { LoginThrottleService } from './login-throttle.service.js';
import { RegistrationService } from './registration.service.js';

@Injectable()
export class AuthJobs {
  private readonly log = new Logger(AuthJobs.name);

  constructor(
    private readonly loginThrottle: LoginThrottleService,
    private readonly registration: RegistrationService,
  ) {}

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

  /** Hapus akun daftar-sendiri yang tidak diverifikasi dalam 7 hari (tanpa transaksi), setiap hari 04.00. */
  @Cron(CronExpression.EVERY_DAY_AT_4AM, { name: 'remove-stale-unverified' })
  async removeStaleUnverified() {
    try {
      const n = await this.registration.removeStaleUnverified();
      if (n) this.log.log(`${n} akun belum terverifikasi (> 7 hari) dihapus`);
    } catch (e) {
      this.log.error(`Gagal menghapus akun belum terverifikasi: ${describeError(e)}`);
    }
  }
}
