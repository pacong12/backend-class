/**
 * Unduhan "Sampel SFX" untuk kelas demo: folder seed-assets/sampel-sfx-ngedit di-zip, diunggah ke R2 lewat URL
 * upload bertanda tangan (jalur yang sama dengan admin), lalu dicatat sebagai MediaAsset + Download.
 * Aset ini konten berbayar milik pemilik kelas: tidak disimpan di repo (seed-assets/ diabaikan git).
 * Folder tidak ada atau R2 belum diatur → dilewati dengan pesan, seed lain tetap berjalan.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { StorageService } from '../src/storage/storage.service.js';

const FOLDER = 'sampel-sfx-ngedit';
/** Kunci tetap: dijalankan ulang = file di R2 ditimpa, bukan menumpuk. Awalan demo/ ikut dibersihkan seed:demo. */
const KEY = `demo/file/${FOLDER}.zip`;
const TITLE = 'Sampel SFX';

const env = { get: (k: string) => process.env[k], getOrThrow: (k: string) => process.env[k] };

export async function seedSfxDownload(prisma: PrismaClient, productId: string): Promise<string> {
  const dir = process.env.SEED_ASSETS_DIR ?? resolve(import.meta.dirname, '../seed-assets');
  if (!(await stat(join(dir, FOLDER)).catch(() => null))?.isDirectory()) return `Sampel SFX dilewati: folder ${join(dir, FOLDER)} tidak ada.`;
  if (!process.env.R2_BUCKET?.trim()) return 'Sampel SFX dilewati: R2 belum diatur di .env.';

  // Zip folder (BACA-DULU.txt + 5 subfolder WAV)
  const tmp = await mkdtemp(join(tmpdir(), 'sfx-'));
  const zipPath = join(tmp, `${FOLDER}.zip`);
  try {
    await promisify(execFile)('zip', ['-r', '-q', '-X', zipPath, FOLDER, '-x', '*.DS_Store'], { cwd: dir });
    const body = await readFile(zipPath);

    // Unggah ke R2 lewat URL bertanda tangan (Content-Type & ukuran ikut ditandatangani)
    const storage = new StorageService(env as never);
    const { url } = await storage.uploadUrl(KEY, 'application/zip', body.length);
    const put = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/zip' }, body });
    if (!put.ok) throw new Error(`Upload sampel SFX ke R2 gagal: HTTP ${put.status}`);
    if (!(await storage.exists(KEY))) throw new Error('Upload sampel SFX ke R2 tidak terverifikasi.');

    // Catatan lama (dari run sebelumnya) diganti
    await prisma.download.deleteMany({ where: { asset: { ref: KEY } } });
    await prisma.mediaAsset.deleteMany({ where: { ref: KEY } });
    const asset = await prisma.mediaAsset.create({
      data: { kind: 'FILE', provider: 'R2', ref: KEY, filename: 'Sampel SFX Ngedit.zip', mimeType: 'application/zip', sizeBytes: BigInt(body.length) },
    });
    const group =
      (await prisma.downloadGroup.findFirst({ where: { productId, name: 'Aset' } })) ??
      (await prisma.downloadGroup.create({
        data: { productId, name: 'Aset', position: ((await prisma.downloadGroup.aggregate({ where: { productId }, _max: { position: true } }))._max.position ?? 0) + 1 },
      }));
    const position = ((await prisma.download.aggregate({ where: { groupId: group.id }, _max: { position: true } }))._max.position ?? 0) + 1;
    await prisma.download.create({
      data: {
        groupId: group.id, assetId: asset.id, title: TITLE, position, isPublished: true,
        description: '30 SFX pilihan dalam 5 folder (pop, whoosh, typing, riser, boom), WAV 48 kHz. Baca BACA-DULU.txt setelah diekstrak.',
      },
    });
    return `Sampel SFX diunggah ke R2 (${(body.length / 1024 / 1024).toFixed(1)} MB) dan tersedia di Unduhan → ${group.name}.`;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
