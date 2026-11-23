/**
 * Satu kelas utuh: "Remotion dari Nol" — membuat video dengan kode (React), mulai dari instalasi sampai render.
 *   npm run seed:remotion
 * Berisi modul, lesson (video YouTube dummy + teks & potongan kode), prompt, kamus istilah, checklist, dan kupon. Aman dijalankan
 * ulang (kelas lama dihapus lalu dibuat ulang); menolak bila kelas sudah punya order. Menolak berjalan di produksi.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../src/generated/prisma/client.js';

if (process.env.NODE_ENV === 'production') throw new Error('seed:remotion tidak boleh dijalankan di produksi.');

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SLUG = 'remotion-dari-nol';
const DOCS = 'https://www.remotion.dev/docs';

// ── Bersihkan versi lama ──
const old = await prisma.product.findUnique({ where: { slug: SLUG }, include: { _count: { select: { orderItems: true } } } });
if (old?._count.orderItems) throw new Error(`Kelas "${SLUG}" sudah punya order; hapus order-nya dulu bila ingin membuat ulang.`);
if (old) await prisma.product.delete({ where: { id: old.id } }); // modul, lesson, prompt, kamus, checklist ikut terhapus
await prisma.coupon.deleteMany({ where: { code: 'REMOTION20' } });
await prisma.mediaAsset.deleteMany({ where: { provider: 'YOUTUBE', filename: 'demo-remotion' } });

// Video tutorial sementara: satu video YouTube dummy untuk setiap lesson (ganti dengan video asli nanti).
// durationSec kosong → durasi lesson memakai perkiraan waktu belajar di bawah.
const dummyVideo = await prisma.mediaAsset.create({ data: { kind: 'VIDEO', provider: 'YOUTUBE', ref: process.env.DUMMY_YOUTUBE_ID || '-xP4O_edpDA', filename: 'demo-remotion' } });

// ── Kelas & paket ──
const maxPos = (await prisma.product.aggregate({ _max: { position: true } }))._max.position ?? 0;
const product = await prisma.product.create({
  data: {
    slug: SLUG,
    position: maxPos + 1,
    title: 'Remotion dari Nol: Bikin Video dengan Kode',
    description:
      'Belajar membuat video dengan React memakai Remotion: instalasi, animasi, teks & caption, gambar/video/audio, ' +
      'template yang datanya bisa diganti, sampai render MP4 di laptop maupun di cloud. Cocok untuk kreator yang ingin ' +
      'membuat puluhan video seragam tanpa mengedit satu per satu.',
    coverUrl: 'https://picsum.photos/seed/remotion-dari-nol/1200/630',
    compareAtPrice: 499_000,
    isPublished: true,
    plans: {
      create: [
        { code: 'dasar', name: 'Dasar', tier: 1, price: 199_000 },
        { code: 'pro', name: 'Pro', tier: 2, price: 349_000 },
      ],
    },
  },
});

// ── Kurikulum ──
type Block =
  | { type: 'MARKDOWN'; text: string }
  | { type: 'CALLOUT'; tone: 'info' | 'warning' | 'tip'; text: string }
  | { type: 'CODE'; language: string; code: string; title?: string }
  | { type: 'LINK'; url: string; label: string };
type LessonSeed = {
  slug: string;
  title: string;
  summary: string;
  minutes: number;
  preview?: boolean;
  minTier?: number;
  blocks: Block[];
  resources?: { title: string; url: string }[];
};
type ModuleSeed = { title: string; summary: string; minTier?: number; lessons: LessonSeed[] };

const md = (text: string): Block => ({ type: 'MARKDOWN', text });
const code = (language: string, src: string, title?: string): Block => ({ type: 'CODE', language, code: src.trim(), ...(title ? { title } : {}) });
const tip = (text: string): Block => ({ type: 'CALLOUT', tone: 'tip', text });
const info = (text: string): Block => ({ type: 'CALLOUT', tone: 'info', text });
const warn = (text: string): Block => ({ type: 'CALLOUT', tone: 'warning', text });
const link = (path: string, label: string): Block => ({ type: 'LINK', url: `${DOCS}${path}`, label });

const MODULES: ModuleSeed[] = [
  {
    title: 'Persiapan & Instalasi',
    summary: 'Menyiapkan komputer, membuat proyek pertama, dan mengenal Remotion Studio.',
    lessons: [
      {
        slug: 'apa-itu-remotion', title: 'Apa itu Remotion?', minutes: 6, preview: true,
        summary: 'Video sebagai kode: kapan Remotion cocok dan kapan tidak.',
        blocks: [
          md(`## Video yang ditulis, bukan diedit

Remotion adalah framework untuk membuat video dengan **React**. Setiap frame video adalah komponen React yang
digambar di browser, lalu Remotion merekamnya menjadi MP4.

**Cocok untuk:**
- Video seragam dalam jumlah banyak (testimoni, kutipan, laporan mingguan, promo produk).
- Template yang isinya diganti dari data (nama, angka, warna brand).
- Animasi teks, grafik, dan caption yang presisi sampai ke frame.

**Kurang cocok untuk:** memotong footage panjang secara bebas seperti di CapCut/Premiere. Remotion bisa memakai
footage, tapi kekuatannya ada di grafis dan otomatisasi.`),
          info('Kamu tidak harus jago React. Kelas ini menjelaskan bagian React yang dipakai saja, dan kamu bisa minta Claude menulis kodenya.'),
          link('/', 'Dokumentasi resmi Remotion'),
        ],
      },
      {
        slug: 'menyiapkan-komputer', title: 'Menyiapkan komputer', minutes: 10, preview: true,
        summary: 'Node.js, editor kode, dan terminal.',
        blocks: [
          md(`## Yang perlu dipasang

1. **Node.js versi LTS** (18 atau lebih baru). Unduh dari nodejs.org, pilih versi LTS.
2. **Editor kode**: Visual Studio Code (gratis).
3. **Terminal**: Terminal (macOS), PowerShell/Windows Terminal (Windows), atau terminal bawaan VS Code.

Cek instalasi di terminal:`),
          code('bash', `
node -v   # contoh: v22.11.0
npm -v    # contoh: 10.9.0`),
          tip('Di Windows, tutup lalu buka ulang terminal setelah memasang Node.js supaya perintah node & npm dikenali.'),
          warn('Linux server tanpa tampilan butuh beberapa library sistem untuk browser yang dipakai saat render. Untuk laptop biasa (macOS/Windows) tidak perlu apa-apa lagi.'),
          link('/', 'Persyaratan sistem di dokumentasi'),
        ],
      },
      {
        slug: 'proyek-pertama', title: 'Membuat proyek pertama', minutes: 12, preview: true,
        summary: 'create-video, memilih template, dan menjalankan Studio.',
        blocks: [
          md('## Buat proyek baru\n\nJalankan perintah ini di folder tempat kamu menyimpan proyek, lalu pilih template **Hello World** (atau **Blank** bila ingin mulai kosong):'),
          code('bash', `
npx create-video@latest
cd nama-proyek
npm install
npm run dev`),
          md('Perintah terakhir membuka **Remotion Studio** di browser (biasanya http://localhost:3000). Di sana kamu bisa melihat video, memutar per frame, dan mengubah props secara langsung.'),
          tip('Simpan file di editor → Studio langsung memperbarui tampilan. Tidak perlu render dulu untuk melihat hasil.'),
          link('/', 'Panduan memulai'),
        ],
        resources: [{ title: 'Template resmi Remotion', url: 'https://www.remotion.dev/templates' }],
      },
      {
        slug: 'struktur-proyek', title: 'Mengenal struktur proyek', minutes: 8,
        summary: 'index.ts, Root.tsx, komponen video, dan folder public.',
        blocks: [
          md(`## File-file penting

| File / folder | Isinya |
|---|---|
| \`src/index.ts\` | Titik masuk: mendaftarkan root dengan \`registerRoot\` |
| \`src/Root.tsx\` | Daftar **Composition** (video yang bisa di-render) |
| \`src/HelloWorld.tsx\` | Komponen video itu sendiri |
| \`public/\` | Gambar, video, audio, font yang dipakai video |
| \`remotion.config.ts\` | Pengaturan render (opsional) |`),
          code('tsx', `
// src/index.ts
import { registerRoot } from 'remotion';
import { RemotionRoot } from './Root';

registerRoot(RemotionRoot);`, 'src/index.ts'),
          info('Semua paket Remotion (remotion, @remotion/cli, @remotion/player, dst.) harus versi yang sama persis. Pakai `npx remotion upgrade` untuk menaikkan semuanya sekaligus.'),
        ],
      },
    ],
  },
  {
    title: 'Konsep Dasar',
    summary: 'Frame, Composition, dan cara menyusun adegan.',
    lessons: [
      {
        slug: 'frame-fps-durasi', title: 'Frame, fps, dan durasi', minutes: 8, preview: true,
        summary: 'Cara Remotion menghitung waktu.',
        blocks: [
          md(`## Semua dihitung dalam frame

- **fps** (frame per second): 30 untuk konten sosial media, 60 untuk gerak yang sangat halus.
- **durationInFrames**: panjang video dalam frame. 5 detik di 30 fps = **150 frame**.
- Frame dimulai dari **0**. Frame terakhir = durationInFrames − 1.

Rumus cepat: \`detik × fps = frame\`.`),
          tip('Biasakan menulis durasi sebagai `5 * fps` daripada angka 150, supaya video tetap benar bila fps diubah.'),
        ],
      },
      {
        slug: 'composition', title: 'Composition: mendaftarkan video', minutes: 10,
        summary: 'Ukuran, fps, durasi, dan props bawaan.',
        blocks: [
          md('Setiap video yang bisa di-render didaftarkan sebagai `<Composition>` di `Root.tsx`. Satu proyek boleh punya banyak composition, misalnya versi 9:16 dan 1:1.'),
          code('tsx', `
import { Composition } from 'remotion';
import { Kutipan } from './Kutipan';

export const RemotionRoot: React.FC = () => (
  <>
    <Composition
      id="Kutipan-Reels"
      component={Kutipan}
      durationInFrames={150}
      fps={30}
      width={1080}
      height={1920}
      defaultProps={{ teks: 'Mulai saja dulu.', nama: 'Budi' }}
    />
    <Composition
      id="Kutipan-Feed"
      component={Kutipan}
      durationInFrames={150}
      fps={30}
      width={1080}
      height={1080}
      defaultProps={{ teks: 'Mulai saja dulu.', nama: 'Budi' }}
    />
  </>
);`, 'src/Root.tsx'),
          info('`id` dipakai saat render dari terminal. Gunakan huruf, angka, dan tanda minus.'),
          link('/composition', '<Composition> di dokumentasi'),
        ],
      },
      {
        slug: 'current-frame', title: 'useCurrentFrame & useVideoConfig', minutes: 10,
        summary: 'Membuat tampilan berubah mengikuti waktu.',
        blocks: [
          md('Dua hook paling penting: `useCurrentFrame()` memberi nomor frame saat ini, `useVideoConfig()` memberi fps, ukuran, dan durasi. Semua animasi adalah fungsi dari frame.'),
          code('tsx', `
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';

export const Penghitung: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const detik = Math.floor(frame / fps);

  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', backgroundColor: 'white' }}>
      <h1 style={{ fontSize: 160 }}>{detik}</h1>
    </AbsoluteFill>
  );
};`),
          warn('Jangan memakai setTimeout, setInterval, atau CSS animation/transition. Saat render, frame digambar terpisah dan tidak berurutan — semua gerak harus dihitung dari frame.'),
          link('/use-current-frame', 'useCurrentFrame()'),
        ],
      },
      {
        slug: 'absolute-fill', title: 'AbsoluteFill & tata letak', minutes: 7,
        summary: 'Menumpuk lapisan seperti di aplikasi edit.',
        blocks: [
          md('`<AbsoluteFill>` adalah div yang memenuhi seluruh kanvas. Beberapa AbsoluteFill bertumpuk seperti layer: yang ditulis belakangan ada di atas.'),
          code('tsx', `
<AbsoluteFill>
  <AbsoluteFill style={{ backgroundColor: '#0F172A' }} />            {/* latar */}
  <AbsoluteFill style={{ justifyContent: 'center', padding: 80 }}>   {/* teks */}
    <h1 style={{ color: 'white', fontSize: 96 }}>Judul</h1>
  </AbsoluteFill>
