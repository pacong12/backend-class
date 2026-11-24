import { BadGatewayException, GatewayTimeoutException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { describeError } from '../common/errors.js';
import { DOKU_PAYMENT_METHODS } from './doku-methods.js';

/** Header keamanan DOKU (non-SNAP). */
export interface DokuHeaders {
  clientId?: string;
  requestId?: string;
  timestamp?: string;
  signature?: string;
}

export interface DokuCheckoutInput {
  invoiceNumber: string;
  /** URL publik endpoint notifikasi; bila diisi, menimpa pengaturan per channel di Back Office */
  notificationUrl?: string;
  amount: number;
  dueMinutes: number;
  callbackUrl: string;
  customer: { name: string; email: string; phone?: string | null };
  lineItems: { name: string; price: number; quantity: number }[];
  /** Kosong = semua metode (DOKU_PAYMENT_METHODS) */
  methods?: string[];
}

/**
 * Klien DOKU Checkout.
 * Signature: "HMACSHA256=" + base64(HMAC-SHA256(secret, komponen)), komponen dipisah "\n":
 *   Client-Id, Request-Id, Request-Timestamp, Request-Target, Digest (Digest tidak ada untuk GET).
 * https://developers.doku.com/get-started-with-doku-api/signature-component/non-snap/signature-component-from-request-header
 */
@Injectable()
export class DokuClient {
  private readonly log = new Logger(DokuClient.name);

  constructor(private readonly config: ConfigService) {}

  private get baseUrl() {
    // `||`, bukan `??`: nilai kosong di .env juga kembali ke sandbox
    return this.config.get<string>('DOKU_BASE_URL')?.trim() || 'https://api-sandbox.doku.com';
  }
  private get clientId() {
    return this.config.getOrThrow<string>('DOKU_CLIENT_ID');
  }
  private get secret() {
    return this.config.getOrThrow<string>('DOKU_SECRET_KEY');
  }

  /** DOKU: customer.name hanya huruf, maks 255. */
  static customerName(name: string) {
    const clean = name.normalize('NFKD').replace(/[^A-Za-z ]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 255);
    return clean || 'Pembeli';
  }

  /** Nama item tanpa simbol (syarat Kartu Kredit Indonesia), maks 255. */
  static itemName(name: string) {
    return name.normalize('NFKD').replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 255) || 'Kelas framix';
  }

  /** Id pelanggan dari email: stabil antar pembelian, tidak memuat email itu sendiri. */
  static customerId(email: string) {
    return createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 32);
  }

  /** DOKU: customer.phone berformat {kode negara}{nomor}, mis. 6281122334455, maks 16. */
  static phone(phone: string) {
    const digits = phone.replace(/\D/g, '');
    return (digits.startsWith('0') ? '62' + digits.slice(1) : digits).slice(0, 16);
  }

  static digest(body: string | Buffer) {
    return createHash('sha256').update(body).digest('base64');
  }

  static sign(secret: string, p: { clientId: string; requestId: string; timestamp: string; target: string; digest?: string }) {
    const lines = [`Client-Id:${p.clientId}`, `Request-Id:${p.requestId}`, `Request-Timestamp:${p.timestamp}`, `Request-Target:${p.target}`];
    if (p.digest) lines.push(`Digest:${p.digest}`);
    return 'HMACSHA256=' + createHmac('sha256', secret).update(lines.join('\n')).digest('base64');
  }

  private async request<T>(method: 'GET' | 'POST', target: string, body?: object): Promise<T> {
    const json = body ? JSON.stringify(body) : undefined;
    const requestId = randomUUID();
    const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const signature = DokuClient.sign(this.secret, {
      clientId: this.clientId, requestId, timestamp, target, digest: json ? DokuClient.digest(json) : undefined,
    });
    const res = await fetch(this.baseUrl + target, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Client-Id': this.clientId,
        'Request-Id': requestId,
        'Request-Timestamp': timestamp,
        Signature: signature,
      },
      ...(json !== undefined ? { body: json } : {}),
      signal: AbortSignal.timeout(20_000),
    }).catch((e) => {
      this.log.error(`DOKU ${method} ${target} gagal: ${describeError(e)}`);
      // 504 bila DOKU tidak menjawab dalam batas waktu, 502 bila koneksi gagal
      if (e instanceof Error && e.name === 'TimeoutError') throw new GatewayTimeoutException('DOKU tidak merespons tepat waktu.');
      throw new BadGatewayException('Gagal menghubungi DOKU.');
    });
    const text = await res.text();
    if (!res.ok) {
      // Metode yang dipilih belum aktif untuk merchant (mis. QRIS tanpa kredensial): kesalahan pilihan, bukan gangguan DOKU
      if (res.status === 400 && text.includes('PAYMENT CHANNEL IS INACTIVE')) {
        throw new UnprocessableEntityException('Metode bayar ini sedang tidak tersedia. Silakan pilih metode lain.');
      }
      // Cek status invoice yang tidak dikenal DOKU (mis. data uji, atau halaman bayar yang tidak pernah dibuat)
      if (res.status === 404 && method === 'GET') throw new NotFoundException('Invoice tidak ditemukan di DOKU.');
      this.log.error(`DOKU ${method} ${target} → ${res.status}: ${text.slice(0, 500)}`);
      throw new BadGatewayException(method === 'GET' ? 'DOKU menolak pengecekan status.' : 'DOKU menolak permintaan pembayaran.');
    }
    return JSON.parse(text) as T;
  }

  async createCheckout(i: DokuCheckoutInput) {
    const raw = await this.request<any>('POST', '/checkout/v1/payment', {
      order: {
        amount: i.amount,
        invoice_number: i.invoiceNumber,
        currency: 'IDR',
        callback_url: i.callbackUrl,
        auto_redirect: true,
        language: 'ID',
        line_items: i.lineItems.map((l) => ({ ...l, name: DokuClient.itemName(l.name) })),
      },
      // Satu metode (dipilih pembeli di situs kita) → DOKU langsung membuka instruksi metode itu
      payment: { payment_due_date: i.dueMinutes, payment_method_types: i.methods?.length ? i.methods : [...DOKU_PAYMENT_METHODS] },
      customer: {
        // Id pelanggan stabil (bukan data pribadi) untuk metode yang menyimpan kartu/akun pembeli (direct debit, kartu kredit)
        id: DokuClient.customerId(i.customer.email),
        name: DokuClient.customerName(i.customer.name),
        email: i.customer.email,
        ...(i.customer.phone ? { phone: DokuClient.phone(i.customer.phone) } : {}),
      },
      ...(i.notificationUrl ? { additional_info: { override_notification_url: i.notificationUrl } } : {}),
    });
    const payment = raw?.response?.payment;
    if (!payment?.url) throw new BadGatewayException('Respons DOKU tidak berisi URL pembayaran.');
    return { url: payment.url as string, tokenId: (payment.token_id as string) ?? null, raw };
  }

  /** Cek status transaksi, untuk rekonsiliasi bila notifikasi tidak sampai. */
  checkStatus(invoiceNumber: string) {
    return this.request<any>('GET', `/orders/v1/status/${encodeURIComponent(invoiceNumber)}`);
  }

  /** Verifikasi notifikasi masuk. `target` = path endpoint notifikasi kita, `rawBody` = byte persis yang dikirim DOKU. */
  verifyNotification(h: DokuHeaders, target: string, rawBody: Buffer) {
    if (!h.clientId || !h.requestId || !h.timestamp || !h.signature) return false;
    if (h.clientId !== this.clientId) return false;
    const expected = DokuClient.sign(this.secret, {
      clientId: h.clientId, requestId: h.requestId, timestamp: h.timestamp, target, digest: DokuClient.digest(rawBody),
    });
    const a = Buffer.from(expected);
    const b = Buffer.from(h.signature);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
