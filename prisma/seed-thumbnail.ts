import type { PrismaClient } from '../src/generated/prisma/client.js';
import { StorageService } from '../src/storage/storage.service.js';
import { r2Configured, sampleVideo, uploadToR2 } from './seed-r2.js';

const env = { get: (k: string) => process.env[k], getOrThrow: (k: string) => process.env[k] };
/**
 * Contoh thumbnail gambar dari R2 untuk satu lesson kelas demo (menguji jalur thumbnail dari admin).
 * Gambar SVG dibuat di sini, tidak perlu file. R2 belum diatur → dilewati.
 */
export async function seedLessonThumbnail(prisma: PrismaClient, productId: string, lessonSlug: string): Promise<string> {
  if (!process.env.R2_BUCKET?.trim()) return 'Thumbnail R2 dilewati: R2 belum diatur di .env.';
  const lesson = await prisma.lesson.findFirst({ where: { slug: lessonSlug, module: { productId } }, select: { id: true, title: true } });
  if (!lesson) return `Thumbnail R2 dilewati: lesson ${lessonSlug} tidak ada.`;
  const key = `demo/image/thumbnail-${lessonSlug}.svg`;
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2F86D8"/><stop offset="1" stop-color="#F0609A"/></linearGradient></defs>
<rect width="1280" height="720" fill="url(#g)"/>
<circle cx="640" cy="300" r="90" fill="#fff" opacity=".9"/><path d="M615 255 L615 345 L690 300 Z" fill="#2F86D8"/>
<text x="640" y="500" font-family="Inter, Arial, sans-serif" font-size="64" font-weight="800" fill="#fff" text-anchor="middle">${esc(lesson.title)}</text>
</svg>`);
  const storage = new StorageService(env as never);
  const { url } = await storage.uploadUrl(key, 'image/svg+xml', svg.length);
  const put = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'image/svg+xml' }, body: svg });
  if (!put.ok) throw new Error(`Upload thumbnail ke R2 gagal: HTTP ${put.status}`);
  await prisma.lesson.updateMany({ where: { thumbnailAsset: { ref: key } }, data: { thumbnailAssetId: null } });
  await prisma.mediaAsset.deleteMany({ where: { ref: key } });
  const asset = await prisma.mediaAsset.create({ data: { kind: 'IMAGE', provider: 'R2', ref: key, filename: `thumbnail-${lessonSlug}.svg`, mimeType: 'image/svg+xml', sizeBytes: BigInt(svg.length) } });
  await prisma.lesson.update({ where: { id: lesson.id }, data: { thumbnailAssetId: asset.id } });
  return `Thumbnail R2 dipasang di lesson "${lesson.title}".`;
}

/**
 * Contoh thumbnail VIDEO teaser (klip pendek terpisah dari video lesson) untuk satu lesson kelas demo.
 * Butuh R2 & ffmpeg; selain itu dilewati.
 */
export async function seedLessonTeaser(prisma: PrismaClient, productId: string, lessonSlug: string): Promise<string> {
  if (!r2Configured()) return 'Teaser video dilewati: R2 belum diatur di .env.';
  const lesson = await prisma.lesson.findFirst({ where: { slug: lessonSlug, module: { productId } }, select: { id: true, title: true } });
  if (!lesson) return `Teaser video dilewati: lesson ${lessonSlug} tidak ada.`;
  const key = `demo/video/teaser-${lessonSlug}.mp4`;
  const clip = await sampleVideo(4, 480, 270).catch(() => null);
  if (!clip) return 'Teaser video dilewati: ffmpeg tidak tersedia.';
  await uploadToR2(key, 'video/mp4', clip);
  await prisma.lesson.updateMany({ where: { thumbnailAsset: { ref: key } }, data: { thumbnailAssetId: null } });
  await prisma.mediaAsset.deleteMany({ where: { ref: key } });
  const asset = await prisma.mediaAsset.create({ data: { kind: 'VIDEO', provider: 'R2', ref: key, filename: `teaser-${lessonSlug}.mp4`, mimeType: 'video/mp4', sizeBytes: BigInt(clip.length), durationSec: 4 } });
  await prisma.lesson.update({ where: { id: lesson.id }, data: { thumbnailAssetId: asset.id } });
  return `Teaser video (${(clip.length / 1024).toFixed(0)} KB) dipasang sebagai thumbnail lesson "${lesson.title}".`;
}
