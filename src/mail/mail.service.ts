import { Injectable, Logger } from '@nestjs/common';

/**
 * Pengiriman email. Sementara hanya dicatat ke log; ganti isi `send` dengan
 * penyedia email (SMTP/Resend/SES) sebelum produksi.
 */
@Injectable()
export class MailService {
  private readonly log = new Logger(MailService.name);

  async send(to: string, subject: string, text: string) {
    this.log.log(`[EMAIL] to=${to} subject="${subject}"\n${text}`);
  }
}
