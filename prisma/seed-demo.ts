/**
 * Data contoh untuk pengembangan frontend: satu kelas lengkap + dua akun member.
 *   npm run seed:demo
 * Aman dijalankan ulang (data demo lama dihapus lalu dibuat ulang). Menolak berjalan di produksi.
 */
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import * as argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { seedLibrary } from './seed-library.js';
import { r2Configured, sampleZip, uploadToR2 } from './seed-r2.js';

if (process.env.NODE_ENV === 'production') throw new Error('seed:demo tidak boleh dijalankan di produksi.');

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SLUG = 'kelas-demo';
// Acak tiap seed (dicetak di akhir) kecuali DEMO_PASSWORD diisi; selalu memenuhi aturan password
const PASSWORD = process.env.DEMO_PASSWORD || `Demo-${randomBytes(6).toString('hex')}7`;
const MEMBERS = [
  { email: 'member.dasar@demo.local', name: 'Member Dasar', plan: 'dasar', tier: 1 },
  { email: 'member.pro@demo.local', name: 'Member Pro', plan: 'pro', tier: 2 },
];

// ── Bersihkan data demo lama ──
const old = await prisma.product.findUnique({ where: { slug: SLUG }, include: { _count: { select: { orderItems: true } } } });
if (old?._count.orderItems) throw new Error(`Produk "${SLUG}" sudah punya order; hapus order-nya dulu bila ingin membuat ulang.`);
if (old) await prisma.product.delete({ where: { id: old.id } }); // modul, lesson, prompt, dll. ikut terhapus (cascade)
await prisma.user.deleteMany({ where: { email: { in: MEMBERS.map((m) => m.email) } } });
await prisma.coupon.deleteMany({ where: { code: 'DEMO10' } });
await prisma.mediaAsset.deleteMany({ where: { ref: { startsWith: 'demo/' } } });
await prisma.mediaAsset.deleteMany({ where: { provider: 'YOUTUBE', filename: 'demo-gaya' } });
await prisma.mediaAsset.deleteMany({ where: { provider: 'YOUTUBE', filename: { startsWith: 'demo-video-' } } });

// ── Media (referensi contoh; video Bunny = id embed, file = R2) ──
// Video tutorial sementara: YouTube dummy (bisa diputar & punya thumbnail); ganti dengan video asli nanti
const video = (name: string, durationSec: number) =>
  prisma.mediaAsset.create({ data: { kind: 'VIDEO', provider: 'YOUTUBE', ref: process.env.DUMMY_YOUTUBE_ID || '-xP4O_edpDA', filename: `demo-video-${name}`, durationSec } });
const [vIntro, vDasar1, vDasar2, vPro1] = await Promise.all([video('intro', 180), video('dasar-1', 540), video('dasar-2', 720), video('pro-1', 900)]);
// File contoh sungguhan di R2 (bila R2 diatur), supaya unduhan demo benar-benar bisa dibuka
const presetZip = await sampleZip('preset-warna.txt', 'Contoh isi preset warna (data demo).');
const presetSize = r2Configured() ? await uploadToR2('demo/file/preset-warna.zip', 'application/zip', presetZip) : presetZip.length;
const presetFile = await prisma.mediaAsset.create({
  data: { kind: 'FILE', provider: 'R2', ref: 'demo/file/preset-warna.zip', filename: 'Preset Warna Demo.zip', mimeType: 'application/zip', sizeBytes: presetSize },
});

// ── Produk & paket ──
const product = await prisma.product.create({
  data: {
    slug: SLUG,
    title: 'Kelas Demo: Editing Video dengan AI',
    description: 'Kelas contoh untuk pengembangan. Belajar alur editing dari nol sampai siap unggah.',
    compareAtPrice: 299_000,
    brandProfileEnabled: true, // form "Brand kamu"
    isPublished: true,
    plans: {
      create: [
        { code: 'dasar', name: 'Dasar', tier: 1, price: 149_000 },
        { code: 'pro', name: 'Pro', tier: 2, price: 299_000 },
      ],
    },
  },
});

// ── Kurikulum ──
const m1 = await prisma.module.create({ data: { productId: product.id, title: 'Mulai di Sini', position: 1, isPublished: true } });
const m2 = await prisma.module.create({ data: { productId: product.id, title: 'Teknik Dasar', position: 2, isPublished: true } });
const m3 = await prisma.module.create({ data: { productId: product.id, title: 'Teknik Lanjut (paket Pro)', position: 3, minTier: 2, isPublished: true } });