</AbsoluteFill>`),
          tip('Untuk Reels/TikTok, sisakan ±250 px di atas dan ±400 px di bawah agar teks tidak tertutup tombol aplikasi.'),
        ],
      },
      {
        slug: 'sequence-series', title: 'Sequence & Series: menyusun adegan', minutes: 12,
        summary: 'Mengatur kapan sebuah elemen muncul.',
        blocks: [
          md('`<Sequence>` menggeser waktu: di dalamnya, `useCurrentFrame()` mulai dari 0 lagi. `<Series>` menyusun adegan berurutan tanpa menghitung `from` manual.'),
          code('tsx', `
import { Sequence, Series } from 'remotion';

// Muncul di detik ke-1, selama 2 detik (30 fps)
<Sequence from={30} durationInFrames={60}>
  <Judul />
</Sequence>

// Tiga adegan berurutan
<Series>
  <Series.Sequence durationInFrames={90}><Pembuka /></Series.Sequence>
  <Series.Sequence durationInFrames={120}><Isi /></Series.Sequence>
  <Series.Sequence durationInFrames={60}><Penutup /></Series.Sequence>
</Series>`),
          link('/sequence', '<Sequence>'),
          link('/series', '<Series>'),
        ],
      },
    ],
  },
  {
    title: 'Animasi',
    summary: 'interpolate, spring, dan animasi teks.',
    lessons: [
      {
        slug: 'interpolate', title: 'interpolate: dari angka ke angka', minutes: 12,
        summary: 'Fade, geser, dan zoom.',
        blocks: [
          md('`interpolate(frame, [awal, akhir], [nilaiAwal, nilaiAkhir])` mengubah nomor frame menjadi nilai apa pun: opacity, posisi, ukuran.'),
          code('tsx', `
