/** Template email (Bahasa Indonesia). Setiap email punya versi HTML dan teks biasa. */
export interface MailMessage {
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * Warna mark framix: biru, merah, kuning, hitam. Kepala email: strip warna + wordmark teks; MailService menggantinya
 * dengan logo PNG bila MAIL_LOGO_URL tersedia (SVG diblokir banyak klien email).
 */
const BRAND = { blue: '#1E3F8F', red: '#D72B1F', yellow: '#F2B705', ink: '#141414' } as const;
const colorStrip = [BRAND.blue, BRAND.red, BRAND.yellow, BRAND.ink]
  .map((c) => `<td style="height:4px;background:${c}"></td>`)
  .join('');

function layout(brand: string, bodyHtml: string) {
  return `<!doctype html><html lang="id"><body style="margin:0;padding:24px;background:#f6f6f9;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#2b2a33">
<table role="presentation" width="100%" style="max-width:520px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden" cellpadding="0" cellspacing="0">
<tr>${colorStrip}</tr>
<tr><td colspan="4" style="padding:24px 28px 0;font-size:22px;font-weight:800;letter-spacing:-0.02em;color:${BRAND.blue}"><!--wordmark-->${esc(brand)}<!--/wordmark--></td></tr>
<tr><td colspan="4" style="padding:12px 28px 28px;font-size:15px;line-height:1.6">${bodyHtml}
<p style="margin-top:28px;font-size:12px;color:#6e6c78">${esc(brand)}</p></td></tr></table></body></html>`;
}

const button = (url: string, label: string) =>
  `<p style="margin:24px 0"><a href="${esc(url)}" style="background:${BRAND.blue};color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block;font-weight:600">${esc(label)}</a></p>
<p style="font-size:12px;color:#6e6c78;word-break:break-all">Bila tombol tidak bisa diklik, salin tautan ini: ${esc(url)}</p>`;

/** Rincian pembayaran yang ditampilkan di email akses kelas. */
export interface Receipt {
  orderNo: string;
  /** plan kosong untuk produk lain; kind: kelas (default), file digital, atau jasa */
  items: { title: string; plan?: string | null; price: number; kind?: 'COURSE' | 'DOWNLOAD' | 'SERVICE' }[];
  subtotal: number;
  discount: number;
  total: number;
  /** Kode channel DOKU (mis. VIRTUAL_ACCOUNT_BCA), 'FREE' untuk kupon 100% */
  method: string | null;
  paidAt: Date;
  timeZone: string;
}

export const rupiah = (n: number) =>
  new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);

/** "23 November 2026 pukul 00.30 WIB" */
export const tanggalWaktu = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone, timeZoneName: 'short' }).format(d);

const METHOD_LABELS: Record<string, string> = {
  FREE: 'Gratis (kupon)', QRIS: 'QRIS', CREDIT_CARD: 'Kartu kredit',
  EMONEY_OVO: 'OVO', EMONEY_SHOPEE_PAY: 'ShopeePay', EMONEY_DOKU: 'DOKU Wallet', EMONEY_DANA: 'DANA',
};

/** Kode channel DOKU → nama yang dikenal pembeli, mis. VIRTUAL_ACCOUNT_BANK_MANDIRI → "Virtual Account Mandiri". */
export function paymentMethodLabel(method: string | null) {
  if (!method) return '-';
  if (METHOD_LABELS[method]) return METHOD_LABELS[method];
  const va = /^VIRTUAL_ACCOUNT_(?:BANK_)?(.+)$/.exec(method);
  const words = (va ? va[1] : method).split('_').map((w) => (w.length <= 4 ? w : w[0] + w.slice(1).toLowerCase()));
  return `${va ? 'Virtual Account ' : ''}${words.join(' ')}`;
}