const intro = await prisma.lesson.create({
  data: {
    moduleId: m1.id, slug: 'selamat-datang', title: 'Selamat datang', position: 1, isPreview: true, isPublished: true,
    videoAssetId: vIntro.id, durationSec: 180,
    blocks: {
      create: [
        { position: 1, type: 'MARKDOWN', content: { text: '## Apa yang akan kamu pelajari\n\nAlur kerja editing dengan bantuan AI, dari ide sampai siap unggah.' } },
        { position: 2, type: 'CALLOUT', content: { tone: 'info', text: 'Lesson ini bisa ditonton gratis sebelum membeli.' } },
      ],
    },
  },
});
const dasar1 = await prisma.lesson.create({
  data: {
    moduleId: m2.id, slug: 'menyiapkan-proyek', title: 'Menyiapkan proyek', position: 1, isPublished: true, videoAssetId: vDasar1.id, durationSec: 540,
    blocks: { create: [{ position: 1, type: 'MARKDOWN', content: { text: 'Siapkan folder proyek dan impor footage.' } }] },
    resources: { create: [{ title: 'Panduan pintasan keyboard', url: 'https://example.com/pintasan', type: 'link', position: 0 }] },
  },
});
await prisma.lesson.create({
  data: {
    moduleId: m2.id, slug: 'potong-dan-transisi', title: 'Potong & transisi', position: 2, isPublished: true, videoAssetId: vDasar2.id, durationSec: 720,
    unlockAfterLessonId: dasar1.id, // terbuka setelah "Menyiapkan proyek" selesai
    blocks: { create: [{ position: 1, type: 'MARKDOWN', content: { text: 'Teknik potong cepat dan transisi halus.' } }] },
  },
});
await prisma.lesson.create({
  data: { moduleId: m2.id, slug: 'draf-belum-terbit', title: 'Lesson draf (hanya terlihat admin)', position: 3, isPublished: false },
});
const pro1 = await prisma.lesson.create({
  data: {
    moduleId: m3.id, slug: 'color-grading', title: 'Color grading otomatis', position: 1, isPublished: true, videoAssetId: vPro1.id, durationSec: 900,
    blocks: { create: [{ position: 1, type: 'MARKDOWN', content: { text: 'Grading warna dengan preset dan AI.' } }] },
  },
});

// ── Prompt ──
const catIde = await prisma.promptCategory.create({ data: { productId: product.id, name: 'Ide & naskah', position: 1 } });
const catEdit = await prisma.promptCategory.create({ data: { productId: product.id, name: 'Editing', position: 2 } });
await prisma.prompt.createMany({
  data: [
    { categoryId: catIde.id, title: 'Ide konten 30 detik', content: 'Buatkan 5 ide video pendek 30 detik tentang {topik} untuk audiens {audiens}.', tags: ['ide', 'short'], position: 1, isPublished: true },
    { categoryId: catIde.id, title: 'Naskah pembuka', content: 'Tulis kalimat pembuka 2 detik yang membuat orang berhenti scroll untuk video tentang {topik}.', tags: ['hook'], position: 2, isPublished: true },
    { categoryId: catEdit.id, title: 'Daftar potongan', content: 'Dari transkrip berikut, tandai bagian yang bisa dipotong agar durasi turun 30%: {transkrip}', tags: ['editing'], position: 1, isPublished: true, lessonId: dasar1.id },
    { categoryId: catEdit.id, title: 'Grading sinematik (Pro)', content: 'Sarankan pengaturan warna sinematik untuk footage {kondisi_cahaya}.', tags: ['warna'], position: 2, isPublished: true, minTier: 2, lessonId: pro1.id },
  ],
});

// ── Unduhan, lembar gaya, checklist ──
const grp = await prisma.downloadGroup.create({ data: { productId: product.id, name: 'Aset', position: 1 } });
await prisma.download.create({ data: { groupId: grp.id, assetId: presetFile.id, title: 'Preset warna', description: 'Butuh R2 terkonfigurasi untuk diunduh.', position: 1, isPublished: true } });
await seedLibrary(prisma, product.id); // perpustakaan gaya & kamus istilah
await prisma.checklistItem.createMany({
  data: [
    { productId: product.id, label: 'Tonton lesson pembuka', position: 1, lessonId: intro.id },
    { productId: product.id, label: 'Siapkan footage pertama', position: 2, lessonId: dasar1.id },
    { productId: product.id, label: 'Unggah video pertama', position: 3 },
  ],
});

// ── Kupon & member ──
await prisma.coupon.create({ data: { code: 'DEMO10', type: 'PERCENT', value: 10, productId: product.id } });
const passwordHash = await argon2.hash(PASSWORD);
for (const m of MEMBERS) {
  await prisma.user.create({
    data: { email: m.email, name: m.name, passwordHash, emailVerifiedAt: new Date(), enrollments: { create: { productId: product.id, planCode: m.plan, tier: m.tier } } },
  });
}

console.log(`Kelas demo siap: /api/catalog/${SLUG}`);
console.log(`Member (password: ${PASSWORD}): ${MEMBERS.map((m) => `${m.email} [${m.plan}]`).join(', ')}`);
console.log('Kupon: DEMO10 (10%)');
await prisma.$disconnect();
