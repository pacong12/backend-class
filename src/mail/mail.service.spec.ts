import { MailService } from './mail.service.js';
import { accessGranted, accountCreated, passwordReset, paymentMethodLabel, rupiah, tanggalWaktu, type Receipt, verifyEmail } from './templates.js';

const msg = { subject: 'Halo', text: 'isi', html: '<p>isi</p>' };

function service(env: Record<string, string> = {}) {
  const values: Record<string, string> = { RESEND_API_KEY: 're_test', MAIL_FROM: 'Kelas <kelas@domain.id>', ...env };
  return new MailService({ get: (k: string) => values[k] } as any);
}

describe('MailService (Resend)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('mengirim ke API Resend dengan format yang benar', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ id: 'em_1' }) });
    await expect(service({ MAIL_REPLY_TO: 'cs@domain.id' }).send('budi@a.com', msg)).resolves.toBe(true);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: 'Bearer re_test', 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({
      from: 'Kelas <kelas@domain.id>', to: ['budi@a.com'], subject: 'Halo', html: '<p>isi</p>', text: 'isi', reply_to: 'cs@domain.id',
    });
  });

  it('tanpa MAIL_REPLY_TO, reply_to tidak dikirim', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
    await service().send('b@a.com', msg);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty('reply_to');
  });

  it('tanpa RESEND_API_KEY: tidak memanggil Resend, hanya log', async () => {
    await expect(service({ RESEND_API_KEY: '' }).send('b@a.com', msg)).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['Resend menolak (mis. domain belum diverifikasi)', () => fetchMock.mockResolvedValue({ ok: false, status: 403, text: async () => 'domain not verified' })],
    ['koneksi gagal', () => fetchMock.mockRejectedValue(new TypeError('fetch failed'))],
  ])('%s: mengembalikan false, tidak melempar error', async (_, arrange) => {
    arrange();
    await expect(service().send('b@a.com', msg)).resolves.toBe(false);
  });

  it('logo PNG: MAIL_LOGO_URL, atau <FRONTEND_URL>/brand/framix-logo.png bila https; selain itu tidak ada', () => {
    expect(service({ MAIL_LOGO_URL: 'https://cdn.framix.test/logo.png' }).logoUrl).toBe('https://cdn.framix.test/logo.png');
    expect(service({ FRONTEND_URL: 'https://framix.test, https://admin.framix.test' }).logoUrl).toBe('https://framix.test/brand/framix-logo.png');
    expect(service({ FRONTEND_URL: 'http://localhost:5173' }).logoUrl).toBeNull(); // klien email tidak bisa memuat localhost
    expect(service({ MAIL_LOGO_URL: 'http://insecure.test/logo.png' }).logoUrl).toBeNull();
  });

  it('email terkirim memakai logo (alt = nama brand, ukuran tetap); tanpa logo tetap wordmark teks', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ id: 'e1' }) });
    const msg = verifyEmail({ brand: 'framix', name: 'Budi', url: 'https://framix.test/v?t=1', hours: 24 });
    await service({ FRONTEND_URL: 'https://framix.test' }).send('a@b.id', msg);
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body).html as string;
    expect(sent).toContain('<img src="https://framix.test/brand/framix-logo.png" width="368" height="100" alt="framix"');
    expect(sent).not.toContain('<!--wordmark-->');
    await service({ FRONTEND_URL: 'http://localhost:5173' }).send('a@b.id', msg);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).html).toContain('<!--wordmark-->framix<!--/wordmark-->');
  });

  it('nama brand dari APP_NAME, dengan nilai bawaan', () => {
    expect(service({ APP_NAME: 'Brand Anda' }).brand).toBe('Brand Anda');
    expect(service().brand).toBe('framix');
  });
});

