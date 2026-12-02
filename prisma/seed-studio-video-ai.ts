/**
 * Seed kelas utuh: "Studio Video AI: Bikin Video Storytelling dengan Claude Code + Remotion"
 *   npm run seed:studio-ai
 * Dibuat dari spesifikasi folder content-class (01-konsep-kelas, 02-alur-kelas, 05-perpustakaan, materi/modul-1-instalasi).
 * Aman dijalankan ulang: data lama dihapus lalu dibuat ulang jika belum ada order. Menolak berjalan di produksi.
 */
import 'dotenv/config';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { StorageService } from '../src/storage/storage.service.js';

// ── Parser resep gaya lokal (dari content-class/gaya/*.md) ──
const GAYA_DIR = resolve(import.meta.dirname, '../../content-class/gaya');

type LocalRecipe = {
  name: string;
  tagline: string | null;
  description: string | null;
  group: string | null;
  tags: string[];
  fileContent: string;
  minTier: number;
};

async function loadLocalStyleRecipes(): Promise<LocalRecipe[]> {
  const files = await readdir(GAYA_DIR).catch(() => [] as string[]);
  const mdFiles = files.filter((f) => f.endsWith('.md')).sort();
  const recipes: LocalRecipe[] = [];

  for (const file of mdFiles) {
    const md = await readFile(join(GAYA_DIR, file), 'utf8');
    const name = /^# Gaya edit:\s*(.+)$/m.exec(md)?.[1]?.trim();
    if (!name) continue;

    // Tagline = kalimat pertama dari section "Rasa gaya ini" (## 2.)
    const rasaSection = /^## 2\. Rasa gaya ini\n+([\s\S]*?)(?=^## \d+\.)/m.exec(md)?.[1] ?? '';
    const firstLine = rasaSection.split('\n').find((l) => l.trim() && !l.startsWith('#'));
    const tagline = firstLine?.replace(/\*\*/g, '').split('.')[0]?.trim().slice(0, 160) ?? null;

    // Description = sisa section rasa (tanpa baris pertama)
    const restLines = rasaSection.split('\n').filter((l) => l !== firstLine && l.trim());
    const description = restLines.join(' ').replace(/\*\*/g, '').trim().slice(0, 500) || null;

    // Group dari nama file: 01-narasi-bersih → group manual
    const groupMap: Record<string, string> = {
      'narasi-bersih': 'Ringan',
      'timeline-visual': 'Naratif',
      'kartu-data': 'Naratif',
      'cerita-gambar': 'Sinematik',
      'shorts-cepat': 'Ringan',
      'peta-visual': 'Sinematik',
    };
    const slug = file.replace(/^\d+-/, '').replace('.md', '');
    const group = groupMap[slug] ?? null;

    // Tier: file yang namanya mengandung "(Pro)" atau pasal pertama menyebut "tier Pro"
    const minTier = md.includes('**tier Pro**') || name.includes('Pro') ? 2 : 1;

    recipes.push({ name, tagline, description, group, tags: group ? [group.toLowerCase()] : [], fileContent: md, minTier });
  }

  return recipes;
}

if (process.env.NODE_ENV === 'production') {
  throw new Error('seed:studio-ai tidak boleh dijalankan di produksi.');
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
const SLUG = 'studio-video-ai';

// ── Bersihkan versi lama ──
const old = await prisma.product.findUnique({
  where: { slug: SLUG },
  include: { _count: { select: { orderItems: true } } },
});
if (old?._count.orderItems) {
  throw new Error(`Kelas "${SLUG}" sudah punya order; hapus order-nya dulu bila ingin membuat ulang.`);
}
if (old) {
  await prisma.product.delete({ where: { id: old.id } });
}
await prisma.coupon.deleteMany({ where: { code: 'STUDIOAI30' } });
await prisma.mediaAsset.deleteMany({ where: { provider: 'YOUTUBE', filename: 'demo-studio-ai' } });
await prisma.mediaAsset.deleteMany({ where: { filename: { startsWith: 'studio-ai-' } } });
await prisma.mediaAsset.deleteMany({ where: { ref: { startsWith: 'studio-video-ai/' } } });

// Video dummy untuk visualisasi awal
const dummyVideo = await prisma.mediaAsset.create({
  data: {
    kind: 'VIDEO',
    provider: 'YOUTUBE',
    ref: process.env.DUMMY_YOUTUBE_ID || '-xP4O_edpDA',
    filename: 'demo-studio-ai',
    durationSec: 480,
  },
});

// ── Kelas & paket ──
const maxPos = (await prisma.product.aggregate({ _max: { position: true } }))._max.position ?? 0;
const product = await prisma.product.create({
  data: {
    slug: SLUG,
    position: maxPos + 1,
    title: 'Studio Video AI: Bikin Video Storytelling dengan Claude Code + Remotion',
    description:
      'Dari ide sampai video siap upload, tanpa timeline editor dan tanpa harus bisa coding. ' +
      'Dalam 14 hari, kuasai pipeline video AI dengan Claude Code dan Remotion untuk menghasilkan Shorts ' +
      'dan video YouTube panjang bersumber.',
    coverUrl: 'https://picsum.photos/seed/studio-video-ai/1200/630',
    compareAtPrice: 1_200_000,
    isPublished: true,
    brandProfileEnabled: true,
    plans: {
      create: [
        { code: 'dasar', name: 'Dasar', tier: 1, price: 349_000 },
        { code: 'pro', name: 'Pro', tier: 2, price: 699_000 },
      ],
    },
  },
});

// ── Tipe blok & kurikulum ──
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
  type?: 'VIDEO' | 'TEXT';
  preview?: boolean;
  minTier?: number;
  blocks: Block[];
  resources?: { title: string; url: string }[];
  task?: string;
};

type ModuleSeed = {
  title: string;
  summary: string;
  minTier?: number;
  lessons: LessonSeed[];
};

const md = (text: string): Block => ({ type: 'MARKDOWN', text });
const code = (language: string, src: string, title?: string): Block => ({
  type: 'CODE',
  language,
  code: src.trim(),
  ...(title ? { title } : {}),
});
const tip = (text: string): Block => ({ type: 'CALLOUT', tone: 'tip', text });
const info = (text: string): Block => ({ type: 'CALLOUT', tone: 'info', text });
const warn = (text: string): Block => ({ type: 'CALLOUT', tone: 'warning', text });
const link = (url: string, label: string): Block => ({ type: 'LINK', url, label });