import { interpolate, useCurrentFrame } from 'remotion';

const frame = useCurrentFrame();
const opacity = interpolate(frame, [0, 20], [0, 1], { extrapolateRight: 'clamp' });
const naik = interpolate(frame, [0, 20], [40, 0], { extrapolateRight: 'clamp' });

<h1 style={{ opacity, transform: \`translateY(\${naik}px)\` }}>Halo!</h1>`),
          info('`extrapolateRight: "clamp"` menahan nilai di akhir rentang. Tanpa itu, nilai terus bertambah setelah frame 20.'),
          link('/interpolate', 'interpolate()'),
        ],
      },
      {
        slug: 'spring', title: 'spring: gerak memantul alami', minutes: 10,
        summary: 'Animasi yang terasa hidup.',
        blocks: [
          md('`spring()` menghasilkan angka 0 → 1 dengan gerak fisika (memantul, melambat). Gabungkan dengan `interpolate` untuk ukuran atau posisi.'),
          code('tsx', `
import { spring, useCurrentFrame, useVideoConfig } from 'remotion';

const frame = useCurrentFrame();
const { fps } = useVideoConfig();
const masuk = spring({ frame, fps, config: { damping: 12 } });   // sedikit memantul
const halus = spring({ frame, fps, config: { damping: 200 } });  // tanpa pantulan

<div style={{ transform: \`scale(\${masuk})\` }}>🎉</div>`),
          tip('Untuk menunda spring, kurangi frame-nya: `spring({ frame: frame - 15, fps })` mulai di frame 15.'),
          link('/spring', 'spring()'),
        ],
      },
      {
        slug: 'easing', title: 'Easing: mengatur rasa gerak', minutes: 7,
        summary: 'Masuk pelan, keluar cepat, dan sebaliknya.',
        blocks: [
          code('tsx', `
import { Easing, interpolate } from 'remotion';

const x = interpolate(frame, [0, 30], [-300, 0], {
  easing: Easing.out(Easing.cubic),
  extrapolateRight: 'clamp',
});`),
          md('**Easing.out** = cepat lalu melambat (cocok untuk elemen masuk). **Easing.in** = pelan lalu cepat (cocok untuk elemen keluar). **Easing.inOut** = halus di kedua ujung.'),
          link('/easing', 'Easing'),
        ],
      },
      {
        slug: 'teks-per-kata', title: 'Animasi teks per kata', minutes: 14,
        summary: 'Kata muncul satu per satu seperti caption kreator.',
        blocks: [
          md('Pecah kalimat menjadi kata, lalu beri tiap kata jeda frame yang berbeda.'),
          code('tsx', `
import { AbsoluteFill, spring, useCurrentFrame, useVideoConfig } from 'remotion';

export const KataMuncul: React.FC<{ teks: string }> = ({ teks }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const kata = teks.split(' ');

  return (
    <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 24, padding: 80 }}>
      {kata.map((k, i) => {
        const s = spring({ frame: frame - i * 5, fps, config: { damping: 14 } });
        return (
          <span key={i} style={{ fontSize: 110, fontWeight: 800, opacity: s, transform: \`translateY(\${(1 - s) * 40}px)\` }}>
            {k}
          </span>
        );
      })}
    </AbsoluteFill>
  );
};`),
          tip('Jeda 4–6 frame per kata terasa enak dibaca di 30 fps.'),
        ],
      },
    ],
  },
  {
    title: 'Gambar, Video, Audio & Font',
    summary: 'Memakai aset dari folder public dan font Google.',
    lessons: [
      {
        slug: 'gambar-staticfile', title: 'Gambar & staticFile', minutes: 8,
        summary: 'Menampilkan logo, foto, dan stiker.',
        blocks: [
          md('Taruh file di folder `public/`, lalu panggil dengan `staticFile()`. Gunakan `<Img>` dari Remotion (bukan `<img>` biasa) supaya render menunggu gambar selesai dimuat.'),
          code('tsx', `
import { Img, staticFile } from 'remotion';

<Img src={staticFile('logo.png')} style={{ width: 240 }} />`),
          warn('Jangan menulis "/logo.png" langsung. Selalu lewat staticFile() agar path benar saat render maupun saat di-deploy.'),
          link('/img', '<Img>'),
          link('/staticfile', 'staticFile()'),
        ],
      },
      {
        slug: 'video-footage', title: 'Memakai footage video', minutes: 10,
        summary: 'OffthreadVideo, memotong, dan mempercepat.',
        blocks: [
          code('tsx', `
import { OffthreadVideo, staticFile } from 'remotion';

// Mulai dari detik ke-2 footage, diputar 1,5× lebih cepat, tanpa suara
<OffthreadVideo
  src={staticFile('klip.mp4')}
  startFrom={60}
  playbackRate={1.5}
  muted
  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
/>`),
          info('<OffthreadVideo> mengambil frame dengan tepat saat render. Untuk pratinjau di <Player> di website, <Video> juga bisa dipakai.'),
          link('/offthreadvideo', '<OffthreadVideo>'),
        ],
      },
      {
        slug: 'audio-musik', title: 'Audio, musik & volume', minutes: 9,
        summary: 'Musik latar yang masuk pelan dan SFX tepat waktu.',
        blocks: [
          code('tsx', `
import { Audio, Sequence, interpolate, staticFile } from 'remotion';

// Musik masuk pelan dalam 1 detik, volume maks 30%
<Audio
  src={staticFile('musik.mp3')}
  volume={(f) => interpolate(f, [0, 30], [0, 0.3], { extrapolateRight: 'clamp' })}
/>

// SFX "pop" tepat di frame 45
<Sequence from={45}>
  <Audio src={staticFile('pop.wav')} />
</Sequence>`),
          tip('Musik latar 20–30% biasanya cukup supaya suara orang tetap jelas.'),
          link('/audio', '<Audio>'),
        ],
      },
      {
        slug: 'font-google', title: 'Font dari Google Fonts', minutes: 6,
        summary: 'Memuat font dengan benar sebelum render.',
        blocks: [
          code('bash', 'npx remotion add @remotion/google-fonts'),
          code('tsx', `
import { loadFont } from '@remotion/google-fonts/Inter';

const { fontFamily } = loadFont();

<h1 style={{ fontFamily, fontWeight: 700 }}>Teks dengan Inter</h1>`),
          info('`npx remotion add` memasang paket dengan versi yang sama seperti Remotion di proyekmu.'),
          link('/google-fonts/load-font', '@remotion/google-fonts'),
        ],
      },
    ],
  },
  {
    title: 'Template & Data',
    summary: 'Satu template, ratusan video.',
    lessons: [
      {
        slug: 'props-zod', title: 'Props & schema (Zod)', minutes: 12,
        summary: 'Isi video bisa diubah dari Studio tanpa menyentuh kode.',
        blocks: [
          md('Tentukan bentuk data video dengan **Zod**. Studio lalu menampilkan form untuk mengubah teks, angka, dan warna secara langsung.'),
          code('bash', 'npx remotion add @remotion/zod-types'),
          code('tsx', `
import { z } from 'zod';
import { zColor } from '@remotion/zod-types';

export const kutipanSchema = z.object({
  teks: z.string(),
  nama: z.string(),
  warnaAksen: zColor(),
});

export const Kutipan: React.FC<z.infer<typeof kutipanSchema>> = ({ teks, nama, warnaAksen }) => { /* ... */ };

// Root.tsx
<Composition
  id="Kutipan"
  component={Kutipan}
  schema={kutipanSchema}
  defaultProps={{ teks: 'Mulai saja dulu.', nama: 'Budi', warnaAksen: '#2F86D8' }}
  durationInFrames={150}
  fps={30}
  width={1080}
  height={1920}
/>`),
          link('/schemas', 'Schema & props yang bisa diedit'),
        ],
      },
      {
        slug: 'calculate-metadata', title: 'Durasi otomatis dari data', minutes: 10,
        summary: 'calculateMetadata: panjang video mengikuti isi.',
        blocks: [
          md('Bila panjang video tergantung isi (misalnya jumlah kata), hitung durasinya dengan `calculateMetadata`.'),
          code('tsx', `
<Composition
  id="Caption"
  component={Caption}
  schema={captionSchema}
  defaultProps={{ kata: ['Halo', 'semua', 'apa', 'kabar?'] }}
  fps={30}
  width={1080}
  height={1920}
  calculateMetadata={({ props }) => ({
    durationInFrames: Math.max(60, props.kata.length * 15),
  })}
/>`),
          link('/calculate-metadata', 'calculateMetadata'),
        ],
      },
      {
        slug: 'banyak-video', title: 'Satu template, banyak video', minutes: 12,
        summary: 'Render massal dari file JSON.',
        blocks: [
          md('Simpan data di JSON, lalu render satu per satu dengan props berbeda.'),
          code('json', `
[
  { "teks": "Mulai saja dulu.", "nama": "Budi" },
  { "teks": "Konsisten itu kunci.", "nama": "Siti" }
]`, 'data/kutipan.json'),
          code('bash', `
npx remotion render Kutipan out/budi.mp4 --props='{"teks":"Mulai saja dulu.","nama":"Budi"}'
npx remotion render Kutipan out/siti.mp4 --props='{"teks":"Konsisten itu kunci.","nama":"Siti"}'`),
          tip('Untuk puluhan video, pakai skrip Node (lesson "Render dari kode") supaya tidak mengetik perintah satu per satu.'),
        ],
      },
    ],
  },
  {
    title: 'Render & Publikasi',
    summary: 'Dari Studio ke file MP4.',
    lessons: [
      {
        slug: 'render-cli', title: 'Render dari terminal', minutes: 10,
        summary: 'MP4, kualitas, dan rentang frame.',
        blocks: [
          code('bash', `
# Render composition "Kutipan-Reels" ke MP4 (H.264)
npx remotion render Kutipan-Reels out/kutipan.mp4

# Kualitas lebih tinggi (angka CRF lebih kecil = lebih bagus, file lebih besar)
npx remotion render Kutipan-Reels out/kutipan.mp4 --crf=18

# Hanya frame 0–89 untuk cek cepat
npx remotion render Kutipan-Reels out/cek.mp4 --frames=0-89`),
          info('Render juga bisa dari Studio: tombol Render di kanan atas.'),
          link('/cli/render', 'npx remotion render'),
        ],
      },
      {
        slug: 'thumbnail-still', title: 'Thumbnail dengan still', minutes: 6,
        summary: 'Satu frame sebagai gambar PNG.',
        blocks: [
          code('bash', 'npx remotion still Kutipan-Reels out/thumbnail.png --frame=45'),
          tip('Buat composition khusus thumbnail (durationInFrames={1}) bila desain cover berbeda dari videonya.'),
          link('/cli/still', 'npx remotion still'),
        ],
      },
      {
        slug: 'render-dari-kode', title: 'Render dari kode (Node.js)', minutes: 14,
        summary: 'Otomatiskan render massal.',
        blocks: [
          code('bash', 'npx remotion add @remotion/bundler @remotion/renderer'),
          code('ts', `
import path from 'node:path';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import data from './data/kutipan.json' with { type: 'json' };

const serveUrl = await bundle({ entryPoint: path.resolve('src/index.ts') });

for (const [i, inputProps] of data.entries()) {
  const composition = await selectComposition({ serveUrl, id: 'Kutipan', inputProps });
  await renderMedia({ composition, serveUrl, codec: 'h264', inputProps, outputLocation: \`out/kutipan-\${i + 1}.mp4\` });
  console.log('Selesai', i + 1);
}`, 'render.mjs'),
          info('bundle() cukup dijalankan sekali; hasilnya dipakai untuk semua video.'),
          link('/renderer/render-media', 'renderMedia()'),
        ],
      },
      {
        slug: 'player-di-website', title: 'Memutar di website dengan Player', minutes: 9,
        summary: 'Pratinjau video tanpa render.',
        blocks: [
          code('bash', 'npx remotion add @remotion/player'),
          code('tsx', `
import { Player } from '@remotion/player';
import { Kutipan } from './Kutipan';

<Player
  component={Kutipan}
  inputProps={{ teks: 'Mulai saja dulu.', nama: 'Budi' }}
  durationInFrames={150}
  fps={30}
  compositionWidth={1080}
  compositionHeight={1920}
  style={{ width: 360 }}
  controls
/>`),
          link('/player', '@remotion/player'),
        ],
      },
      {
        slug: 'render-lambda', title: 'Render di cloud dengan Lambda', minutes: 16, minTier: 2,
        summary: 'Render cepat dan paralel di AWS.',
        blocks: [
          md('Remotion Lambda memecah video menjadi bagian kecil dan merendernya bersamaan di AWS Lambda. Cocok untuk render massal atau dari aplikasi web.'),
          code('bash', `
npx remotion add @remotion/lambda
# Setelah kredensial AWS diatur (lihat dokumentasi):
npx remotion lambda functions deploy
npx remotion lambda sites create src/index.ts --site-name=kelas-remotion
npx remotion lambda render <serve-url> Kutipan`),
          warn('Lambda memakai akun AWS-mu sendiri dan dikenai biaya AWS. Pasang batas anggaran (budget alert) sebelum mencoba.'),
          link('/lambda', 'Remotion Lambda'),
        ],
      },
    ],
  },
  {
    title: 'Proyek Akhir: Video Caption Otomatis',
    summary: 'Template video kreator dengan caption per kata, transisi, dan musik.',
    minTier: 2,
    lessons: [
      {
        slug: 'rancang-template', title: 'Merancang template', minutes: 10, minTier: 2,
        summary: 'Adegan, data, dan ukuran.',
        blocks: [
          md(`## Rencana video

1. **Pembuka** (2 detik): judul besar dengan spring.
2. **Isi**: footage + caption per kata dari transkrip.
3. **Penutup** (2 detik): logo + ajakan ("Cek link di bio").

Data template: \`judul\`, \`klip\` (nama file), \`kata: { teks, mulaiMs, selesaiMs }[]\`, \`warnaAksen\`, \`ajakan\`.`),
        ],
      },
      {
        slug: 'caption-dari-transkrip', title: 'Caption dari transkrip', minutes: 18, minTier: 2,
        summary: 'Menampilkan kata sesuai waktu ucapan.',
        blocks: [
          code('tsx', `
import { useCurrentFrame, useVideoConfig } from 'remotion';

type Kata = { teks: string; mulaiMs: number; selesaiMs: number };

export const Caption: React.FC<{ kata: Kata[]; warnaAksen: string }> = ({ kata, warnaAksen }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const ms = (frame / fps) * 1000;
  // Tampilkan 3 kata di sekitar kata yang sedang diucapkan
  const i = kata.findIndex((k) => ms >= k.mulaiMs && ms < k.selesaiMs);
  if (i === -1) return null;
  const tampil = kata.slice(Math.max(0, i - 1), i + 2);

  return (
    <div style={{ position: 'absolute', bottom: 420, width: '100%', textAlign: 'center', fontSize: 84, fontWeight: 800 }}>
      {tampil.map((k) => (
        <span key={k.mulaiMs} style={{ margin: '0 12px', color: k === kata[i] ? warnaAksen : 'white' }}>{k.teks}</span>
      ))}
    </div>
  );
};`),
          tip('Transkrip dengan waktu per kata bisa dibuat dengan alat speech-to-text (mis. Whisper). Remotion juga punya paket @remotion/captions untuk membantu.'),
          link('/captions', '@remotion/captions'),
        ],
      },
      {
        slug: 'transisi', title: 'Transisi antar adegan', minutes: 10, minTier: 2,
        summary: 'Fade dan slide dengan @remotion/transitions.',
        blocks: [
          code('bash', 'npx remotion add @remotion/transitions'),
          code('tsx', `
import { linearTiming, TransitionSeries } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';

<TransitionSeries>
  <TransitionSeries.Sequence durationInFrames={60}><Pembuka /></TransitionSeries.Sequence>
  <TransitionSeries.Transition presentation={slide()} timing={linearTiming({ durationInFrames: 15 })} />
  <TransitionSeries.Sequence durationInFrames={300}><Isi /></TransitionSeries.Sequence>
  <TransitionSeries.Transition presentation={fade()} timing={linearTiming({ durationInFrames: 15 })} />
  <TransitionSeries.Sequence durationInFrames={60}><Penutup /></TransitionSeries.Sequence>
</TransitionSeries>`),
          info('Transisi memakan durasi dari adegan sebelum dan sesudahnya, jadi total video sedikit lebih pendek dari jumlah semua adegan.'),
          link('/transitions', '@remotion/transitions'),
        ],
      },
      {
        slug: 'render-final-lisensi', title: 'Render final, cek kualitas & lisensi', minutes: 9, minTier: 2,
        summary: 'Siap unggah, dan aturan lisensi Remotion.',
        blocks: [
          md(`## Cek sebelum unggah

- Teks tidak tertutup tombol aplikasi (zona aman atas/bawah).
- Suara orang lebih keras dari musik.
- Tidak ada frame kosong di awal/akhir.
- Render dengan \`--crf=18\` untuk unggahan akhir.`),
          warn('Lisensi: Remotion gratis untuk perorangan dan perusahaan kecil; perusahaan yang lebih besar wajib membeli lisensi perusahaan. Cek syarat terbarunya di remotion.dev/license sebelum dipakai untuk bisnis.'),
          { type: 'LINK', url: 'https://www.remotion.dev/license', label: 'Lisensi Remotion' },
        ],
      },
    ],
  },
];