describe('Template email', () => {
  const receipt = (over: Partial<Receipt> = {}): Receipt => ({
    orderNo: 'INV-1', items: [{ title: 'Kelas AI', plan: 'Pro', price: 300000 }, { title: 'Kelas Pro', plan: 'Dasar', price: 150000 }],
    subtotal: 450000, discount: 0, total: 450000, method: 'VIRTUAL_ACCOUNT_BCA', paidAt: new Date('2026-11-22T17:30:00Z'), timeZone: 'Asia/Jakarta', ...over,
  });

  it('akses pembeli baru: tombol atur password, teks & HTML', () => {
    const m = accessGranted({ brand: 'B', name: 'Budi', receipt: receipt(), setPasswordUrl: 'https://k.id/atur-password?token=t', loginUrl: 'https://k.id/masuk' });
    expect(m.subject).toBe('Pembayaran diterima — akses kelas: Kelas AI, Kelas Pro');
    expect(m.text).toContain('https://k.id/atur-password?token=t');
    expect(m.html).toContain('href="https://k.id/atur-password?token=t"');
    expect(m.text).not.toContain('/masuk');
  });

  it('akses pembeli lama: tombol masuk, tanpa tautan password', () => {
    const m = accessGranted({ brand: 'B', name: 'Budi', receipt: receipt(), loginUrl: 'https://k.id/masuk' });
    expect(m.html).toContain('href="https://k.id/masuk"');
    expect(m.text).not.toContain('atur-password');
  });

  it('bukti pembayaran: item, total, metode, waktu dalam WIB', () => {
    const m = accessGranted({ brand: 'B', name: 'Budi', receipt: receipt(), loginUrl: 'https://k.id/masuk' });
    for (const out of [m.text, m.html]) {
      expect(out).toContain('Rincian pembayaran INV-1');
      expect(out).toMatch(/Rp\s300\.000/);
      expect(out).toMatch(/Total dibayar.*Rp\s450\.000/s);
      expect(out).toContain('Virtual Account BCA');
      expect(out).toContain('23 November 2026 pukul 00.30 WIB');
    }
    expect(m.text).not.toContain('Diskon');
  });

  it('produk lain: DOWNLOAD & SERVICE tampil, jasa menambah "Tim kami akan menghubungimu"', () => {
    const items = [{ title: 'Paket SFX', price: 50000, kind: 'DOWNLOAD' as const }, { title: 'Jasa Edit', price: 200000, kind: 'SERVICE' as const }];
    const m = accessGranted({ brand: 'B', name: 'Budi', receipt: receipt({ items }), loginUrl: 'https://k.id/masuk' });
    expect(m.subject).toBe('Pembayaran diterima — produk digital: Paket SFX, Jasa Edit');
    for (const out of [m.text, m.html]) expect(out).toContain('Tim kami akan menghubungimu');
    expect(m.text).toContain('- Paket SFX: Rp');
    expect(m.text).not.toContain('(paket');
    const digitalOnly = accessGranted({ brand: 'B', name: 'Budi', receipt: receipt({ items: [items[0]] }), loginUrl: 'https://k.id/masuk' });
    expect(digitalOnly.text).not.toContain('menghubungimu');
  });

  it('dengan diskon: subtotal & potongan ditampilkan', () => {
    const m = accessGranted({ brand: 'B', name: 'Budi', receipt: receipt({ discount: 45000, total: 405000 }), loginUrl: 'https://k.id/masuk' });
    expect(m.text).toMatch(/Subtotal: Rp\s450\.000\nDiskon: -Rp\s45\.000\nTotal dibayar: Rp\s405\.000/);
  });

  it.each([
    ['VIRTUAL_ACCOUNT_BCA', 'Virtual Account BCA'],
    ['VIRTUAL_ACCOUNT_BANK_MANDIRI', 'Virtual Account Mandiri'],
    ['VIRTUAL_ACCOUNT_BANK_SYARIAH_MANDIRI', 'Virtual Account Syariah Mandiri'],
    ['QRIS', 'QRIS'],
    ['EMONEY_OVO', 'OVO'],
    ['FREE', 'Gratis (kupon)'],
    ['DIRECT_DEBIT_BRI', 'Direct Debit BRI'],
    [null, '-'],
  ])('metode %s → "%s"', (code, label) => {
    expect(paymentMethodLabel(code)).toBe(label);
  });

  it('format rupiah & waktu menurut zona bisnis', () => {
    expect(rupiah(1234500)).toMatch(/^Rp\s1\.234\.500$/);
    expect(tanggalWaktu(new Date('2026-11-22T17:30:00Z'), 'Asia/Makassar')).toBe('23 November 2026 pukul 01.30 WITA');
  });

  it('nama dari pembeli di-escape di HTML (tidak bisa menyisipkan tag)', () => {
    const m = accountCreated({ brand: 'B', name: '<script>alert(1)</script>', setPasswordUrl: 'https://k.id/x?a=1&b=2' });
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
    expect(m.html).toContain('href="https://k.id/x?a=1&amp;b=2"');
  });

  it('reset password menyebut masa berlaku', () => {
    const m = passwordReset({ brand: 'B', name: 'Budi', url: 'https://k.id/r', hours: 2 });
    expect(m.subject).toBe('Atur ulang password');
    expect(m.text).toContain('berlaku 2 jam');
    expect(m.html).toContain('berlaku 2 jam');
  });
});