const MODULES: ModuleSeed[] = [
  // ── Modul 1 ──
  {
    title: 'Instalasi Kebutuhan',
    summary: 'Memasang semua alat, satu per satu, dan langsung mengetesnya. Mac dan Windows ditunjukkan berdampingan.',
    lessons: [
      {
        slug: 'daftar-kebutuhan',
        title: 'Daftar kebutuhan & cek komputer (spesifikasi, akun, biaya)',
        summary: 'Spesifikasi komputer, akun yang dibutuhkan, dan memastikan komputermu siap.',
        minutes: 8,
        preview: true,
        task: 'Komputer memenuhi syarat',
        blocks: [
          md(`## Spesifikasi Komputer

| Komponen | Minimal | Disarankan |
|---|---|---|
| Sistem | macOS 13+ / Windows 10–11 64-bit | Apple Silicon Mac (M1+) / Windows 11 |
| RAM | 8 GB | 16 GB |
| Disk kosong | 20 GB | 50 GB (SSD) |
| Internet | Stabil untuk unduh awal ±2 GB | Koneksi cepat |

Proyek contoh kelas ini diuji di mesin RAM 8 GB. Bisa berjalan lancar dengan catatan: aplikasi lain ditutup saat render dan memilih model Whisper \`small\`.`),
          md(`## Akun yang Dibutuhkan

1. **Claude** (Pro/Max atau Console): Claude Code bertindak sebagai kru yang menulis kode, menyusun scene, dan merender.
2. **ElevenLabs**: Voiceover otomatis per scene via script \`npm run vo\`. Paket gratis cukup untuk latihan non-komersial.
3. **Node.js, Git, VS Code, ffmpeg**: Fondasi gratis.
4. **Remotion**: Framework video code (gratis untuk individu & bisnis ≤ 3 karyawan).
5. **Whisper**: Transkripsi caption otomatis lokal gratis.`),
          warn('Harga langganan alat pihak ketiga dapat berubah sewaktu-waktu. Cek halaman resmi sebelum mendaftar. Kelas ini tidak memerlukan alat berbayar lain.'),
          tip('Jika RAM komputermu 8 GB, tutup aplikasi berat lain saat proses render dan gunakan model Whisper small.'),
        ],
      },
      {
        slug: 'pasang-nodejs',
        title: 'Pasang Node.js LTS',
        summary: 'Remotion, skrip voiceover, dan skrip caption membutuhkan minimal Node.js 22.18.',
        minutes: 8,
        preview: true,
        task: '`node -v` ≥ 22.18',
        blocks: [
          md(`## Kenapa Butuh Node.js?
Remotion dan skrip otomatisasi di kelas ini ditulis dalam TypeScript modern yang dijalankan langsung oleh Node.js tanpa kompilasi terpisah. Karena itu, wajib menggunakan **Node.js LTS minimal versi 22.18**.

### Pasang Node.js
Cara paling mudah untuk Mac & Windows: buka **[nodejs.org](https://nodejs.org)**, unduh versi **LTS**, dan ikuti wizard instalasi sampai selesai.`),
          code('bash', 'brew install node', 'Mac (Homebrew)'),
          code('powershell', 'winget install OpenJS.NodeJS.LTS', 'Windows (PowerShell)'),
          md(`### Pengujian
Tutup terminal lalu buka jendela terminal baru, kemudian jalankan:`),
          code('bash', `node -v   # contoh output: v24.21.0 (harus >= 22.18)
npm -v    # contoh output: 11.19.0`),
          tip('Jika muncul "command not found", tutup dan buka kembali terminal agar PATH terbaca. Di Windows, bila perlu restart PC sekali.'),
          link('https://nodejs.org', 'Situs Resmi Node.js'),
        ],
      },
      {
        slug: 'pasang-git-vscode',
        title: 'Pasang Git & Visual Studio Code',
        summary: 'Git sebagai tombol undo proyek dan VS Code untuk mengelola berkas.',
        minutes: 8,
        task: '`git --version` + VS Code terbuka',
        blocks: [
          md(`## Kenapa Git & VS Code?
- **Git** = Pengaman proyek. Setiap Claude selesai membuat adegan yang bagus, kita buat titik simpan (commit). Jika langkah berikutnya bermasalah, kita bisa kembali dengan mudah. Di Windows, Claude Code mewajibkan Git for Windows.
- **VS Code** = Editor teks visual untuk melihat susunan file studio dan membuka terminal kerja.`),
          code('bash', `xcode-select --install`, 'Mac (Command Line Tools)'),
          code('powershell', `winget install Git.Git
winget install Microsoft.VisualStudioCode`, 'Windows (PowerShell)'),
          md(`Setelah Git terpasang, atur identitas (cukup sekali):`),
          code('bash', `git config --global user.name "Nama Kamu"
git config --global user.email "email@kamu.com"`),
          code('bash', `git --version
code --version`),
          link('https://code.visualstudio.com', 'Unduh Visual Studio Code'),
        ],
      },
      {
        slug: 'pasang-ffmpeg',
        title: 'Pasang ffmpeg',
        summary: 'Alat untuk inspeksi ffprobe dan normalisasi audio standar -14 LUFS.',
        minutes: 8,
        task: '`ffmpeg -version`',
        blocks: [
          md(`## Kenapa Perlu ffmpeg Lengkap?
Remotion membawa build ffmpeg minimal sendiri, tetapi untuk skrip normalisasi audio ke standar penyiaran YouTube/TikTok (-14 LUFS) kita membutuhkan filter lengkap seperti \`loudnorm\` dan \`alimiter\`.`),
          code('bash', 'brew install ffmpeg', 'Mac (Homebrew)'),
          code('powershell', 'winget install Gyan.FFmpeg', 'Windows (PowerShell)'),
          md(`### Tes Filter Wajib`),
          code('bash', `ffmpeg -version
ffmpeg -hide_banner -filters | grep -E "loudnorm|alimiter"`, 'Mac'),
          code('powershell', `ffmpeg -hide_banner -filters | findstr "loudnorm alimiter"`, 'Windows'),
          info('Pastikan kedua filter (loudnorm & alimiter) muncul di daftar filter output.'),
        ],
      },
      {
        slug: 'pasang-claude-code',
        title: 'Pasang & login Claude Code',
        summary: 'Kru AI kita di terminal: membaca berkas, menulis kode video, dan merender.',
        minutes: 10,
        preview: true,
        task: '`claude` menjawab "halo"',
        blocks: [
          md(`## Kru AI di Terminal
Claude Code adalah agen cerdas yang dapat membaca direktori proyek, membuat komponen video, dan menjalankan build secara mandiri atas persetujuan kita.`),
          code('bash', 'curl -fsSL https://claude.ai/install.sh | bash', 'Mac / Linux'),
          code('powershell', 'irm https://claude.ai/install.ps1 | iex', 'Windows (PowerShell)'),
          md(`### Login dan Verifikasi
Jalankan perintah \`claude\`. Browser akan terbuka untuk login akun Claude Pro/Max atau Claude Console API. Setelah berhasil terhubung, sapa Claude:`),
          code('bash', 'claude --version'),
          tip('Selalu jalankan `claude` di dalam folder proyek kerja (cd nama-proyek), jangan jalankan dari folder Home (~).'),
        ],
      },
      {
        slug: 'akun-elevenlabs',
        title: 'Akun ElevenLabs & API key',
        summary: 'Menyiapkan API key ElevenLabs untuk generator narasi suara otomatis.',
        minutes: 6,
        task: 'Key tersimpan aman',
        blocks: [
          md(`## Voiceover Otomatis
Voiceover tiap scene digenerate oleh skrip \`npm run vo\` yang memanggil API ElevenLabs secara terprogram.

1. Buka [elevenlabs.io](https://elevenlabs.io) dan buat akun.
2. Buka menu **Developers → API Keys → Create API key**.
3. Beri nama \`studio-video-ai\`.
4. Salin key ke catatan pribadi yang aman.`),
          warn('API key bersifat rahasia seperti password. Jangan unggah ke Git atau bagikan ke publik.'),
          info('Paket gratis ElevenLabs mewajibkan atribusi audio ("Voice: ElevenLabs"). Jika untuk monetisasi penuh atau klien, gunakan paket berbayar.'),
          link('https://elevenlabs.io', 'Situs Resmi ElevenLabs'),
        ],
      },
      {
        slug: 'proyek-remotion',
        title: 'Proyek Remotion pertama & membuka Studio',
        summary: 'Membuat proyek Hello World dan melihat video di browser lokal.',
        minutes: 10,
        task: 'Studio terbuka di browser',
        blocks: [
          md(`## Membuka Kanvas Remotion
Setiap frame video di Remotion adalah komponen web yang bisa dipratinjau di browser lewat Remotion Studio.`),
          code('bash', `cd ~/Documents
npx create-video@latest studio-video
cd studio-video
npm install
npm run dev`),
          md(`Buka browser di **http://localhost:3000**. Tekan **Spasi** untuk Play/Pause, dan tombol panah **← / →** untuk pindah per frame.`),
          tip('Buka terminal kedua untuk menjalankan Claude Code berdampingan dengan Remotion Studio yang sedang aktif.'),
        ],
      },
      {
        slug: 'agent-skills',
        title: 'Pasang Agent Skills Remotion',
        summary: 'Memberi buku panduan resmi best practices Remotion kepada Claude.',
        minutes: 6,
        task: 'Skill terbaca oleh Claude',
        blocks: [
          md(`## Membekali Claude dengan Agent Skills
Agar Claude menulis kode Remotion yang presisi, minim error, dan memahami rendering berbasis frame, kita pasangkan paket Agent Skills resmi Remotion dev:`),
          code('bash', 'npx skills add remotion-dev/skills'),
          md(`Uji apakah Claude sudah mengenali ilmunya:`),
          code('text', 'skill Remotion apa saja yang kamu punya di proyek ini?'),
          info('Claude akan melaporkan ketersediaan skill seperti remotion-best-practices dan remotion-captions.'),
        ],
      },
      {
        slug: 'cek-kebutuhan',
        title: 'Tes semuanya: skrip cek-kebutuhan & model Whisper',
        summary: 'Jalankan skrip cek-kebutuhan.mjs dan unduh model Whisper WebGPU lokal.',
        minutes: 8,
        task: '⭐ Semua cek ✔',
        blocks: [
          md(`## Verifikasi Total Sistem
Masukkan API key ElevenLabs ke file \`.env\` di root proyek:
\`\`\`env
ELEVENLABS_API_KEY=key_elevenlabs_kamu
\`\`\`

Jalankan skrip pemeriksa otomatis dari starter-kit:`),
          code('bash', 'node scripts/cek-kebutuhan.mjs'),
          md(`Bila semua item bertanda ✔, maka lingkungan kerjamu sudah 100% siap lanjut ke Modul 2.`),
          tip('Uji juga pengunduhan model Whisper small dengan meminta Claude membuat file uji 3 detik.'),
        ],
      },
    ],
  },

  // ── Modul 2 ──
  {
    title: 'Menyiapkan Studio',
    summary: 'Memahami cara kerja pipeline, lalu membuat folder studio dengan aturan milik sendiri.',
    lessons: [
      {
        slug: 'cara-kerja-pipeline',
        title: 'Cara kerjanya: AI sebagai kru, kamu sutradara',
        summary: 'Membedakan peran sutradara (arahan & QC) dengan kru AI (eksekusi kode).',
        minutes: 8,
        preview: true,
        task: 'Tonton 3 video contoh',
        blocks: [
          md(`## Kru AI, Kamu Sutradaranya
Di kelas ini kita tidak menulis tag HTML/React manual. Kamu bertindak sebagai sutradara: menentukan konsep cerita, memverifikasi keakuratan fakta, mendengarkan intonasi suara, dan menyetujui layout visual. Claude Code bertindak sebagai staf teknis yang merakit komponen dan merender video.`),
        ],
      },
      {
        slug: 'starter-kit',
        title: 'Pasang starter kit: struktur folder studio',
        summary: 'Menata folder naskah, public, src, work, dan export.',
        minutes: 12,
        task: 'Folder naskah/ public/ src/ work/ export/ siap',
        blocks: [
          md(`## Struktur Folder Standar Studio
- \`naskah/\`: naskah markdown & metadata scene JSON.
- \`public/\`: file audio voiceover, SFX, musik, dan aset gambar.
- \`src/\`: komposisi Remotion, gaya, dan komponen visual.
- \`work/\`: cache transkripsi Whisper dan stills pratinjau.
- \`export/\`: hasil render video MP4 final.`),
        ],
      },
      {
        slug: 'claude-md',
        title: 'Menulis CLAUDE.md: channel, penonton, gaya, aturan',
        summary: 'Menanamkan aturan baku ke otak proyek agar Claude selalu konsisten.',
        minutes: 15,
        task: 'CLAUDE.md versi pertama',
        blocks: [
          md(`## Aturan Emas di CLAUDE.md
File \`CLAUDE.md\` adalah instruksi permanen yang dibaca Claude setiap sesi. Isinya meliputi:
1. Profil channel dan target penonton.
2. Pedoman gaya visual (font, palet warna, safe area).
3. Aturan render (-14 LUFS, 30 fps, CRF 18).
4. Larangan merender sebelum mendapat konfirmasi persetujuan sutradara.`),
        ],
      },
      {
        slug: 'ngobrol-dengan-claude',
        title: 'Mengarahkan Claude Code: perintah, persetujuan, mundur dengan git',
        summary: 'Teknik prompt terarah, memeriksa diff, dan rollback aman jika terjadi kesalahan.',
        minutes: 12,
        task: 'Commit pertama',
        blocks: [
          md(`## Kendali Penuh di Tanganmu
Gunakan perintah Git commit setiap ada milestone yang bagus. Jika ada perubahan visual yang tidak sesuai selera, cukup instruksikan: "Kembalikan ke commit terakhir dan jelaskan solusinya".`),
        ],
      },
      {
        slug: 'cara-belajar',
        title: 'Cara memakai kelas ini: checklist, prompt, gaya, kamus, brand',
        summary: 'Memaksimalkan fitur perpustakaan, kamus istilah, dan resep gaya.',
        minutes: 4,
        type: 'TEXT',
        task: 'Isi form "Brand kamu"',
        blocks: [
          md(`## Manfaatkan Fitur Platform
Di menu samping kelas, kamu memiliki akses ke:
- **Perpustakaan Gaya**: 12 resep tampilan siap pakai.
- **Kamus Istilah**: Kata kunci yang tepat saat memberi perintah ke Claude.
- **Form Brand Kamu**: Simpan warna & font channel agar otomatis disuntikkan ke prompt.`),
        ],
      },
    ],
  },

  // ── Modul 3 ──
  {
    title: 'Ide, Riset & Naskah',
    summary: 'Naskah yang enak didengar, bersumber, dan siap diproses mesin.',
    lessons: [
      {
        slug: 'niche-dan-format',
        title: 'Memilih niche & format: Shorts vs YouTube panjang',
        summary: 'Membedakan ritme video vertikal 60 detik vs horizontal storytelling.',
        minutes: 10,
        task: 'Tulis 10 ide, pilih 1 untuk P1',
        blocks: [
          md(`## Format Menentukan Struktur
- **Shorts (9:16, 30–60 dtk)**: Satu ide tunggal, hook instan di 3 detik pertama, tempo cepat.
- **YouTube Panjang (16:9, 3–10 mnt)**: Pembagian bab yang jelas, narasi lebih dalam, variasi visual berkala tiap 5–8 detik.`),
        ],
      },
      {
        slug: 'riset-bersumber',
        title: 'Riset bersumber dengan Claude: Fakta, Satu Sumber, Legenda',
        summary: 'Membuat tabel klaim agar konten akurat dan berintegritas.',
        minutes: 14,
        task: 'Tabel klaim + sumber P1',
        blocks: [
          md(`## Standar Integritas Konten
Tandai setiap poin narasi:
- **[F] Fakta**: Didukung konsensus ilmiah/sejarah.
- **[S] Satu Sumber**: Hanya dari satu klaim/penelitian tertentu.
- **[L] Legenda / Mitos**: Harus diimbangi dengan disclaimer di layar.`),
        ],
      },
      {
        slug: 'struktur-cerita',
        title: 'Struktur storytelling: hook, rasa penasaran, payoff',
        summary: 'Menyusun ritme scene agar penonton betah menonton hingga tuntas.',
        minutes: 12,
        task: 'Kerangka 5–7 scene',
        blocks: [
          md(`## Anatomi Naskah Menarik
1. **Hook**: Melempar pertanyaan atau fenomena tak biasa.
2. **Konteks**: Latar belakang singkat.
3. **Konflik / Misteri**: Mengapa hal ini rumit atau mengejutkan?
4. **Payoff / Solusi**: Jawaban inti yang memuaskan rasa penasaran penonton.`),
        ],
      },
      {
        slug: 'naskah-jadi-scene',
        title: 'Dari naskah ke tabel scene (.md) dan data (.json)',
        summary: 'Memformat naskah menjadi berkas terstruktur yang dibaca skrip otomatis.',
        minutes: 12,
        task: '`naskah/<nama>.md` + `.json`',
        blocks: [
          md(`## Format Naskah untuk Mesin
Simpan narasi dalam bentuk scene berurutan. Setiap scene memiliki teks narasi, arahan visual, dan voiceId ElevenLabs yang akan dieksekusi.`),
        ],
      },
      {
        slug: 'menulis-untuk-telinga',
        title: 'Menulis untuk telinga: angka jadi kata, kalimat pendek, tag emosi',
        summary: 'Menulis narasi yang nyaman didengar saat dibacakan voiceover AI.',
        minutes: 8,
        type: 'TEXT',
        task: 'Revisi naskah dibacakan keras',
        blocks: [
          md(`## Kaidah Bahasa Lisan
- Tulis angka sebagai kata ("tiga ratus juta", bukan "300.000.000").
- Hindari kalimat majemuk bertingkat yang panjang.
- Baca naskahmu bersuara keras sebelum memasukkannya ke generator VO.`),
        ],
      },
      {
        slug: 'judul-dan-thumbnail-awal',
        title: 'Judul & ide thumbnail sejak awal',
        summary: 'Merancang packaging video sebelum produksi visual dimulai.',
        minutes: 6,
        task: '3 opsi judul',
        blocks: [
          md(`## Packaging Dulu, Konten Kemudian
Menentukan judul dan thumbnail sejak awal membantu menjaga fokus visual agar tidak melenceng dari janji cover video.`),
        ],
      },
    ],
  },

  // ── Modul 4 ──
  {
    title: 'Suara & Caption',
    summary: 'Voiceover per scene, caption kata per kata, dan istilah yang selalu benar.',
    lessons: [
      {
        slug: 'memilih-suara',
        title: 'Memilih suara & model ElevenLabs',
        summary: 'Karakter suara yang sesuai dengan niche dan tema video.',
        minutes: 10,
        task: '`voiceId` dipilih',
        blocks: [
          md(`## Karakter Vokal
Pilih voice yang stabil, artikulatif, dan sesuai dengan bobot informasi yang disampaikan. Catat Voice ID untuk dicantumkan di config naskah.`),
        ],
      },
      {
        slug: 'generate-vo',
        title: 'Membuat VO per scene & mengulang satu scene',
        summary: 'Menjalankan skrip otomatisasi penghasil mp3 suara narasi.',
        minutes: 10,
        task: '`public/vo/<nama>/*.mp3`',
        blocks: [
          code('bash', 'npm run vo -- langit-biru', 'Generate Voiceover'),
          md(`Jika ada scene tertentu yang intonasinya kurang pas, kita bisa meregenerate scene tersebut secara terisolasi tanpa memboroskan kuota scene lainnya.`),
        ],
      },
      {
        slug: 'whisper-lokal',
        title: 'Transkripsi lokal dengan Whisper (gratis)',
        summary: 'Mengubah audio menjadi penanda waktu kata per kata tanpa biaya API.',
        minutes: 10,
        task: 'Caption mentah di `work/`',
        blocks: [
          md(`## Whisper WebGPU Lokal
Transkripsi berjalan langsung di browsermu / laptopmu menggunakan model Whisper WebGPU, menghasilkan timestamp presisi hingga milidetik.`),
        ],
      },
      {
        slug: 'glosarium-caption',
        title: 'Glosarium: membuat caption sama persis dengan naskah',
        summary: 'Memperbaiki salah dengar AI pada istilah teknis atau serapan asing.',
        minutes: 10,
        task: 'Caption = naskah, `.srt` jadi',
        blocks: [
          md(`## Koreksi Glosarium Otomatis
Jika Whisper salah mentranskripsi kata ilmiah (misal: "Rayleigh" tertulis "Reli"), cukup masukkan ke kamus glosarium agar dikoreksi otomatis di file caption dan subtitle .srt.`),
        ],
      },
      {
        slug: 'musik-sfx',
        title: 'Musik & SFX: lisensi, volume, kapan pakai',
        summary: 'Menghidupkan suasana tanpa menenggelamkan suara vokal narator.',
        minutes: 8,
        task: 'Pilih 1 musik + catat kredit',
        blocks: [
          md(`## Sound Design
- Terapkan audio ducking (musik mengecil saat vokal berbunyi).
- Gunakan SFX tipis (whoosh, pop, click) untuk memberi bobot pada transisi visual.`),
        ],
      },
    ],
  },

  // ── Modul 5 ──
  {
    title: 'Visual & Gerak',
    summary: 'Komponen visual yang bisa dipakai ulang di semua video.',
    lessons: [
      {
        slug: 'membaca-studio',
        title: 'Membaca Remotion Studio tanpa coding: frame, timeline, props',
        summary: 'Navigasi antarmuka Studio untuk memeriksa komposisi.',
        minutes: 8,
        preview: true,
        blocks: [
          md(`## Anatomi Remotion Studio
Memahami indikator frame saat ini, durasi total, kanvas preview, dan sidebar props untuk mengubah data secara langsung.`),
        ],
      },
      {
        slug: 'resep-gaya',
        title: 'Identitas visual: memakai resep gaya dari Perpustakaan',
        summary: 'Menerapkan palet warna, tipografi, dan gaya layout siap pakai.',
        minutes: 10,
        task: 'Pilih 1 gaya, salin ke folder',
        blocks: [
          md(`## Memilih Identitas Channel
Pilih salah satu dari 12 resep gaya (Clean Pastel, Studio Bersih, Neon Malam, Bold Raksasa, dll.) untuk disalin ke aturan proyek.`),
        ],
      },
      {
        slug: 'kartu-teks',
        title: 'Kartu teks, judul bab, dan label "Sumber"',
        summary: 'Membuat transisi judul dan kartu sumber klaim fakta yang elegan.',
        minutes: 10,
        task: '1 kartu judul + 1 label sumber',
        blocks: [
          md(`## Elemen Teks Storytelling
Animasi kartu judul yang masuk menggunakan kurva spring alami, lengkap dengan label sitasi sumber di pojok layar.`),
        ],
      },
      {
        slug: 'caption-layar',
        title: 'Caption di layar & area aman 9:16',
        summary: 'Menampilkan teks kata aktif dengan highlight warna di area aman vertikal.',
        minutes: 10,
        task: 'Caption tampil di Studio',
        blocks: [
          md(`## Safe Zone 9:16
Pastikan teks caption tidak tertutup tombol like, komentar, atau judul di antarmuka aplikasi TikTok/Shorts.`),
        ],
      },
      {
        slug: 'infografis',
        title: 'Infografis: angka, garis waktu, perbandingan',
        summary: 'Visualisasi data yang bergerak sinkron dengan ketukan narasi suara.',
        minutes: 12,
        task: '1 infografis untuk P1',
        blocks: [
          md(`## Data Bergerak
Angka yang menghitung naik dan garis waktu yang terisi perlahan memberi impresi profesional pada video edukasi.`),
        ],
      },
      {
        slug: 'peta-sederhana',
        title: 'Peta sederhana: rute, titik, label',
        summary: 'Menunjukkan lokasi geografis atau alur perpindahan objek.',
        minutes: 10,
        task: '1 peta (bila relevan)',
        blocks: [
          md(`## Elemen Peta
Animasi titik lokasi dan jalur bergaris putus-putus untuk memperjelas konteks wilayah dalam cerita.`),
        ],
      },
      {
        slug: 'ilustrasi-karakter',
        title: 'Ikon, karakter ilustrasi, & aturan label ILUSTRASI',
        summary: 'Ilustrasi tokoh dengan etika disclaimer visual yang bertanggung jawab.',
        minutes: 10,
        task: '1 ikon/karakter ilustrasi',
        blocks: [
          md(`## Karakter & Disclaimer
Bila menampilkan tokoh nyata dalam gaya ilustrasi/kartun, sertakan label ILUSTRASI untuk menjaga kredibilitas tayangan.`),
        ],
      },
    ],
  },

  // ── Modul 6 ──
  {
    title: 'Proyek 1: Shorts 60 Detik',
    summary: 'Seluruh pipeline dari awal sampai akhir, ditayangkan langsung tanpa dipotong.',
    lessons: [
      {
        slug: 'p1-brief',
        title: 'Brief & naskah final (topikmu sendiri)',
        summary: 'Menyiapkan materi Shorts pertama di niche pilihanmu.',
        minutes: 8,
        task: 'Naskah disetujui',
        blocks: [
          md(`## Eksekusi Shorts Pertama
Siapkan naskah 45–60 detik dengan topik pilihanmu sendiri, lalu susun scene dan tabel klaimnya.`),
        ],
      },
      {
        slug: 'p1-timeline',
        title: 'Usulan timeline dari Claude & cara menyetujuinya',
        summary: 'Meminta Claude merancang alur durasi visual sebelum menulis kode.',
        minutes: 8,
        task: 'Timeline disetujui',
        blocks: [
          md(`## Validasi Alur Sebelum Eksekusi
Minta Claude mengusulkan urutan durasi scene dan transisi. Setelah disetujui, baru perintahkan perakitan kode.`),
        ],
      },
      {
        slug: 'p1-susun',
        title: 'Menyusun scene & cek dengan stills',
        summary: 'Memeriksa layout setiap adegan secara cepat lewat render stills JPEG.',
        minutes: 12,
        task: 'Stills tiap scene dicek',
        blocks: [
          md(`## Cek Cepat Tanpa Render Video
Render tangkapan layar diam (stills) di tengah tiap scene untuk memeriksa teks terpotong atau typo dalam hitungan detik.`),
        ],
      },
      {
        slug: 'p1-revisi',
        title: 'Revisi ala klien: memberi feedback yang dimengerti AI',
        summary: 'Memberi instruksi koreksi yang presisi per detik tanpa merusak scene lain.',
        minutes: 10,
        task: 'Minimal 1 putaran revisi',
        blocks: [
          md(`## Seni Mengarahkan Koreksi
Sebutkan nomor scene dan detik masalah secara spesifik agar AI hanya mengubah bagian yang perlu diperbaiki.`),
        ],
      },
      {
        slug: 'p1-render',
        title: 'Render, normalisasi -14 LUFS, simpan ke export/',
        summary: 'Mengekspor video vertikal dengan kualitas dan tingkat kenyaringan standar.',
        minutes: 8,
        task: '⭐ P1 ter-export (v01)',
        blocks: [
          code('bash', 'npm run render:p1 && npm run loudnorm', 'Render & Normalisasi'),
          md(`Video siap diputar di ponsel dan diperiksa kejernihan audio serta keterbacaan captionnya.`),
        ],
      },
    ],
  },

  // ── Modul 7 ──
  {
    title: 'Proyek 2: Video YouTube & Rilis',
    summary: 'Skala ke 3–10 menit, kontrol kualitas, lalu tayang.',
    lessons: [
      {
        slug: 'p2-struktur-bab',
        title: 'Dari 60 detik ke 3–10 menit: struktur bab & ritme',
        summary: 'Mengembangkan narasi panjang dengan variasi scene yang dinamis.',
        minutes: 10,
        task: 'Naskah P2 (8–14 scene)',
        blocks: [
          md(`## Struktur Video Panjang
Membagi video 3–10 menit ke dalam bab-bab tematis agar penonton tetap terlibat dan retensi tayangan tinggi.`),
        ],
      },
      {
        slug: 'p2-proyek-panjang',
        title: 'Mengelola proyek panjang: scene per file, bundle, stills',
        summary: 'Organisasi file modular agar proyek tetap ringan dan mudah diedit.',
        minutes: 12,
        task: 'Semua scene tersusun',
        blocks: [
          md(`## Komposisi Modular
Pisahkan masing-masing scene ke file tersendiri dalam \`src/scenes/\` sehingga proses render dan debug berjalan cepat.`),
        ],
      },
      {
        slug: 'p2-render-qc',
        title: 'Render panjang & checklist QC',
        summary: 'Proses render video horizontal dan pemeriksaan daftar kendali mutu.',
        minutes: 10,
        task: 'QC lulus',
        blocks: [
          md(`## Quality Control (QC)
Periksa kelayakan video: resolusi 1080p, audio -14 LUFS, tidak ada audio clipping, dan label sitasi tampil tepat waktu.`),
        ],
      },
      {
        slug: 'thumbnail',
        title: 'Thumbnail dari still + teks',
        summary: 'Mengekspor frame terbaik dari video dan menambahkan tipografi pemikat klik.',
        minutes: 10,
        task: '2 opsi thumbnail',
        blocks: [
          md(`## Thumbnail Menarik
Gunakan still beresolusi tinggi langsung dari kanvas Remotion dan padukan dengan teks ringkas 3–4 kata.`),
        ],
      },
      {
        slug: 'rilis',
        title: 'Upload: judul, deskripsi, sumber, kredit, subtitle .srt',
        summary: 'Mengunggah video ke YouTube dengan metadata lengkap dan transkrip resmi.',
        minutes: 8,
        task: '⭐ P1 & P2 tayang (kirim link)',
        blocks: [
          md(`## Publikasi ke Dunia Nyata
Unggah video karyamu ke platform media sosial, sematkan file subtitle .srt untuk SEO, dan cantumkan kredit sumber data.`),
        ],
      },
      {
        slug: 'debug',
        title: 'Kalau error atau Claude salah arah: cara keluar dari masalah',
        summary: 'Panduan troubleshooting praktis saat menghadapi error tak terduga.',
        minutes: 10,
        blocks: [
          md(`## Panduan Darurat
Langkah-langkah yang harus diambil jika Studio macet, dependensi konflik, atau instruksi Claude berputar-putar.`),
        ],
      },
    ],
  },

  // ── Modul 8 (Pro) ──
  {
    title: 'Visual Lanjutan (Pro)',
    summary: 'Elemen yang membuat channel terasa mahal: maskot, peta terbang, karakter, dan 3D.',
    minTier: 2,
    lessons: [
      {
        slug: 'maskot-lipsync',
        title: 'Maskot channel dengan mulut bergerak mengikuti VO',
        summary: 'Menghidupkan karakter 2D dengan visualisasi gelombang frekuensi suara.',
        minutes: 14,
        minTier: 2,
        task: 'Maskot di pojok scene',
        blocks: [
          md(`## Maskot Responsif Audio
Menggunakan hook audio Remotion untuk menggerakkan bentuk mulut karakter secara sinkron saat narator berbicara.`),
        ],
      },
      {
        slug: 'peta-terbang',
        title: 'Peta terbang & peta cat air (tile offline, rute, kamera)',
        summary: 'Pergerakan kamera dramatis di atas peta tekstur gaya cat air.',
        minutes: 14,
        minTier: 2,
        task: '1 scene peta terbang',
        blocks: [
          md(`## Peta Sinematik
Teknik zoom dan panning kamera halus di atas peta geografi untuk memperkuat narasi sejarah dan perjalanan.`),
        ],
      },
      {
        slug: 'karakter-cast-sheet',
        title: 'Karakter konsisten: cast sheet & stickman bergaya',
        summary: 'Menjaga bentuk dan proporsi visual tokoh di seluruh seri video.',
        minutes: 14,
        minTier: 2,
        task: 'Cast sheet 3 karakter',
        blocks: [
          md(`## Karakter Konsisten
Membuat cast sheet sederhana agar gaya karakter figuran dan tokoh utama konsisten di setiap episode yang diproduksi.`),
        ],
      },
      {
        slug: '3d-ringan',
        title: '3D ringan untuk adegan pembuka (@remotion/three)',
        summary: 'Mengintegrasikan objek 3D Three.js berbobot ringan ke kanvas Remotion.',
        minutes: 12,
        minTier: 2,
        task: '1 adegan 3D (opsional)',
        blocks: [
          md(`## Grafis Tiga Dimensi
Memasukkan model 3D CC0 (seperti buku, koin, bola dunia) yang berputar halus sebagai pembuka visual adegan.`),
        ],
      },
    ],
  },

  // ── Modul 9 (Pro) ──
  {
    title: 'Produksi Seri & Bisnis (Pro)',
    summary: 'Dari satu video menjadi channel/produk yang berjalan rutin dan menghasilkan.',
    minTier: 2,
    lessons: [
      {
        slug: 'template-seri',
        title: 'Template seri: satu dunia visual untuk banyak episode',
        summary: 'Membangun arsitektur template yang siap diisi naskah baru berkali-kali.',
        minutes: 12,
        minTier: 2,
        task: 'Template episode berikutnya',
        blocks: [
          md(`## Efisiensi Skala Besar
Cukup ganti file \`naskah.json\`, seluruh komposisi video, transisi, dan caption akan otomatis merakit dirinya sendiri.`),
        ],
      },
      {
        slug: 'batch-otomatis',
        title: 'Batch: banyak video dari satu data, render massal',
        summary: 'Merender belasan Shorts sekaligus secara terprogram dari berkas JSON.',
        minutes: 12,
        minTier: 2,
        task: '3 Shorts dari 1 data',
        blocks: [
          md(`## Otomatisasi Batch Render
Skrip CLI untuk merender antrean video secara paralel tanpa perlu menunggu satu per satu di depan layar.`),
        ],
      },
      {
        slug: 'sop-mingguan',
        title: 'SOP mingguan & bekerja dengan tim/VA',
        summary: 'Alur kerja delegasi riset dan produksi konten video rutin.',
        minutes: 10,
        type: 'TEXT',
        minTier: 2,
        task: 'Kalender 4 minggu',
        blocks: [
          md(`## Standar Operasional Prosedur (SOP)
Jadwal mingguan dari ide awal, riset sumber, review draft, hingga jadwal posting rutin tanpa burnout.`),
        ],
      },
      {
        slug: 'jual-jasa',
        title: 'Menjual jasa video explainer: paket, harga, revisi, lisensi',
        summary: 'Monetisasi keahlian pipeline video AI untuk melayani pesanan klien institusi & kreator.',
        minutes: 12,
        minTier: 2,
        task: '1 penawaran jasa',
        blocks: [
          md(`## Menawarkan Solusi Explainer
Cara menyusun paket jasa video bernilai tinggi, menentukan batasan revisi, dan transparansi lisensi komersial.`),
        ],
      },
    ],
  },
];

