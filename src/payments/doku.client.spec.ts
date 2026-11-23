import { BadGatewayException, GatewayTimeoutException } from '@nestjs/common';
import { DokuClient } from './doku.client.js';
import { UnprocessableEntityException } from '@nestjs/common';
import { DOKU_PAYMENT_METHODS } from './doku-methods.js';

// Vektor uji dihitung dengan implementasi Python terpisah (hmac + hashlib), bukan dengan kode ini sendiri.
const SECRET = 'SK-test-secret';
const CLIENT = 'BRN-0001-1234567890123';
const BODY = '{"order":{"amount":20000,"invoice_number":"INV-TEST-1"},"payment":{"payment_due_date":60}}';
const VECTOR = {
  digest: '0BkLZCe231/92Ns80TdFTtZgK3eMjI0/X7GNw1OZORk=',
  post: 'HMACSHA256=H8EoEI5yqNjdnfzWdK1oM0AEhFTLf0dvBc/yvdGcFBA=',
  get: 'HMACSHA256=khxbShfhoTsfs2Yf71zea/mH3C/KlVHH7naPMhVqW6U=',
};

function client(env: Record<string, string> = {}) {
  const values: Record<string, string> = { DOKU_CLIENT_ID: CLIENT, DOKU_SECRET_KEY: SECRET, DOKU_BASE_URL: 'https://doku.test', ...env };
  const config = {
    get: (k: string) => values[k],
    getOrThrow: (k: string) => {
      if (!values[k]) throw new Error(`missing ${k}`);
      return values[k];
    },
  };
  return new DokuClient(config as any);
}

describe('DokuClient – signature', () => {
  it('Digest = base64(SHA-256(body))', () => {
    expect(DokuClient.digest(BODY)).toBe(VECTOR.digest);
  });

  it('signature POST sama dengan perhitungan independen', () => {
    expect(
      DokuClient.sign(SECRET, { clientId: CLIENT, requestId: 'req-1', timestamp: '2026-11-22T10:00:00Z', target: '/checkout/v1/payment', digest: VECTOR.digest }),
    ).toBe(VECTOR.post);
  });

  it('signature GET tanpa baris Digest', () => {
    expect(
      DokuClient.sign(SECRET, { clientId: CLIENT, requestId: 'req-2', timestamp: '2026-11-22T10:00:00Z', target: '/orders/v1/status/INV-TEST-1' }),
    ).toBe(VECTOR.get);
  });
});

describe('DokuClient.verifyNotification', () => {
  const raw = Buffer.from(BODY);
  const target = '/api/payments/doku/notify';
  const headers = () => ({
    clientId: CLIENT, requestId: 'n-1', timestamp: '2026-11-22T10:00:00Z',
    signature: DokuClient.sign(SECRET, { clientId: CLIENT, requestId: 'n-1', timestamp: '2026-11-22T10:00:00Z', target, digest: DokuClient.digest(raw) }),
  });

  it('menerima notifikasi yang ditandatangani dengan benar', () => {
    expect(client().verifyNotification(headers(), target, raw)).toBe(true);
  });

  it.each(['clientId', 'requestId', 'timestamp', 'signature'] as const)('menolak bila header %s tidak ada', (k) => {
    expect(client().verifyNotification({ ...headers(), [k]: undefined }, target, raw)).toBe(false);
  });

  it('menolak Client-Id milik merchant lain', () => {
    expect(client({ DOKU_CLIENT_ID: 'BRN-9999-0000000000000' }).verifyNotification(headers(), target, raw)).toBe(false);
  });

  it('menolak body yang diubah setelah ditandatangani', () => {
    expect(client().verifyNotification(headers(), target, Buffer.from(BODY.replace('20000', '1')))).toBe(false);
  });

  it('menolak body yang hanya beda spasi (diverifikasi dari byte mentah)', () => {
    expect(client().verifyNotification(headers(), target, Buffer.from(JSON.stringify(JSON.parse(BODY), null, 2)))).toBe(false);
  });

  it('menolak bila path notifikasi berbeda', () => {
    expect(client().verifyNotification(headers(), '/payments/lain', raw)).toBe(false);
  });

  it('menolak signature yang dibuat dengan secret lain', () => {
    const h = headers();
    const forged = DokuClient.sign('SK-secret-lain', { clientId: CLIENT, requestId: h.requestId, timestamp: h.timestamp, target, digest: DokuClient.digest(raw) });
    expect(client().verifyNotification({ ...h, signature: forged }, target, raw)).toBe(false);
  });

  it('menolak signature dengan panjang berbeda tanpa melempar error', () => {
    expect(client().verifyNotification({ ...headers(), signature: 'HMACSHA256=pendek' }, target, raw)).toBe(false);
  });
});