const lessonIds = new Map<string, string>();
let previousLessonId: string | undefined;
for (const [mi, m] of MODULES.entries()) {
  const mod = await prisma.module.create({
    data: { productId: product.id, title: m.title, summary: m.summary, position: mi + 1, minTier: m.minTier ?? 1, isPublished: true },
  });
  for (const [li, l] of m.lessons.entries()) {
    const blocks = l.blocks.map((b, bi) => {
      const { type, ...content } = b;
      return { position: bi + 1, type, content: content as Prisma.InputJsonValue };
    });
    const lesson = await prisma.lesson.create({
      data: {
        moduleId: mod.id, slug: l.slug, title: l.title, summary: l.summary, position: li + 1, type: 'VIDEO', videoAssetId: dummyVideo.id,
        durationSec: l.minutes * 60, minTier: l.minTier ?? 1, isPreview: !!l.preview, isPublished: true,
        // Proyek akhir dikerjakan berurutan
        unlockAfterLessonId: m.minTier === 2 && li > 0 ? previousLessonId : undefined,
        blocks: { create: blocks },
        resources: l.resources ? { create: l.resources.map((r, ri) => ({ ...r, type: 'link', position: ri })) } : undefined,
      },
    });
    lessonIds.set(l.slug, lesson.id);
    previousLessonId = lesson.id;
  }
}
const L = (slug: string) => lessonIds.get(slug)!;