// ── Simpan Modul & Lesson ──
const lessonIds = new Map<string, string>();
const checklistTasks: { label: string; slug: string }[] = [];

for (const [mi, m] of MODULES.entries()) {
  const mod = await prisma.module.create({
    data: {
      productId: product.id,
      title: m.title,
      summary: m.summary,
      position: mi + 1,
      minTier: m.minTier ?? 1,
      isPublished: true,
    },
  });

  let prevLessonIdInModule: string | undefined = undefined;

  for (const [li, l] of m.lessons.entries()) {
    const isSequential = mi === 5 || mi === 6; // Modul 6 dan Modul 7 berurutan
    const unlockAfterId = isSequential && li > 0 ? prevLessonIdInModule : undefined;

    const lesson = await prisma.lesson.create({
      data: {
        moduleId: mod.id,
        slug: l.slug,
        title: l.title,
        summary: l.summary,
        position: li + 1,
        type: l.type ?? 'VIDEO',
        videoAssetId: l.type === 'TEXT' ? undefined : dummyVideo.id,
        durationSec: l.minutes * 60,
        minTier: l.minTier ?? m.minTier ?? 1,
        isPreview: !!l.preview,
        isPublished: true,
        unlockAfterLessonId: unlockAfterId,
        blocks: {
          create: l.blocks.map((b, bi) => ({
            position: bi + 1,
            type: b.type,
            content: b as unknown as Prisma.InputJsonValue,
          })),
        },
        resources: l.resources
          ? {
              create: l.resources.map((r, ri) => ({
                ...r,
                type: 'link',
                position: ri + 1,
              })),
            }
          : undefined,
      },
    });

    lessonIds.set(l.slug, lesson.id);
    prevLessonIdInModule = lesson.id;

    if (l.task) {
      checklistTasks.push({ label: l.task, slug: l.slug });
    }
  }
}