describe('DokuClient – format data pembeli', () => {
  it.each([
    ['Budi Santoso', 'Budi Santoso'],
    ["Budi O'Neil 2nd", 'Budi O Neil nd'],
    ['  Siti   Nurhaliza ', 'Siti Nurhaliza'],
    ['José', 'Jose'],
    ['123', 'Pembeli'],
  ])('nama "%s" → "%s" (DOKU: huruf saja)', (input, out) => {
    expect(DokuClient.customerName(input)).toBe(out);
  });

  it('nama dipotong maksimal 255 karakter', () => {
    expect(DokuClient.customerName('a'.repeat(300))).toHaveLength(255);
  });

  it.each([
    ['081234567890', '6281234567890'],
    ['+6281234567890', '6281234567890'],
    ['6281234567890', '6281234567890'],
    ['0812-3456-7890', '6281234567890'],
  ])('telepon "%s" → "%s"', (input, out) => {
    expect(DokuClient.phone(input)).toBe(out);
  });

  it('telepon dipotong maksimal 16 digit', () => {
    expect(DokuClient.phone('0' + '1'.repeat(20))).toHaveLength(16);
  });
});

describe('DokuClient – request ke DOKU', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const ok = (json: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(json) });
  const input = {
    invoiceNumber: 'INV-1', amount: 150000, dueMinutes: 60, callbackUrl: 'https://kelas.test/selesai?order=INV-1',
    customer: { name: 'Budi 2', email: 'b@a.com', phone: '081234567890' },
    lineItems: [{ name: 'Kelas', price: 150000, quantity: 1 }],
  };

  it('satu metode dipilih → hanya metode itu dikirim; channel belum aktif → 422 (bukan gangguan DOKU)', async () => {
    fetchMock.mockResolvedValue(ok({ response: { payment: { url: 'https://pay.test/x', token_id: 'tok' } } }));
    await client().createCheckout({ ...input, methods: ['VIRTUAL_ACCOUNT_BRI'] });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).payment.payment_method_types).toEqual(['VIRTUAL_ACCOUNT_BRI']);

    fetchMock.mockResolvedValue({ ok: false, status: 400, text: async () => '{"message":["PAYMENT CHANNEL IS INACTIVE"]}' });
    await expect(client().createCheckout({ ...input, methods: ['QRIS'] })).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('metode bayar: semua kecuali PayLater, termasuk QRIS', () => {
    expect(DOKU_PAYMENT_METHODS).toContain('QRIS');
    expect(DOKU_PAYMENT_METHODS.filter((m) => m.startsWith('PEER_TO_PEER'))).toEqual([]);
    expect(new Set(DOKU_PAYMENT_METHODS).size).toBe(DOKU_PAYMENT_METHODS.length);
  });

  it('nama item tanpa simbol; id pelanggan stabil per email (huruf besar/spasi diabaikan)', () => {
    expect(DokuClient.itemName('Kelas: Editing & AI - Pro (setelah diskon)')).toBe('Kelas Editing AI Pro setelah diskon');
    expect(DokuClient.customerId(' Budi@A.com ')).toBe(DokuClient.customerId('budi@a.com'));
    expect(DokuClient.customerId('budi@a.com')).not.toBe(DokuClient.customerId('ani@a.com'));
  });

  it('createCheckout mengirim body sesuai spesifikasi dan signature yang bisa diverifikasi', async () => {
    fetchMock.mockResolvedValue(ok({ response: { payment: { url: 'https://pay.test/x', token_id: 'tok' } } }));
    const res = await client().createCheckout({ ...input, notificationUrl: 'https://api.kelas.test/api/payments/doku/notify' });
    expect(res).toMatchObject({ url: 'https://pay.test/x', tokenId: 'tok' });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://doku.test/checkout/v1/payment');
    expect(init.method).toBe('POST');
    const h = init.headers;
    expect(h['Client-Id']).toBe(CLIENT);
    expect(h['Request-Timestamp']).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(h.Signature).toBe(
      DokuClient.sign(SECRET, { clientId: CLIENT, requestId: h['Request-Id'], timestamp: h['Request-Timestamp'], target: '/checkout/v1/payment', digest: DokuClient.digest(init.body) }),
    );

    const body = JSON.parse(init.body);
    expect(body.order).toMatchObject({ amount: 150000, invoice_number: 'INV-1', currency: 'IDR', auto_redirect: true });
    expect(body.order.line_items.reduce((s: number, i: any) => s + i.price * i.quantity, 0)).toBe(body.order.amount);
    expect(body.payment).toEqual({ payment_due_date: 60, payment_method_types: [...DOKU_PAYMENT_METHODS] });
    expect(body.order.language).toBe('ID');
    expect(body.customer).toEqual({ id: expect.stringMatching(/^[0-9a-f]{32}$/), name: 'Budi', email: 'b@a.com', phone: '6281234567890' });
    expect(body.customer.id).not.toContain('b@a.com');
    expect(body.additional_info).toEqual({ override_notification_url: 'https://api.kelas.test/api/payments/doku/notify' });
  });

  it('tanpa notificationUrl, additional_info tidak dikirim', async () => {
    fetchMock.mockResolvedValue(ok({ response: { payment: { url: 'https://pay.test/x' } } }));
    await client().createCheckout({ ...input, customer: { name: 'B', email: 'b@a.com' } });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).not.toHaveProperty('additional_info');
    expect(body.customer).not.toHaveProperty('phone');
  });

  it.each([
    ['DOKU menolak (400)', () => ({ ok: false, status: 400, text: async () => '{"error":{"code":"invalid_client_id"}}' })],
    ['respons tanpa URL pembayaran', () => ok({ response: { payment: {} } })],
  ])('502 bila %s', async (_, res) => {
    fetchMock.mockResolvedValue(res());
    await expect(client().createCheckout(input)).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('504 bila DOKU tidak menjawab tepat waktu', async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
    await expect(client().createCheckout(input)).rejects.toBeInstanceOf(GatewayTimeoutException);
  });

  it('502 bila koneksi ke DOKU gagal', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(client().createCheckout(input)).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('checkStatus: invoice tidak dikenal (404) → NotFound dengan pesan yang jelas', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 404, text: async () => '{"error":{"code":"data_not_found"}}' });
    await expect(client().checkStatus('INV-X')).rejects.toThrow('Invoice tidak ditemukan di DOKU.');
  });

  it('checkStatus memakai GET tanpa body dan tanpa Digest', async () => {
    fetchMock.mockResolvedValue(ok({ transaction: { status: 'PENDING' } }));
    await client().checkStatus('INV-1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://doku.test/orders/v1/status/INV-1');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    const h = init.headers;
    expect(h.Signature).toBe(
      DokuClient.sign(SECRET, { clientId: CLIENT, requestId: h['Request-Id'], timestamp: h['Request-Timestamp'], target: '/orders/v1/status/INV-1' }),
    );
  });

  it('memakai sandbox bila DOKU_BASE_URL kosong', async () => {
    fetchMock.mockResolvedValue(ok({}));
    await client({ DOKU_BASE_URL: '' }).checkStatus('INV-1');
    expect(fetchMock.mock.calls[0][0]).toBe('https://api-sandbox.doku.com/orders/v1/status/INV-1');
  });
});
