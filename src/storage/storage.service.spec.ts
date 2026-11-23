import { ServiceUnavailableException } from '@nestjs/common';
import { contentDisposition, safeFilename, StorageService } from './storage.service.js';

const env = { R2_ACCOUNT_ID: 'acc123', R2_ACCESS_KEY_ID: 'AKIDTEST', R2_SECRET_ACCESS_KEY: 'secret', R2_BUCKET: 'kelas-media' };
const storage = (over: Record<string, string> = {}) => {
  const values: Record<string, string> = { ...env, ...over };
  return new StorageService({ get: (k: string) => values[k] } as any);
};

// Presign dihitung lokal oleh AWS SDK (tanpa koneksi ke Cloudflare)
describe('StorageService (R2)', () => {
  it('URL baca: endpoint R2 akun, gaya path, berumur sesuai permintaan', async () => {
    const r = await storage().readUrl('video/2026/x/intro.mp4', 600);
    const u = new URL(r.url);
    expect(u.origin).toBe('https://acc123.r2.cloudflarestorage.com');
    expect(u.pathname).toBe('/kelas-media/video/2026/x/intro.mp4');
    expect(u.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(u.searchParams.get('X-Amz-Credential')).toMatch(/^AKIDTEST\/\d{8}\/auto\/s3\/aws4_request$/);
    expect(u.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(r.expiresAt.getTime() - Date.now()).toBeGreaterThan(590_000);
  });

  it('R2_ENDPOINT menggantikan endpoint bawaan (mis. bucket EU)', async () => {
    const u = new URL((await storage({ R2_ENDPOINT: 'https://acc123.eu.r2.cloudflarestorage.com' }).readUrl('a/b.mp4', 60)).url);
    expect(u.origin).toBe('https://acc123.eu.r2.cloudflarestorage.com');
    expect(u.pathname).toBe('/kelas-media/a/b.mp4');
  });

  it('tanpa parameter checksum tambahan (kompatibel R2)', async () => {
    const u = new URL((await storage().readUrl('a/b.mp4', 60)).url);
    expect(u.searchParams.has('x-amz-checksum-mode')).toBe(false);
  });

  it('downloadAs memaksa browser menyimpan file dengan nama aslinya', async () => {
    const u = new URL((await storage().readUrl('file/2026/x/a.zip', 60, 'Preset Ngedit.zip')).url);
    expect(u.searchParams.get('response-content-disposition')).toBe(`attachment; filename="Preset-Ngedit.zip"; filename*=UTF-8''Preset%20Ngedit.zip`);
  });

  it('URL upload menandatangani Content-Type dan ukuran file', async () => {
    const u = new URL((await storage().uploadUrl('video/2026/x/a.mp4', 'video/mp4', 1234)).url);
    expect(u.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
    expect(u.searchParams.get('X-Amz-Expires')).toBe('900');
  });

  it('secret berbeda menghasilkan signature berbeda', async () => {
    const a = new URL((await storage().readUrl('k', 60)).url).searchParams.get('X-Amz-Signature');
    const b = new URL((await storage({ R2_SECRET_ACCESS_KEY: 'lain' }).readUrl('k', 60)).url).searchParams.get('X-Amz-Signature');
    expect(a).not.toBe(b);
  });

  it('503 bila R2 belum dikonfigurasi', async () => {
    const s = storage({ R2_BUCKET: '' });
    expect(s.configured).toBe(false);
    await expect(s.readUrl('k', 60)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('key unik per upload, tidak bisa ditebak, nama file tetap terbaca', () => {
    const a = StorageService.buildKey('VIDEO', 'Materi 01.mp4');
    const b = StorageService.buildKey('VIDEO', 'Materi 01.mp4');
    expect(a).toMatch(/^video\/\d{4}\/[0-9a-f-]{36}\/Materi-01\.mp4$/);
    expect(a).not.toBe(b);
  });
});

describe('nama file aman', () => {
  it.each([
    ['../../etc/passwd', 'passwd'],
    ['C:\\Users\\a\\video.mp4', 'video.mp4'],
    ['Materi – Intro (final).mp4', 'Materi-Intro-final.mp4'],
    ['.env', 'env'],
    ['???', 'file'],
  ])('%j → %j', (input, out) => {
    expect(safeFilename(input)).toBe(out);
  });

  it('tanda kutip di nama tidak merusak header Content-Disposition', () => {
    expect(contentDisposition('a"b.zip')).toBe(`attachment; filename="ab.zip"; filename*=UTF-8''a%22b.zip`);
  });
});