const L = (slug: string) => lessonIds.get(slug);

// ── Checklist Kelas ──
await prisma.checklistItem.createMany({
  data: checklistTasks.map((t, i) => ({
    productId: product.id,
    label: t.label,
    lessonId: L(t.slug),
    position: i + 1,
  })),
});

// ── Prompt Perpustakaan ("Bilang ke Claude") ──
const promptCategories = [
  {
    name: 'Instalasi & studio',
    prompts: [
      {
        title: 'Cek instalasi',
        lesson: 'cek-kebutuhan',
        content:
          'Jalankan `node scripts/cek-kebutuhan.mjs`, jelaskan setiap baris ✘ dengan bahasa sederhana, lalu pandu aku memperbaikinya satu per satu. Jangan mengubah apa pun tanpa izin.',
      },
      {
        title: 'Uji Whisper',
        lesson: 'cek-kebutuhan',
        content:
          'Buat audio uji 3 detik dengan ffmpeg ke work/uji.wav, transkripsi dengan @remotion/whisper-webgpu model small bahasa id, laporkan apakah model terunduh dan WebGPU didukung.',
      },
      {
        title: 'Kenalan dengan proyek',
        lesson: 'starter-kit',
        content:
          'Baca CLAUDE.md dan struktur folder proyek ini. Ringkas dalam 10 poin: alur kerja, aturan wajib, dan perintah pipeline. Jangan mengubah file.',
      },
      {
        title: 'Isi CLAUDE.md dari brand',
        lesson: 'claude-md',
        content:
          'Ini profil brand-ku: {tempel dari form Brand}. Perbarui bagian "Tentang project" dan "Gaya visual" di CLAUDE.md. Tunjukkan diff dulu sebelum menyimpan.',
      },
      {
        title: 'Simpan progres',
        lesson: 'ngobrol-dengan-claude',
        content:
          'Cek `git status`, ringkas perubahan sejak commit terakhir, lalu commit dengan pesan yang jelas.',
      },
      {
        title: 'Batalkan perubahan terakhir',
        lesson: 'ngobrol-dengan-claude',
        content:
          'Perubahan terakhirmu merusak {scene}. Kembalikan file yang berubah ke commit terakhir, lalu jelaskan apa yang salah sebelum mencoba lagi.',
      },
    ],
  },
  {
    name: 'Riset & naskah',
    prompts: [
      {
        title: '10 ide video',
        lesson: 'niche-dan-format',
        content:
          'Beri 10 ide video {format} untuk channel {niche} dengan penonton {penonton}. Untuk tiap ide: hook 1 kalimat, kenapa orang penasaran, dan bahan visual yang mungkin.',
      },
      {
        title: 'Tabel klaim bersumber',
        lesson: 'riset-bersumber',
        content:
          'Riset topik {topik}. Buat tabel klaim: #, klaim, status (F = fakta diterima ahli, S = satu sumber, L = legenda/diragukan), sumber spesifik (judul, bab/halaman). Jangan mengarang sumber; tulis "tidak yakin" bila ragu.',
      },
      {
        title: 'Kerangka cerita',
        lesson: 'struktur-cerita',
        content:
          'Dari tabel klaim ini, susun {n} scene: hook, konteks, konflik, twist, payoff, ajakan. Tiap scene ≤ {detik} detik.',
      },
      {
        title: 'Naskah ke scene',
        lesson: 'naskah-jadi-scene',
        content:
          'Ubah naskah ini menjadi naskah/{nama}.md (tabel # · scene · narasi · visual · sumber) dan naskah/{nama}.json dengan voiceId {id}. Tulis angka sebagai kata.',
      },
      {
        title: 'Rapikan untuk telinga',
        lesson: 'menulis-untuk-telinga',
        content:
          'Revisi narasi supaya enak didengar: kalimat ≤ 20 kata, angka jadi kata, tanpa singkatan, tanpa mengubah fakta.',
      },
      {
        title: 'Judul & thumbnail',
        lesson: 'judul-dan-thumbnail-awal',
        content:
          'Beri 3 judul (≤ 60 karakter) dan 3 konsep thumbnail (teks ≤ 4 kata + visual) untuk video ini. Jangan clickbait yang menyesatkan.',
      },
    ],
  },
  {
    name: 'Suara & caption',
    prompts: [
      {
        title: 'Buat voiceover',
        lesson: 'generate-vo',
        content: 'Jalankan `npm run vo -- {nama}`. Laporkan durasi tiap scene dan scene yang gagal.',
      },
      {
        title: 'Ulang satu scene',
        lesson: 'generate-vo',
        content:
          'Ubah narasi scene {id} menjadi "{teks}", perbarui .json, lalu buat ulang VO untuk scene itu saja.',
      },
      {
        title: 'Transkripsi semua scene',
        lesson: 'whisper-lokal',
        content:
          'Transkripsi semua mp3 di public/vo/{nama}/ dengan model small bahasa id ke work/{nama}/captions/.',
      },
      {
        title: 'Samakan caption dengan naskah',
        lesson: 'glosarium-caption',
        content:
          'Bandingkan caption dengan naskah kata per kata. Tambahkan entri GLOSARIUM untuk setiap perbedaan, jalankan `npm run captions -- {nama}`, ulangi sampai sama persis.',
      },
    ],
  },
  {
    name: 'Visual',
    prompts: [
      {
        title: 'Revisi pakai gaya',
        lesson: 'resep-gaya',
        content:
          'Revisi video {nama} pakai gaya {nama gaya} (file gaya terlampir). Pertahankan isi, suara, dan urutan; ganti tampilan & gerak saja. Tunjukkan stills dulu.',
      },
      {
        title: 'Kartu judul bab',
        lesson: 'kartu-teks',
        content:
          'Buat kartu judul bab "{judul}" sesuai gaya di CLAUDE.md, masuk dengan spring, tahan {detik} detik.',
      },
      {
        title: 'Label sumber',
        lesson: 'kartu-teks',
        content:
          'Tambahkan label "Sumber: {sumber}" di setiap scene yang berisi klaim fakta, sesuai tabel klaim di naskah.',
      },
      {
        title: 'Infografis',
        lesson: 'infografis',
        content:
          'Buat infografis {jenis: angka/garis waktu/perbandingan} dari data {data}, sinkron dengan kata "{kata}" di VO.',
      },
      {
        title: 'Peta rute',
        lesson: 'peta-sederhana',
        content:
          'Buat peta sederhana {wilayah} dengan rute {A} → {B}, titik bergerak mengikuti VO scene {id}.',
      },
      {
        title: 'Ikon & karakter',
        lesson: 'ilustrasi-karakter',
        content:
          'Buat {ikon/karakter} {deskripsi} sebagai ilustrasi flat sesuai gaya di CLAUDE.md. Bila menggambarkan orang nyata, pasang badge ILUSTRASI dan gambarkan dengan sopan.',
      },
    ],
  },
  {
    name: 'Produksi & rilis',
    prompts: [
      {
        title: 'Usulkan timeline',
        lesson: 'p1-timeline',
        content:
          'Usulkan timeline video {nama}: scene, durasi, visual, SFX, musik. TUNGGU persetujuanku. Tanyakan hal yang belum jelas.',
      },
      {
        title: 'Cek dengan stills',
        lesson: 'p1-susun',
        content:
          'Bundle sekali, render still di tengah tiap scene (scale 0.4, jpeg) ke work/{nama}/stills/, lalu periksa teks terpotong dan area aman.',
      },
      {
        title: 'Feedback revisi',
        lesson: 'p1-revisi',
        content:
          'Revisi: scene {id} detik {t}: {masalah}. Yang kuinginkan: {keinginan}. Jangan ubah scene lain.',
      },
      {
        title: 'Render final',
        lesson: 'p1-render',
        content:
          'Render {komposisi} sesuai spesifikasi export di CLAUDE.md, normalisasi -14 LUFS, simpan sebagai versi baru di export/, lalu laporkan durasi, ukuran, dan loudness.',
      },
      {
        title: 'QC video panjang',
        lesson: 'p2-render-qc',
        content:
          'Jalankan checklist QC pada export/{file}: ffprobe, loudness, typo di teks layar, label sumber & ILUSTRASI, transisi kosong. Laporkan per poin.',
      },
      {
        title: 'Thumbnail',
        lesson: 'thumbnail',
        content:
          'Buat 2 thumbnail 1280×720 dari frame {frame} dengan teks "{teks}", simpan ke export/thumbnail/.',
      },
      {
        title: 'Deskripsi upload',
        lesson: 'rilis',
        content:
          'Tulis deskripsi YouTube: ringkasan 2 kalimat, bab dengan timestamp, daftar sumber, kredit musik/suara.',
      },
      {
        title: 'Jelaskan error',
        lesson: 'debug',
        content:
          'Muncul error ini saat {studio/render}: {error}. Jelaskan penyebabnya dengan bahasa sederhana dulu, lalu usulkan perbaikan.',
      },
    ],
  },
  {
    name: 'Pro',
    prompts: [
      {
        title: 'Maskot lip-sync',
        lesson: 'maskot-lipsync',
        minTier: 2,
        content:
          'Buat maskot {deskripsi} di pojok kanan bawah, mulut bergerak mengikuti VO dengan visualizeAudio.',
      },
      {
        title: 'Peta terbang',
        lesson: 'peta-terbang',
        minTier: 2,
        content:
          'Buat scene peta terbang dari {A} ke {B} memakai tile offline, gaya {gaya}, kamera zoom pelan.',
      },
      {
        title: 'Cast sheet',
        lesson: 'karakter-cast-sheet',
        minTier: 2,
        content:
          'Buat cast sheet {n} karakter untuk seri {nama} supaya bentuk & warna konsisten di semua episode.',
      },
      {
        title: 'Episode baru dari template',
        lesson: 'template-seri',
        minTier: 2,
        content:
          'Buat episode {nama} memakai tema & komponen seri {seri}. Hanya naskah, data, dan visual khusus yang baru.',
      },
      {
        title: 'Batch Shorts',
        lesson: 'batch-otomatis',
        minTier: 2,
        content:
          'Dari data/{file}.json, buat composition per item dan render semuanya ke export/ dengan nama YYYY-MM-DD_{field}_v01.mp4.',
      },
    ],
  },
];