function receiptText(r: Receipt) {
  const lines = r.items.map((i) => `- ${i.title}${i.plan ? ` (paket ${i.plan})` : ''}: ${rupiah(i.price)}`);
  if (r.discount) lines.push(`Subtotal: ${rupiah(r.subtotal)}`, `Diskon: -${rupiah(r.discount)}`);
  lines.push(`Total dibayar: ${rupiah(r.total)}`, `Metode: ${paymentMethodLabel(r.method)}`, `Waktu: ${tanggalWaktu(r.paidAt, r.timeZone)}`);
  return `Rincian pembayaran ${r.orderNo}\n${lines.join('\n')}`;
}

function receiptHtml(r: Receipt) {
  const row = (label: string, value: string, bold = false) =>
    `<tr><td style="padding:6px 0;color:#4a4855">${label}</td><td style="padding:6px 0;text-align:right${bold ? ';font-weight:700' : ''}">${value}</td></tr>`;
  const rows = [
    ...r.items.map((i) => row(`${esc(i.title)}${i.plan ? `<br><span style="font-size:12px;color:#6e6c78">Paket ${esc(i.plan)}</span>` : ''}`, esc(rupiah(i.price)))),
    ...(r.discount ? [row('Subtotal', esc(rupiah(r.subtotal))), row('Diskon', `-${esc(rupiah(r.discount))}`)] : []),
    row('Total dibayar', esc(rupiah(r.total)), true),
    row('Metode', esc(paymentMethodLabel(r.method))),
    row('Waktu', esc(tanggalWaktu(r.paidAt, r.timeZone))),
  ];
  return `<p style="margin:20px 0 4px;font-weight:600">Rincian pembayaran ${esc(r.orderNo)}</p>
<table role="presentation" width="100%" style="border-top:1px solid #e5e4eb;font-size:14px">${rows.join('')}</table>`;
}

/** Email setelah pembayaran lunas: akses kelas + bukti pembayaran. */
export function accessGranted(p: { brand: string; name: string; receipt: Receipt; setPasswordUrl?: string; loginUrl: string; productsUrl?: string }): MailMessage {
  const items = p.receipt.items;
  const list = items.map((i) => i.title).join(', ');
  const hasCourse = items.some((i) => !i.kind || i.kind === 'COURSE');
  const hasDownload = items.some((i) => i.kind === 'DOWNLOAD');
  const hasService = items.some((i) => i.kind === 'SERVICE');
  const what = hasCourse ? 'akses kelas' : hasDownload ? 'produk digital' : 'pesanan jasa';
  const home = hasCourse ? null : p.productsUrl;
  const notes = [
    ...(hasDownload ? [`File bisa diunduh di halaman Produk saya${p.productsUrl ? `: ${p.productsUrl}` : ''}.`] : []),
    ...(hasService ? ['Tim kami akan menghubungimu.'] : []),
  ];
  const next = p.setPasswordUrl
    ? { text: `Buat password untuk masuk (tautan berlaku 72 jam):\n${p.setPasswordUrl}`, html: button(p.setPasswordUrl, hasCourse ? 'Buat password & masuk kelas' : 'Buat password & masuk') + '<p>Tautan berlaku 72 jam.</p>' }
    : { text: `Masuk dengan akun kamu di ${home ?? p.loginUrl}`, html: button(home ?? p.loginUrl, home ? 'Buka Produk saya' : hasCourse ? 'Masuk ke kelas' : 'Masuk') };
  const noteText = notes.length ? `\n${notes.join('\n')}\n` : '';
  const noteHtml = notes.map((n) => `<p>${esc(n)}</p>`).join('');
  return {
    subject: `Pembayaran diterima — ${what}: ${list}`,
    text: `Halo ${p.name},\n\nPembayaran ${p.receipt.orderNo} sudah kami terima. Kamu sekarang punya akses ke: ${list}.\n${noteText}\n${next.text}\n\n${receiptText(p.receipt)}\n\n${p.brand}`,
    html: layout(p.brand, `<p>Halo ${esc(p.name)},</p><p>Pembayaran <b>${esc(p.receipt.orderNo)}</b> sudah kami terima. Kamu sekarang punya akses ke: <b>${esc(list)}</b>.</p>${noteHtml}${next.html}${receiptHtml(p.receipt)}`),
  };
}