// ── Prompt "Bilang ke Claude" ──
const promptCats: { name: string; prompts: { title: string; description?: string; content: string; lesson?: string; minTier?: number }[] }[] = [
  {
    name: 'Mulai proyek',
    prompts: [
      { title: 'Buat composition baru', lesson: 'composition', content: 'Di proyek Remotion ini, tambahkan composition "{nama}" berukuran {lebar}×{tinggi}, {fps} fps, durasi {detik} detik, dengan komponen baru di src/{Nama}.tsx dan defaultProps {props}.' },
      { title: 'Jelaskan error', content: 'Remotion menampilkan error berikut saat {studio/render}. Jelaskan penyebabnya dengan bahasa sederhana dan perbaiki kodenya:\n\n{tempel error}' },
    ],
  },
  {
    name: 'Animasi',
    prompts: [
      { title: 'Judul masuk memantul', lesson: 'spring', content: 'Buat komponen judul yang masuk dengan spring (sedikit memantul) dari bawah, teks "{judul}", font Inter 800, warna {warna}. Jangan pakai CSS animation; semua dari useCurrentFrame.' },
      { title: 'Caption per kata', lesson: 'teks-per-kata', content: 'Buat komponen caption yang menampilkan kalimat "{kalimat}" kata demi kata, jeda 5 frame per kata, kata kunci "{kata kunci}" diberi warna {warna aksen}.' },
      { title: 'Grafik batang naik', content: 'Buat animasi grafik batang dari data {data} dengan batang tumbuh berurutan memakai spring, label angka ikut menghitung naik.' },
    ],
  },
  {
    name: 'Template & render',
    prompts: [
      { title: 'Ubah jadi template Zod', lesson: 'props-zod', content: 'Ubah komponen {Nama} menjadi template: semua teks, warna, dan nama file media jadi props dengan schema Zod (pakai zColor untuk warna), lalu daftarkan schema di Composition.' },
      { title: 'Skrip render massal', lesson: 'render-dari-kode', content: 'Buat skrip render.mjs yang membaca data/{file}.json lalu merender composition "{id}" untuk setiap item ke folder out/ dengan nama file dari field "{field}". Bundle cukup sekali.' },
      { title: 'Siapkan Lambda', lesson: 'render-lambda', minTier: 2, content: 'Pandu aku menyiapkan Remotion Lambda langkah demi langkah: kredensial AWS minimal, deploy function, membuat site, dan render composition "{id}". Ingatkan soal batas biaya.' },
    ],
  },
];
for (const [ci, c] of promptCats.entries()) {
  const cat = await prisma.promptCategory.create({ data: { productId: product.id, name: c.name, position: ci + 1 } });
  await prisma.prompt.createMany({
    data: c.prompts.map((p, pi) => ({
      categoryId: cat.id, title: p.title, description: p.description, content: p.content, position: pi + 1,
      minTier: p.minTier ?? 1, lessonId: p.lesson ? L(p.lesson) : undefined, isPublished: true, tags: ['remotion'],
    })),
  });
}