for (const [ci, c] of promptCategories.entries()) {
  const cat = await prisma.promptCategory.create({
    data: { productId: product.id, name: c.name, position: ci + 1 },
  });
  await prisma.prompt.createMany({
    data: c.prompts.map((p, pi) => ({
      categoryId: cat.id,
      title: p.title,
      content: p.content,
      position: pi + 1,
      minTier: p.minTier ?? 1,
      lessonId: p.lesson ? L(p.lesson) : undefined,
      isPublished: true,
      tags: ['remotion', 'claude-code'],
    })),
  });
}

// ── Kamus Istilah (Glossary) ──
const terms = [
  { term: 'Terminal', category: 'Dasar', definition: 'Jendela untuk mengetik perintah.', example: 'Jalankan perintah ini di terminal…' },
  { term: 'Node.js', category: 'Dasar', definition: 'Mesin yang menjalankan Remotion & skrip.', example: 'Cek versi Node-ku.' },
  { term: 'npm / npx', category: 'Dasar', definition: 'Pemasang paket / menjalankan alat tanpa memasang.', example: 'Pasang paket {x}.' },
  { term: 'Git, commit', category: 'Dasar', definition: 'Titik simpan riwayat proyek.', example: 'Commit perubahan ini.' },
  { term: '.env', category: 'Dasar', definition: 'File rahasia berisi API key.', example: 'Pastikan .env tidak ikut ke git.' },
  { term: 'API key', category: 'Dasar', definition: 'Kunci akses layanan berbayar pihak ketiga.', example: 'Simpan key di .env.' },
  { term: 'CLAUDE.md', category: 'Dasar', definition: 'Aturan tetap untuk kru Claude di dalam proyek.', example: 'Tambahkan aturan ini ke CLAUDE.md.' },
  { term: 'Agent Skill', category: 'Dasar', definition: 'Panduan instruksi teknis khusus yang dibaca Claude.', example: 'Pakai skill remotion-best-practices.' },
  { term: 'Composition', category: 'Format', definition: 'Satu kanvas video utuh yang bisa dirender.', example: 'Buat composition 9:16 baru.' },
  { term: 'Frame / fps', category: 'Format', definition: 'Gambar per detik; 30 fps = 30 frame/detik.', example: 'Mulai animasi di frame 45.' },
  { term: '9:16 / 16:9', category: 'Format', definition: 'Vertikal (Shorts/TikTok) atau horizontal (YouTube).', example: 'Buat versi 9:16.' },
  { term: 'Area aman', category: 'Format', definition: 'Wilayah layar yang tidak tertutup UI aplikasi media sosial.', example: 'Pastikan teks di area aman.' },
  { term: 'Scene', category: 'Lapisan', definition: 'Satu bagian naskah dengan satu potongan voiceover.', example: 'Ubah scene 03.' },
  { term: 'Sequence', category: 'Lapisan', definition: 'Potongan waktu di timeline video.', example: 'Geser sequence ini 30 frame.' },
  { term: 'Stills', category: 'Lapisan', definition: 'Gambar diam satu frame untuk pemeriksaan cepat.', example: 'Render stills tiap scene.' },
  { term: 'Spring', category: 'Gerak', definition: 'Animasi berbasis fisika yang memantul alami.', example: 'Masuk dengan spring.' },
  { term: 'Interpolate', category: 'Gerak', definition: 'Perubahan nilai dari titik A ke titik B seiring frame.', example: 'Interpolasikan opacity dari 0 ke 1.' },
  { term: 'Easing', category: 'Gerak', definition: 'Kurva rasa percepatan gerak.', example: 'Pakai easing lebih halus.' },
  { term: 'Transisi', category: 'Transisi', definition: 'Perpindahan antar-scene (cut, slide, wipe).', example: 'Pakai cut biasa saja.' },
  { term: 'VO', category: 'Suara', definition: 'Voiceover atau suara rekaman narasi.', example: 'Buat ulang VO scene 02.' },
  { term: 'LUFS', category: 'Suara', definition: 'Ukuran kenyaringan rata-rata audio; standar media sosial adalah -14 LUFS.', example: 'Normalisasi ke -14 LUFS.' },
  { term: 'SFX', category: 'Suara', definition: 'Efek suara pendek (whoosh, pop) penegas gerak visual.', example: 'Tambah whoosh di transisi.' },
  { term: 'Ducking', category: 'Suara', definition: 'Musik mengecil secara otomatis saat vokal berbunyi.', example: 'Duck musik saat vokal terdengar.' },
  { term: 'Whisper', category: 'Teks', definition: 'Model AI pengubah suara audio menjadi transkrip teks.', example: 'Transkrip suara dengan Whisper.' },
  { term: 'Glosarium', category: 'Teks', definition: 'Daftar penyesuaian koreksi istilah pada caption.', example: 'Tambah istilah ke glosarium.' },
  { term: '.srt', category: 'Teks', definition: 'Format file subtitle waktu tayang.', example: 'Ekspor subtitle .srt.' },
  { term: 'Render', category: 'Format', definition: 'Proses penggabungan kode dan aset menjadi berkas MP4 jadi.', example: 'Render final MP4.' },
  { term: 'CRF', category: 'Format', definition: 'Tingkat kualitas kompresi encode (18 = standar tinggi).', example: 'Set render CRF 18.' },
  { term: 'Label ILUSTRASI', category: 'Teks', definition: 'Penanda visual etis bahwa gambar bukan foto asli.', example: 'Pasang badge ILUSTRASI.' },
];

