/**
 * Perpustakaan kelas demo: resep gaya (dari file .md milik pemilik, STYLE_SEED_DIR), kamus istilah, dan unduhan
 * "Sampel SFX" (folder seed-assets/sampel-sfx-ngedit di-zip & diunggah ke R2; SEED_ASSETS_DIR).
 *   npm run seed:library   → mengganti gaya & kamus di kelas-demo tanpa menyentuh order, akses, atau progres
 * Juga dipanggil oleh seed:demo. Menolak berjalan di produksi.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { seedSfxDownload } from './seed-sfx.js';
import { seedLessonTeaser, seedLessonThumbnail } from './seed-thumbnail.js';
import { loadStyleRecipes } from './style-recipes.js';

export async function seedLibrary(prisma: PrismaClient, productId: string) {
  await prisma.styleSheet.deleteMany({ where: { productId } });
  await prisma.glossaryTerm.deleteMany({ where: { productId } });
  await prisma.mediaAsset.deleteMany({ where: { provider: 'YOUTUBE', filename: 'demo-gaya', styleVideos: { none: {} } } });
  const lessons = await prisma.lesson.findMany({ where: { module: { productId } }, select: { id: true, slug: true } });
  const lessonId = (slug: string) => lessons.filter((l) => l.slug === slug).map((l) => l.id);

  // Perpustakaan gaya: resep dari file .md milik pemilik (dibaca saat seed, tidak disimpan di repo)
  const styleVideo = await prisma.mediaAsset.create({ data: { kind: 'VIDEO', provider: 'YOUTUBE', ref: '-xP4O_edpDA', filename: 'demo-gaya', durationSec: 390 } });
  const recipes = await loadStyleRecipes(process.env.STYLE_SEED_DIR);
  const sheet = await prisma.styleSheet.create({
    data: { productId, title: 'Perpustakaan gaya', description: 'Resep gaya edit siap pakai. Unduh file gayanya, lalu salin promptnya.', position: 1, isPublished: true },
  });
  if (recipes.length) {
    await prisma.styleEntry.createMany({
      data: recipes.map((r, i) => ({ sheetId: sheet.id, position: i + 1, videoAssetId: styleVideo.id, ...r })),
    });
  } else {
    // Tanpa file resep: dua contoh kecil supaya halaman tetap punya isi
    await prisma.styleEntry.createMany({
      data: [
        { sheetId: sheet.id, name: 'Vlog hangat', tagline: 'Hangat dan cepat', group: 'Terang', promptText: 'warna hangat, potongan cepat, teks besar', settings: { temperature: 12 }, tags: ['vlog'], position: 1, fileContent: '# Gaya edit: Vlog hangat\n\nContoh resep.' },
        { sheetId: sheet.id, name: 'Sinematik', tagline: 'Pelan dan dramatis', group: 'Gelap', promptText: 'kontras rendah, letterbox', settings: { letterbox: true }, tags: ['film'], position: 2, minTier: 2 },
      ],
    });
  }

  // Kamus istilah
  await prisma.glossaryTerm.createMany({
    data: [
      { productId, category: 'Dasar', position: 1, isPublished: true, term: 'Cut', definition: 'Perpindahan langsung dari satu klip ke klip berikutnya tanpa efek.', example: 'Potong jeda diam lebih dari 0,5 detik, pakai cut biasa.', lessonIds: lessonId('menyiapkan-proyek') },
      { productId, category: 'Dasar', position: 2, isPublished: true, term: 'B-roll', definition: 'Gambar pendukung yang ditempel di atas video utama untuk memperjelas ucapan.', example: 'Tambahkan B-roll tiap kali aku menyebut aplikasi.' },
      { productId, category: 'Lapisan', position: 1, isPublished: true, term: 'Overlay', definition: 'Lapisan gambar, teks, atau efek di atas video utama.', example: 'Taruh overlay logo kecil di pojok kanan atas.' },
      { productId, category: 'Transisi', position: 1, isPublished: true, term: 'Whip pan', definition: 'Transisi geser cepat dengan efek blur seperti kamera diayun.', example: 'Pakai whip pan saat pindah ke poin berikutnya.' },
      { productId, category: 'Gerak', position: 1, isPublished: true, term: 'Ken Burns', definition: 'Zoom dan geser pelan pada gambar diam supaya terasa hidup.', example: 'Beri efek Ken Burns pelan di semua foto.', minTier: 2, lessonIds: lessonId('color-grading') },
      { productId, category: 'Teks', position: 1, isPublished: true, term: 'Caption', definition: 'Teks ucapan yang muncul mengikuti suara.', example: 'Caption dua baris, kata kunci diberi warna aksen.' },
      { productId, category: 'Suara', position: 1, isPublished: true, term: 'SFX', definition: 'Efek suara pendek (pop, whoosh) untuk menegaskan gerak di layar.', example: 'Tambahkan whoosh pelan di setiap transisi.' },
      { productId, category: 'Format', position: 1, isPublished: true, term: 'Aspect ratio', definition: 'Perbandingan lebar dan tinggi video, mis. 9:16 untuk Reels/TikTok.', example: 'Export 9:16, 1080×1920.' },
      { productId, category: 'Dasar', position: 3, isPublished: false, term: 'Istilah draf', definition: 'Hanya terlihat admin.' },
    ],
  });
  await prisma.product.update({ where: { id: productId }, data: { brandProfileEnabled: true } });
  const sfx = await seedSfxDownload(prisma, productId);
  const thumbnail = await seedLessonThumbnail(prisma, productId, 'menyiapkan-proyek');
  const teaser = await seedLessonTeaser(prisma, productId, 'potong-dan-transisi');
  return { styles: recipes.length || 2, sfx, thumbnail, teaser };
}

// Dijalankan langsung (npm run seed:library)
if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.env.NODE_ENV === 'production') throw new Error('seed:library tidak boleh dijalankan di produksi.');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
  const product = await prisma.product.findUnique({ where: { slug: 'kelas-demo' } });
  if (!product) throw new Error('Kelas "kelas-demo" belum ada; jalankan npm run seed:demo dulu.');
  const r = await seedLibrary(prisma, product.id);
  console.log(`Perpustakaan kelas-demo diperbarui: ${r.styles} gaya, kamus istilah, form brand aktif.`);
  console.log(r.sfx);
  console.log(r.thumbnail);
  console.log(r.teaser);
  await prisma.$disconnect();
}
