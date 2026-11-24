/**
 * Bantuan seed untuk file sungguhan di R2: unggah lewat URL bertanda tangan (jalur yang sama dengan admin),
 * dan membuat file contoh kecil (video/gambar lewat ffmpeg, ZIP lewat zip, PDF sederhana) supaya media dummy
 * benar-benar bisa diputar/diunduh, bukan baris database tanpa file.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { StorageService } from '../src/storage/storage.service.js';

const run = promisify(execFile);
const env = { get: (k: string) => process.env[k], getOrThrow: (k: string) => process.env[k] };

export const r2Configured = () => !!process.env.R2_BUCKET?.trim();

/** Unggah ke R2 dan pastikan objeknya ada. Kunci tetap → dijalankan ulang menimpa, tidak menumpuk. */
export async function uploadToR2(key: string, contentType: string, body: Buffer) {
  const storage = new StorageService(env as never);
  const { url } = await storage.uploadUrl(key, contentType, body.length);
  const put = await fetch(url, { method: 'PUT', headers: { 'Content-Type': contentType }, body: new Uint8Array(body) });
  if (!put.ok) throw new Error(`Upload ${key} ke R2 gagal: HTTP ${put.status}`);
  if (!(await storage.exists(key))) throw new Error(`Upload ${key} ke R2 tidak terverifikasi.`);
  return body.length;
}

/** Jalankan perintah yang menulis satu file keluaran, kembalikan isinya. */
async function produce(name: string, make: (out: string, dir: string) => Promise<unknown>) {
  const dir = await mkdtemp(join(tmpdir(), 'seed-media-'));
  try {
    const out = join(dir, name);
    await make(out, dir);
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Video contoh (pola uji + nada) dengan judul; H.264/AAC, ringan. Butuh ffmpeg. */
export const sampleVideo = (seconds: number, width = 640, height = 360) =>
  produce('video.mp4', (out) =>
    run('ffmpeg', [
      '-v', 'error', '-y',
      '-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=30:duration=${seconds}`,
      '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`,
      '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '30',
      '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', out,
    ]));

/** Gambar JPEG contoh (gradien warna). Butuh ffmpeg. */
export const sampleJpeg = (width = 1280, height = 720) =>
  produce('image.jpg', (out) =>
    run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=size=${width}x${height}:seed=7`, '-frames:v', '1', '-q:v', '4', out]));

/** ZIP berisi satu file teks. */
export const sampleZip = (filename: string, text: string) =>
  produce('file.zip', async (out, dir) => {
    await writeFile(join(dir, filename), text);
    await run('zip', ['-q', '-j', '-X', out, join(dir, filename)]);
  });

/** PDF satu halaman dengan satu baris teks (ditulis langsung, tanpa dependensi). */
export function samplePdf(text: string) {
  const esc = text.replace(/[\\()]/g, (c) => `\\${c}`);
  const stream = `BT /F1 24 Tf 72 720 Td (${esc}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