const termPosMap = new Map<string, number>();
await prisma.glossaryTerm.createMany({
  data: terms.map((t) => {
    const pos = (termPosMap.get(t.category) ?? 0) + 1;
    termPosMap.set(t.category, pos);
    return {
      productId: product.id,
      term: t.term,
      category: t.category,
      definition: t.definition,
      example: t.example,
      minTier: 1,
      position: pos,
      isPublished: true,
    };
  }),
});

// ── Resep Gaya (StyleSheet & StyleEntries) ──
const recipes = await loadLocalStyleRecipes();
const sheet = await prisma.styleSheet.create({
  data: {
    productId: product.id,
    title: 'Perpustakaan Gaya Edit',
    description: `${recipes.length || 6} resep visual khusus Studio Video AI untuk channel faceless dan storytelling.`,
    position: 1,
    isPublished: true,
  },
});

if (recipes.length > 0) {
  await prisma.styleEntry.createMany({
    data: recipes.map((r, i) => ({
      sheetId: sheet.id,
      position: i + 1,
      videoAssetId: dummyVideo.id,
      ...r,
    })),
  });
} else {
  // Fallback 6 gaya jika file markdown lokal tidak ditemukan
  const defaultStyles = [
    { name: 'Narasi Bersih', group: 'Ringan', minTier: 1, tagline: 'Latar bersih, kartu fakta, dan label sumber' },
    { name: 'Timeline Visual', group: 'Naratif', minTier: 1, tagline: 'Garis waktu horizontal dengan kartu kejadian' },
    { name: 'Kartu Data', group: 'Naratif', minTier: 1, tagline: 'Angka besar, batang perbandingan, dan grafik' },
    { name: 'Cerita Gambar', group: 'Sinematik', minTier: 1, tagline: 'Gambar penuh layar dengan efek Ken Burns' },
    { name: 'Shorts Cepat', group: 'Ringan', minTier: 1, tagline: 'Vertikal 9:16 cepat, teks raksasa, ritme 2-4 detik' },
    { name: 'Peta Visual (Pro)', group: 'Sinematik', minTier: 2, tagline: 'Peta lokasi dengan rute dan kamera terbang' },
  ];

  await prisma.styleEntry.createMany({
    data: defaultStyles.map((s, i) => ({
      sheetId: sheet.id,
      name: s.name,
      tagline: s.tagline,
      group: s.group,
      minTier: s.minTier,
      position: i + 1,
      videoAssetId: dummyVideo.id,
      promptText: `Gunakan gaya ${s.name} untuk proyek Studio Video AI.`,
      fileContent: `# Gaya Edit: ${s.name}\n\nPanduan gaya visual ${s.name}.`,
    })),
  });
}

