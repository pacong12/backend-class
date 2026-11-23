import { BadRequestException, ForbiddenException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AccessService, type Access } from './access.service.js';
import type { BrandProfileDto } from './brand.dto.js';

const BRAND_MAX_BYTES = 8 * 1024;
const slugify = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'gaya';

/** Teks "Salin prompt" bawaan bila admin tidak mengisinya. */
export const defaultRevisionPrompt = (name: string) =>
  `Revisi video ini pakai gaya ${name}. Baca file ${slugify(name)}.md sampai habis, lalu ikuti semua aturannya.`;

/**
 * Fitur perpustakaan per kelas untuk member: kamus istilah, profil brand, prompt favorit, reset progres,
 * unduhan resep gaya, dan ringkasan fitur yang dimiliki kelas.
 */
@Injectable()
export class LibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  /** Jumlah isi per fitur yang terlihat untuk tier user — frontend menyembunyikan tab yang kosong. */
  async features(productId: string, access: Access, brandProfileEnabled: boolean) {
    const pub = access.isAdmin ? {} : { isPublished: true };
    const tier = { minTier: { lte: access.tier } };
    const [promptCount, styleCount, glossaryCount, downloadCount, checklistCount] = await Promise.all([
      this.prisma.prompt.count({ where: { category: { productId }, ...tier, ...pub } }),
      this.prisma.styleEntry.count({ where: { sheet: { productId, ...pub }, ...tier } }),
      this.prisma.glossaryTerm.count({ where: { productId, ...tier, ...pub } }),
      this.prisma.download.count({ where: { group: { productId }, ...tier, ...pub } }),
      this.prisma.checklistItem.count({ where: { productId } }),
    ]);
    return { promptCount, styleCount, glossaryCount, downloadCount, checklistCount, hasBrand: brandProfileEnabled };
  }

  // ───────── Kamus istilah ─────────
  async glossary(user: AuthUser, slug: string) {
    const { product, access } = await this.access.requireProduct(user, slug);
    const terms = await this.prisma.glossaryTerm.findMany({
      where: { productId: product.id, minTier: { lte: access.tier }, ...(access.isAdmin ? {} : { isPublished: true }) },
      orderBy: [{ category: 'asc' }, { position: 'asc' }, { term: 'asc' }],
      select: { id: true, term: true, category: true, definition: true, example: true, lessonIds: true, visualAsset: { select: { kind: true, provider: true, ref: true } } },
    });
    // "Dibahas di 3.2": lesson yang terlihat oleh user, dengan nomor modul & lesson
    const ids = [...new Set(terms.flatMap((t) => t.lessonIds))];
    const lessons = ids.length
      ? await this.prisma.lesson.findMany({
          where: { id: { in: ids }, module: { productId: product.id, ...(access.isAdmin ? {} : { isPublished: true }) }, ...(access.isAdmin ? {} : { isPublished: true }) },
          select: { id: true, slug: true, title: true, position: true, module: { select: { position: true } } },
        })
      : [];
    const byId = new Map(lessons.map((l) => [l.id, l]));
    return terms.map(({ lessonIds, visualAsset, ...t }) => ({
      ...t,
      lessons: lessonIds.map((id) => byId.get(id)).filter((l) => !!l),
      visual: visualAsset && visualAsset.provider !== 'R2' && visualAsset.provider !== 'S3' ? visualAsset : null,
    }));
  }

  // ───────── Profil brand ─────────
  private async brandProduct(user: AuthUser, slug: string) {
    const { product } = await this.access.requireProduct(user, slug);
    if (!product.brandProfileEnabled) throw new NotFoundException('Kelas ini tidak punya profil brand.');
    return product;
  }

  async getBrand(user: AuthUser, slug: string) {
    const product = await this.brandProduct(user, slug);
    const row = await this.prisma.brandProfile.findUnique({ where: { userId_productId: { userId: user.id, productId: product.id } } });
    return { data: row?.data ?? null, updatedAt: row?.updatedAt ?? null };
  }

  async putBrand(user: AuthUser, slug: string, dto: BrandProfileDto) {
    const product = await this.brandProduct(user, slug);
    const data = clean(dto);
    if (Buffer.byteLength(JSON.stringify(data)) > BRAND_MAX_BYTES) throw new PayloadTooLargeException('Profil brand terlalu besar (maks 8 KB).');
    const row = await this.prisma.brandProfile.upsert({
      where: { userId_productId: { userId: user.id, productId: product.id } },
      create: { userId: user.id, productId: product.id, data: data as Prisma.InputJsonValue },
      update: { data: data as Prisma.InputJsonValue },
    });
    return { data: row.data, updatedAt: row.updatedAt };
  }

  // ───────── Prompt favorit ─────────
  private async promptFor(user: AuthUser, promptId: string) {
    const p = await this.prisma.prompt.findUnique({ where: { id: promptId }, select: { id: true, minTier: true, isPublished: true, category: { select: { productId: true } } } });
    if (!p) throw new NotFoundException('Prompt tidak ditemukan.');
    const access = await this.access.resolve(user, p.category.productId);
    if (!access || (!access.isAdmin && (!p.isPublished || access.tier < p.minTier))) throw new NotFoundException('Prompt tidak ditemukan.');
    return p;
  }

  async setFavorite(user: AuthUser, promptId: string, favorite?: boolean) {
    await this.promptFor(user, promptId);
    const key = { userId_promptId: { userId: user.id, promptId } };
    const existing = await this.prisma.promptFavorite.findUnique({ where: key });
    const target = favorite ?? !existing; // tanpa nilai = toggle
    if (target && !existing) await this.prisma.promptFavorite.create({ data: { userId: user.id, promptId } }).catch(ignoreDuplicate);
    if (!target && existing) await this.prisma.promptFavorite.deleteMany({ where: { userId: user.id, promptId } });
    return { favorite: target };
  }

  // ───────── Reset progres ─────────
  /** Mulai ulang kelas: progres lesson & checklist dihapus; profil brand dan favorit tetap. */
  async resetProgress(user: AuthUser, slug: string) {
    const { product } = await this.access.requireProduct(user, slug);
    await this.prisma.$transaction([
      this.prisma.lessonProgress.deleteMany({ where: { userId: user.id, lesson: { module: { productId: product.id } } } }),
      this.prisma.checklistProgress.deleteMany({ where: { userId: user.id, item: { productId: product.id } } }),
    ]);
  }

  // ───────── Unduh resep gaya ─────────
  async styleFile(user: AuthUser, entryId: string) {
    const e = await this.prisma.styleEntry.findUnique({
      where: { id: entryId },
      select: { name: true, fileContent: true, minTier: true, sheet: { select: { productId: true, isPublished: true, product: { select: { isPublished: true } } } } },
    });
    const admin = user.role === 'SUPERADMIN';
    if (!e || (!admin && (!e.sheet.isPublished || !e.sheet.product.isPublished))) throw new NotFoundException('Gaya tidak ditemukan.');
    const access = await this.access.resolve(user, e.sheet.productId);
    if (!access) throw new ForbiddenException('Kamu belum punya akses ke kelas ini.');
    if (access.tier < e.minTier) throw new ForbiddenException('Gaya ini tersedia di paket yang lebih tinggi.');
    if (!e.fileContent) throw new NotFoundException('Gaya ini tidak punya file untuk diunduh.');
    return { filename: `${slugify(e.name)}.md`, content: e.fileContent };
  }
}

