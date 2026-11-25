import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MailMessage } from './templates.js';
import { describeError } from '../common/errors.js';
import { frontendUrl } from '../common/urls.js';

/** Ukuran tampil logo email (file 2× = 736×200). */
const LOGO = { width: 368, height: 100 } as const;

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

  /**
   * Logo PNG di kepala email: MAIL_LOGO_URL, atau <FRONTEND_URL>/brand/framix-logo.png bila frontend https.
   * Harus URL https publik yang awet (email disimpan lama) — bukan signed URL R2 yang kedaluwarsa. Tanpa itu,
   * kepala email memakai wordmark teks.
   */
  get logoUrl(): string | null {
    const explicit = this.config.get<string>('MAIL_LOGO_URL')?.trim();
    if (explicit) return explicit.startsWith('https://') ? explicit : null;
    const app = frontendUrl(this.config);
    return app.startsWith('https://') ? `${app}/brand/framix-logo.png` : null;
  }

  /** Ganti wordmark teks dengan logo (alt = nama brand, ukuran tetap; teks alt tampil bila gambar diblokir). */
  private withLogo(html: string) {
    const url = this.logoUrl;
    if (!url) return html;
    return html.replace(/<!--wordmark-->([\s\S]*?)<!--\/wordmark-->/, (_, name: string) =>
      `<img src="${url.replace(/"/g, '%22')}" width="${LOGO.width}" height="${LOGO.height}" alt="${name}" style="display:block;border:0;outline:none;width:${LOGO.width}px;height:${LOGO.height}px;max-width:100%;font-size:22px;font-weight:800">`);
  }

  async send(to: string, msg: MailMessage): Promise<boolean> {
    msg = { ...msg, html: this.withLogo(msg.html) };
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