// ── Unduhan (DownloadGroup & Download) ──
const DOWNLOADS_DIR = resolve(import.meta.dirname, '../../content-class/downloads');
const storage = new StorageService({ get: (k: string) => process.env[k], getOrThrow: (k: string) => process.env[k] } as never);

const downloadGroups = [
  {
    name: 'Mulai',
    items: [
      { title: 'Skrip Cek Kebutuhan (cek-kebutuhan.mjs)', file: 'cek-kebutuhan.mjs', mime: 'text/javascript', minTier: 1 },
      { title: 'Starter Kit Dasar (ZIP)', file: 'studio-video-ai-starter.zip', mime: 'application/zip', minTier: 1 },
      { title: 'Starter Kit Pro (ZIP)', file: 'studio-video-ai-starter-pro.zip', mime: 'application/zip', minTier: 2 },
    ],
  },
  {
    name: 'Template',
    items: [
      { title: 'Template Naskah & Metadata Scene (.md + .json)', file: 'template-naskah.zip', mime: 'application/zip', minTier: 1 },
      { title: 'Checklist Kontrol Kualitas (QC)', file: 'checklist-qc.md', mime: 'text/markdown', minTier: 1 },
    ],
  },
  {
    name: 'Proyek Contoh',
    items: [
      { title: 'Proyek Latihan P1: Langit Biru (Shorts 9:16)', file: 'proyek-latihan-langit-biru.zip', mime: 'application/zip', minTier: 1 },
      { title: 'Proyek Latihan P2: Internet (YouTube 16:9)', file: 'proyek-latihan-internet.zip', mime: 'application/zip', minTier: 1 },
    ],
  },
  {
    name: 'Audio & SFX',
    items: [
      { title: 'Daftar Musik Mixkit & SFX CC0 (Link & Panduan)', file: 'daftar-musik-sfx.md', mime: 'text/markdown', minTier: 1 },
    ],
  },
];