export function accountCreated(p: { brand: string; name: string; setPasswordUrl: string }): MailMessage {
  return {
    subject: 'Akun kelas kamu sudah dibuat',
    text: `Halo ${p.name},\n\nAkun kelas kamu sudah dibuat. Buat password lewat tautan ini (berlaku 72 jam):\n${p.setPasswordUrl}\n\n${p.brand}`,
    html: layout(p.brand, `<p>Halo ${esc(p.name)},</p><p>Akun kelas kamu sudah dibuat.</p>${button(p.setPasswordUrl, 'Buat password')}<p>Tautan berlaku 72 jam.</p>`),
  };
}

export function passwordReset(p: { brand: string; name: string; url: string; hours: number }): MailMessage {
  return {
    subject: 'Atur ulang password',
    text: `Halo ${p.name},\n\nKlik tautan ini untuk membuat password baru (berlaku ${p.hours} jam):\n${p.url}\n\nAbaikan email ini bila kamu tidak memintanya.\n\n${p.brand}`,
    html: layout(p.brand, `<p>Halo ${esc(p.name)},</p><p>Klik tombol di bawah untuk membuat password baru.</p>${button(p.url, 'Buat password baru')}<p>Tautan berlaku ${p.hours} jam. Abaikan email ini bila kamu tidak memintanya.</p>`),
  };
}

export function accountDeleted(p: { brand: string; name: string }): MailMessage {
  return {
    subject: 'Akun kamu sudah dihapus',
    text: `Halo ${p.name},\n\nSesuai permintaan, akun kamu beserta data pribadinya sudah dihapus. Catatan transaksi tetap disimpan tanpa identitas untuk keperluan pembukuan.\n\nBila kamu tidak merasa memintanya, segera hubungi kami.\n\n${p.brand}`,
    html: layout(p.brand, `<p>Halo ${esc(p.name)},</p><p>Sesuai permintaan, akun kamu beserta data pribadinya sudah dihapus. Catatan transaksi tetap disimpan tanpa identitas untuk keperluan pembukuan.</p><p>Bila kamu tidak merasa memintanya, segera hubungi kami.</p>`),
  };
}

export function verifyEmail(p: { brand: string; name: string; url: string; hours: number }): MailMessage {
  return {
    subject: 'Verifikasi email kamu',
    text: `Halo ${p.name},\n\nTerima kasih sudah mendaftar. Verifikasi email kamu lewat tautan ini (berlaku ${p.hours} jam):\n${p.url}\n\nAbaikan email ini bila kamu tidak merasa mendaftar.\n\n${p.brand}`,
    html: layout(p.brand, `<p>Halo ${esc(p.name)},</p><p>Terima kasih sudah mendaftar. Klik tombol di bawah untuk memverifikasi email kamu.</p>${button(p.url, 'Verifikasi email')}<p>Tautan berlaku ${p.hours} jam. Abaikan email ini bila kamu tidak merasa mendaftar.</p>`),
  };
}

/** Dikirim bila seseorang mendaftar memakai email yang sudah punya akun (respons API tetap sama). */
export function registrationAttempt(p: { brand: string; name: string; loginUrl: string; forgotUrl: string }): MailMessage {
  return {
    subject: 'Ada yang mencoba mendaftar dengan email kamu',
    text: `Halo ${p.name},\n\nAda permintaan pendaftaran baru memakai email ini, padahal kamu sudah punya akun.\nBila itu kamu, masuk di ${p.loginUrl} atau atur ulang password di ${p.forgotUrl}.\nBila bukan, abaikan email ini — akunmu tetap aman.\n\n${p.brand}`,
    html: layout(p.brand, `<p>Halo ${esc(p.name)},</p><p>Ada permintaan pendaftaran baru memakai email ini, padahal kamu sudah punya akun.</p>${button(p.loginUrl, 'Masuk')}<p>Lupa password? <a href="${esc(p.forgotUrl)}">Atur ulang di sini</a>. Bila bukan kamu, abaikan email ini — akunmu tetap aman.</p>`),
  };
}
