import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MailMessage } from './templates.js';
import { describeError } from '../common/errors.js';

/**
 * Pengiriman email lewat Resend (https://resend.com/docs/api-reference/emails/send-email).
 * Tanpa RESEND_API_KEY (development), email hanya ditulis ke log.
 * Tidak pernah melempar error: email yang gagal tidak boleh membatalkan pembayaran atau pembuatan akun;
 * admin bisa mengirim ulang tautan lewat POST /api/admin/users/:id/password-reset.
 */
@Injectable()
export class MailService {
  private readonly log = new Logger(MailService.name);

  constructor(private readonly config: ConfigService) {}

  /** Nama brand di email & invoice (APP_NAME), bawaan "framix". */
  get brand() {
    return this.config.get<string>('APP_NAME')?.trim() || 'framix';
  }

  async send(to: string, msg: MailMessage): Promise<boolean> {
    const apiKey = this.config.get<string>('RESEND_API_KEY')?.trim();
    if (!apiKey) {
      this.log.log(`[EMAIL tidak dikirim: RESEND_API_KEY kosong] to=${to} subject="${msg.subject}"\n${msg.text}`);
      return false;
    }
    const replyTo = this.config.get<string>('MAIL_REPLY_TO')?.trim();
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: this.config.get<string>('MAIL_FROM'),
          to: [to],
          subject: msg.subject,
          html: msg.html,
          text: msg.text,
          ...(replyTo ? { reply_to: replyTo } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        this.log.error(`Resend menolak email ke ${to} (${res.status}): ${(await res.text()).slice(0, 300)}`);
        return false;
      }
      const { id } = (await res.json().catch(() => ({}))) as { id?: string };
      this.log.log(`Email terkirim ke ${to}: "${msg.subject}" (id ${id ?? '-'})`);
      return true;
    } catch (e) {
      this.log.error(`Gagal mengirim email ke ${to}: ${describeError(e)}`);
      return false;
    }
  }
}