for (const [gi, g] of downloadGroups.entries()) {
  const group = await prisma.downloadGroup.create({
    data: {
      productId: product.id,
      name: g.name,
      position: gi + 1,
    },
  });

  for (const [di, d] of g.items.entries()) {
    const filePath = join(DOWNLOADS_DIR, d.file);
    const fileInfo = await stat(filePath).catch(() => null);
    if (!fileInfo) {
      throw new Error(`File unduhan tidak ditemukan: ${filePath}`);
    }
    const key = `studio-video-ai/${d.file}`;

    if (storage.configured) {
      const body = await readFile(filePath);
      const { url } = await storage.uploadUrl(key, d.mime, body.length);
      const put = await fetch(url, { method: 'PUT', headers: { 'Content-Type': d.mime }, body });
      if (!put.ok) {
        throw new Error(`Upload ${d.file} ke R2 gagal: HTTP ${put.status}`);
      }
    }

    const asset = await prisma.mediaAsset.create({
      data: {
        kind: 'FILE',
        provider: 'R2',
        ref: key,
        filename: d.file,
        mimeType: d.mime,
        sizeBytes: BigInt(fileInfo.size),
      },
    });

    await prisma.download.create({
      data: {
        groupId: group.id,
        assetId: asset.id,
        title: d.title,
        minTier: d.minTier,
        position: di + 1,
        isPublished: true,
      },
    });
  }
}

// ── Kupon Peluncuran ──
await prisma.coupon.create({
  data: {
    code: 'STUDIOAI30',
    type: 'PERCENT',
    value: 30,
    productId: product.id,
    maxUses: 100,
  },
});

const lessonCount = MODULES.reduce((n, m) => n + m.lessons.length, 0);
console.log(`✅ Kelas "${product.title}" berhasil di-seed!`);
console.log(`- ${MODULES.length} modul`);
console.log(`- ${lessonCount} lesson`);
console.log(`- ${checklistTasks.length} tugas checklist`);
console.log(`- ${promptCategories.reduce((n, c) => n + c.prompts.length, 0)} prompt "Bilang ke Claude"`);
console.log(`- ${terms.length} istilah kamus`);
console.log(`- Kupon peluncuran: STUDIOAI30 (30% diskon, kuota 100)`);
console.log(`- Slug: ${SLUG}`);

await prisma.$disconnect();