/** Daftar label: dirapikan, kosong & duplikat dibuang. */
const list = (v?: string[]) => {
  const items = [...new Set((v ?? []).map((s) => s.trim()).filter(Boolean))];
  return items.length ? items : undefined;
};

/** Buang string kosong & spasi berlebih supaya JSON yang disimpan ringkas dan konsisten. */
function clean(dto: BrandProfileDto) {
  const t = (v?: string) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const colors = dto.colors ? { caption: t(dto.colors.caption)?.toUpperCase(), accent: t(dto.colors.accent)?.toUpperCase(), box: t(dto.colors.box)?.toUpperCase() } : undefined;
  const out = {
    brandName: t(dto.brandName), sells: t(dto.sells), audience: t(dto.audience),
    impressions: list(dto.impressions),
    colors: colors && Object.values(colors).some(Boolean) ? colors : undefined,
    captionFont: t(dto.captionFont), captionStyle: t(dto.captionStyle),
    transitions: list(dto.transitions), sfx: list(dto.sfx),
    music: t(dto.music), closingCta: t(dto.closingCta), avoid: t(dto.avoid),
  };
  if (out.impressions && out.impressions.length > 3) throw new BadRequestException('Maksimal 3 kesan.');
  return JSON.parse(JSON.stringify(out)) as Record<string, unknown>; // hapus kunci undefined
}

const ignoreDuplicate = (e: unknown) => {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
};
