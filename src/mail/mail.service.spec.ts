import { MailService } from './mail.service.js';
import { accessGranted, accountCreated, passwordReset } from './templates.js';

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

  it('nama brand dari APP_NAME, dengan nilai bawaan', () => {
    expect(service({ APP_NAME: 'Formatngedit' }).brand).toBe('Formatngedit');
    expect(service().brand).toBe('Kelas Online');
  });
});

describe('Template email', () => {
  it('akses pembeli baru: tombol atur password, teks & HTML', () => {
    const m = accessGranted({ brand: 'B', name: 'Budi', orderNo: 'INV-1', products: ['Kelas AI', 'Kelas Pro'], setPasswordUrl: 'https://k.id/atur-password?token=t', loginUrl: 'https://k.id/masuk' });
    expect(m.subject).toBe('Akses kelas: Kelas AI, Kelas Pro');
    expect(m.text).toContain('https://k.id/atur-password?token=t');
    expect(m.html).toContain('href="https://k.id/atur-password?token=t"');
    expect(m.text).not.toContain('/masuk');
  });

  it('akses pembeli lama: tombol masuk, tanpa tautan password', () => {
    const m = accessGranted({ brand: 'B', name: 'Budi', orderNo: 'INV-1', products: ['Kelas AI'], loginUrl: 'https://k.id/masuk' });
    expect(m.html).toContain('href="https://k.id/masuk"');
    expect(m.text).not.toContain('atur-password');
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
