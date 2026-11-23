/**
 * Membaca resep gaya edit (.md) milik pemilik kelas untuk seed. File tidak disimpan di repo (konten berbayar);
 * letaknya diatur STYLE_SEED_DIR (bawaan: folder di atas kelas-api). Tidak ada file → daftar kosong.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/** Kelompok tampilan per gaya (kunci = nama file tanpa .md) */
const GROUPS: Record<string, string> = {
  'clean-pastel': 'Terang', 'soft-glass': 'Terang', 'pink-manis': 'Terang', 'studio-bersih': 'Terang',
  'bold-raksasa': 'Berani', 'brand-pop': 'Berani', 'kotak-hijau': 'Berani',
  'editor-gelap': 'Gelap', 'neon-malam': 'Gelap', 'techy-terminal': 'Gelap',
  'peta-kertas': 'Kertas', 'kamar-kolase': 'Kertas',
};
const ORDER = ['Terang', 'Berani', 'Gelap', 'Kertas'];

const plain = (md: string) => md.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\s+/g, ' ').trim();

export type StyleRecipe = { name: string; tagline: string | null; description: string | null; suitedFor: string | null; group: string | null; tags: string[]; fileContent: string };

/** Ambil nama, tagline (kalimat pertama bab 2), deskripsi (sisa bab 2), dan kesan ("Kesan yang harus sampai…"). */
export function parseStyleRecipe(file: string, md: string): StyleRecipe | null {
  const name = /^# Gaya edit:\s*(.+)$/m.exec(md)?.[1]?.trim();
  if (!name) return null;
  const section = /^## 2\.[^\n]*\n([\s\S]*?)(?=^## \d+\.)/m.exec(md)?.[1] ?? '';
  const kesanLine = section.split('\n').find((l) => /^Kesan yang harus sampai/i.test(l.trim()));
  const kesan = kesanLine ? /"([^"]+)"/.exec(kesanLine)?.[1] ?? null : null;
  const body = plain(section.split('\n').filter((l) => l !== kesanLine && !/^\s*[-*]\s/.test(l)).join(' '));
  // Tagline = kalimat pertama, dipotong di titik dua bila kalimatnya diteruskan dengan rincian
  const firstStop = body.search(/[.!?:](\s|$)/);
  const tagline = firstStop > 0 ? body.slice(0, firstStop + 1).replace(/:$/, '.') : body || null;
  const rest = firstStop > 0 ? body.slice(firstStop + 1).trim() : '';
  const description = rest ? rest[0].toUpperCase() + rest.slice(1) : null;
  const group = GROUPS[file] ?? null;
  return { name, tagline: tagline?.slice(0, 160) ?? null, description: description?.slice(0, 2000) ?? null, suitedFor: kesan, group, tags: group ? [group.toLowerCase()] : [], fileContent: md };
}

export async function loadStyleRecipes(dir = resolve(import.meta.dirname, '../..')): Promise<StyleRecipe[]> {
  const files = await readdir(dir).catch(() => [] as string[]);
  const out: StyleRecipe[] = [];
  for (const f of files.filter((x) => x.endsWith('.md')).sort()) {
    const md = await readFile(join(dir, f), 'utf8');
    if (md.length > 200_000) continue;
    const r = parseStyleRecipe(f.replace(/\.md$/, ''), md);
    if (r) out.push(r);
  }
  return out.sort((a, b) => (ORDER.indexOf(a.group ?? '') - ORDER.indexOf(b.group ?? '')) || a.name.localeCompare(b.name));
}