// ── Kamus istilah ──
const terms: { term: string; category: string; definition: string; example?: string; lessons?: string[]; minTier?: number }[] = [
  { term: 'Frame', category: 'Dasar', definition: 'Satu gambar dalam video. Remotion menggambar setiap frame sebagai komponen React.', example: 'Mulai animasi judul di frame 15.', lessons: ['frame-fps-durasi'] },
  { term: 'fps', category: 'Dasar', definition: 'Jumlah frame per detik. 30 fps umum untuk media sosial.', example: 'Pakai 30 fps untuk semua composition.', lessons: ['frame-fps-durasi'] },
  { term: 'Composition', category: 'Dasar', definition: 'Video yang terdaftar di Root.tsx lengkap dengan ukuran, fps, durasi, dan props.', example: 'Tambahkan composition 1:1 untuk feed Instagram.', lessons: ['composition'] },
  { term: 'Remotion Studio', category: 'Dasar', definition: 'Aplikasi di browser untuk melihat, memutar per frame, dan mengedit props video.', example: 'Jalankan npm run dev untuk membuka Studio.', lessons: ['proyek-pertama'] },
  { term: 'AbsoluteFill', category: 'Lapisan', definition: 'Wadah yang memenuhi seluruh kanvas; beberapa AbsoluteFill bertumpuk seperti layer.', example: 'Taruh logo di AbsoluteFill paling atas.', lessons: ['absolute-fill'] },
  { term: 'Sequence', category: 'Lapisan', definition: 'Mengatur kapan elemen muncul dan berapa lama; waktu di dalamnya mulai dari 0.', example: 'Tampilkan judul dari frame 30 selama 60 frame.', lessons: ['sequence-series'] },
  { term: 'Series', category: 'Lapisan', definition: 'Menyusun beberapa adegan berurutan tanpa menghitung waktu mulai manual.', lessons: ['sequence-series'] },
  { term: 'interpolate', category: 'Gerak', definition: 'Mengubah rentang frame menjadi rentang nilai (opacity, posisi, ukuran).', example: 'Fade-in judul dari frame 0 sampai 20.', lessons: ['interpolate'] },
  { term: 'spring', category: 'Gerak', definition: 'Animasi berbasis fisika dari 0 ke 1 yang terasa memantul atau melambat alami.', example: 'Beri efek spring saat stiker muncul.', lessons: ['spring'] },
  { term: 'Easing', category: 'Gerak', definition: 'Kurva kecepatan animasi: masuk pelan, keluar cepat, atau halus di kedua ujung.', lessons: ['easing'] },
  { term: 'staticFile', category: 'Format', definition: 'Fungsi untuk memanggil file di folder public dengan path yang benar.', example: 'Ambil logo.png dengan staticFile.', lessons: ['gambar-staticfile'] },
  { term: 'OffthreadVideo', category: 'Format', definition: 'Komponen video yang mengambil frame footage secara tepat saat render.', lessons: ['video-footage'] },
  { term: 'Props', category: 'Teks', definition: 'Data yang dikirim ke video (teks, warna, nama file) sehingga satu template bisa menghasilkan banyak video.', example: 'Ganti nama di props tanpa mengubah kode.', lessons: ['props-zod'] },
  { term: 'Schema (Zod)', category: 'Teks', definition: 'Aturan bentuk props; membuat Studio menampilkan form untuk mengeditnya.', lessons: ['props-zod'] },
  { term: 'CRF', category: 'Format', definition: 'Tingkat kualitas render H.264: angka lebih kecil berarti kualitas lebih tinggi dan file lebih besar.', example: 'Render final dengan --crf=18.', lessons: ['render-cli'] },
  { term: 'Volume curve', category: 'Suara', definition: 'Volume audio yang berubah mengikuti frame, misalnya musik masuk pelan.', example: 'Musik naik dari 0 ke 30% dalam 1 detik.', lessons: ['audio-musik'] },
  { term: 'Lambda', category: 'Format', definition: 'Render di AWS Lambda secara paralel untuk hasil cepat dan massal.', lessons: ['render-lambda'], minTier: 2 },
  { term: 'TransitionSeries', category: 'Transisi', definition: 'Menyusun adegan dengan transisi (fade, slide) di antaranya.', example: 'Pakai slide 15 frame antara pembuka dan isi.', lessons: ['transisi'], minTier: 2 },
];
const termPos = new Map<string, number>();
await prisma.glossaryTerm.createMany({
  data: terms.map((t) => {
    const pos = (termPos.get(t.category) ?? 0) + 1;
    termPos.set(t.category, pos);
    return {
      productId: product.id, term: t.term, category: t.category, definition: t.definition, example: t.example,
      lessonIds: (t.lessons ?? []).map(L), minTier: t.minTier ?? 1, position: pos, isPublished: true,
    };
  }),
});

// ── Checklist kemajuan ──
const checklist: [string, string?][] = [
  ['Node.js & VS Code terpasang', 'menyiapkan-komputer'],
  ['Proyek pertama berjalan di Studio', 'proyek-pertama'],
  ['Membuat composition sendiri', 'composition'],
  ['Membuat animasi dengan interpolate & spring', 'spring'],
  ['Memakai gambar, audio, dan font sendiri', 'audio-musik'],
  ['Mengubah video menjadi template dengan schema', 'props-zod'],
  ['Merender MP4 pertama', 'render-cli'],
  ['Merender banyak video dari JSON', 'render-dari-kode'],
];
await prisma.checklistItem.createMany({
  data: checklist.map(([label, lesson], i) => ({ productId: product.id, label, lessonId: lesson ? L(lesson) : undefined, position: i + 1 })),
});

// ── Kupon peluncuran ──
await prisma.coupon.create({ data: { code: 'REMOTION20', type: 'PERCENT', value: 20, productId: product.id, maxUses: 100 } });

const lessonCount = MODULES.reduce((n, m) => n + m.lessons.length, 0);
console.log(`Kelas "${product.title}" siap: ${MODULES.length} modul, ${lessonCount} lesson, ${promptCats.reduce((n, c) => n + c.prompts.length, 0)} prompt, ${terms.length} istilah, ${checklist.length} checklist.`);
console.log(`Katalog: /api/catalog/${SLUG} · Kupon: REMOTION20 (20%)`);
await prisma.$disconnect();
