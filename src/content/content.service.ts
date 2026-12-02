import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { fileSize } from '../payments/order-item-view.js';
import { isSignable, StorageService } from '../storage/storage.service.js';
import { AccessService } from './access.service.js';
import { lessonDuration } from './lesson-duration.js';
import { LibraryService, defaultRevisionPrompt } from './library.service.js';
import { mediaView, type MediaRow } from './media-view.js';
import { LESSON_MEDIA_SELECT, LessonThumbnails } from './lesson-thumbnail.js';

/** Umur signed URL: video cukup untuk satu sesi menonton, unduhan & gambar lebih pendek. */
export const URL_TTL = { video: 4 * 3600, image: 3600, download: 600 } as const;


@Injectable()
export class ContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly storage: StorageService,
    private readonly library: LibraryService,
    private readonly thumbnails: LessonThumbnails,
  ) {}

  private mediaView(asset: MediaRow | null, ttlSec: number) {
    return mediaView(this.storage, asset, ttlSec);
  }

  // ───────── Kelas ─────────
  async listCourses(user: AuthUser) {
    const admin = user.role === 'SUPERADMIN';
    const products = await this.prisma.product.findMany({
      where: admin
        ? {}
        : {
            isPublished: true,
            enrollments: { some: { userId: user.id, status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } },
          },
      select: {
        id: true, slug: true, title: true, description: true, coverUrl: true,
        enrollments: { where: { userId: user.id }, select: { tier: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return Promise.all(
      products.map(async ({ enrollments, ...p }) => {
        // Persentase hanya dari lesson yang bisa dibuka dengan paket member (superadmin: semua)
        const tierFilter = admin ? {} : { minTier: { lte: enrollments[0]?.tier ?? 0 } };
        const lessonWhere = { isPublished: true, ...tierFilter, module: { productId: p.id, isPublished: true, ...tierFilter } };
        const [total, done] = await Promise.all([
          this.prisma.lesson.count({ where: lessonWhere }),
          this.prisma.lessonProgress.count({ where: { userId: user.id, completedAt: { not: null }, lesson: lessonWhere } }),
        ]);
        return { ...p, lessonCount: total, completedCount: done, progressPercent: total ? Math.round((done / total) * 100) : 0 };
      }),
    );
  }

  async getCourse(user: AuthUser, slug: string) {
    const { product, access } = await this.access.requireProduct(user, slug);
    const pub = access.isAdmin ? {} : { isPublished: true };
    const [modules, progress] = await Promise.all([
      this.prisma.module.findMany({
        where: { productId: product.id, ...pub },
        orderBy: { position: 'asc' },
        select: {
          id: true, title: true, summary: true, position: true, minTier: true,
          lessons: {
            where: pub,
            orderBy: { position: 'asc' },
            select: { id: true, slug: true, title: true, summary: true, position: true, type: true, minTier: true, unlockAfterLessonId: true, ...LESSON_MEDIA_SELECT },
          },
        },
      }),
      this.prisma.lessonProgress.findMany({
        where: { userId: user.id, lesson: { module: { productId: product.id } } },
        select: { lessonId: true, completedAt: true, lastPositionSec: true },
      }),
    ]);
    const prog = new Map(progress.map((p) => [p.lessonId, p]));
    return {
      id: product.id, slug: product.slug, title: product.title, description: product.description, coverUrl: product.coverUrl,
      tier: access.isAdmin ? null : access.tier,
      features: await this.library.features(product.id, access, product.brandProfileEnabled),
      modules: await Promise.all(modules.map(async (m) => ({
        ...m,
        lessons: await Promise.all(m.lessons.map(async ({ videoAsset, thumbnailAsset, ...l }) => {
          const p = prog.get(l.id);
          const unlockedByOrder = !l.unlockAfterLessonId || access.isAdmin || !!prog.get(l.unlockAfterLessonId)?.completedAt;
          // Tier cukup = boleh menonton videonya, jadi thumbnail YouTube boleh ditampilkan
          const tierOk = access.tier >= Math.max(m.minTier, l.minTier);
          return {
            ...l,
            durationSec: lessonDuration({ ...l, videoAsset }),
            locked: !tierOk || !unlockedByOrder,
            completed: !!p?.completedAt,
            lastPositionSec: p?.lastPositionSec ?? 0,
            ...(await this.thumbnails.view({ isPreview: l.isPreview, videoAsset, thumbnailAsset }, tierOk)),
          };
        })),
      }))),
    };
  }

  // ───────── Lesson ─────────
  /** Memuat lesson + memastikan user boleh membukanya. Dipakai juga oleh progres. */
  private async loadLessonForUser(user: AuthUser, lessonId: string) {
    const lesson = await this.prisma.lesson.findUnique({
      where: { id: lessonId },
      include: { module: { include: { product: true } } },
    });
    const admin = user.role === 'SUPERADMIN';
    if (!lesson || (!admin && (!lesson.isPublished || !lesson.module.isPublished || !lesson.module.product.isPublished))) {
      throw new NotFoundException('Pelajaran tidak ditemukan.');
    }
    // Kelas harus dimiliki, termasuk untuk lesson preview (videonya tersedia sebagai trailer publik di katalog)
    const access = await this.access.resolve(user, lesson.module.productId);
    if (!access) throw new ForbiddenException('Kamu belum punya akses ke kelas ini.');
    if (!lesson.isPreview) {
      if (access.tier < Math.max(lesson.module.minTier, lesson.minTier)) {
        throw new ForbiddenException('Pelajaran ini tersedia di paket yang lebih tinggi.');
      }
      if (lesson.unlockAfterLessonId && !access.isAdmin) {
        const prev = await this.prisma.lessonProgress.findUnique({
          where: { userId_lessonId: { userId: user.id, lessonId: lesson.unlockAfterLessonId } },
        });
        if (!prev?.completedAt) throw new ForbiddenException('Selesaikan pelajaran sebelumnya dulu.');
      }
    }
    return lesson;
  }

  async getLesson(user: AuthUser, lessonId: string) {
    const base = await this.loadLessonForUser(user, lessonId);
    const lesson = await this.prisma.lesson.findUniqueOrThrow({
      where: { id: base.id },
      include: {
        videoAsset: { select: { kind: true, provider: true, ref: true, durationSec: true } },
        blocks: { orderBy: { position: 'asc' }, select: { type: true, content: true, position: true } },
        resources: { orderBy: { position: 'asc' }, select: { id: true, title: true, url: true, type: true } },
        prompts: { where: { isPublished: true }, orderBy: { position: 'asc' }, select: { id: true, title: true, description: true, content: true, tags: true } },
        checklist: { orderBy: { position: 'asc' }, select: { id: true, label: true, progress: { where: { userId: user.id }, select: { id: true } } } },
        progress: { where: { userId: user.id }, select: { completedAt: true, lastPositionSec: true } },
      },
    });
    const { progress, checklist, videoAsset, moduleId: _m, videoAssetId: _v, unlockAfterLessonId: _u, ...rest } = lesson;
    return {
      ...rest,
      durationSec: lessonDuration({ durationSec: rest.durationSec, videoAsset }),
      video: await this.mediaView(videoAsset, URL_TTL.video),
      checklist: checklist.map((c) => ({ id: c.id, label: c.label, done: c.progress.length > 0 })),
      completed: !!progress[0]?.completedAt,
      lastPositionSec: progress[0]?.lastPositionSec ?? 0,
    };
  }

  async setProgress(user: AuthUser, lessonId: string, dto: { lastPositionSec?: number; completed?: boolean }) {
    await this.loadLessonForUser(user, lessonId);
    const data: { lastPositionSec?: number; completedAt?: Date | null } = {};
    if (dto.lastPositionSec !== undefined) data.lastPositionSec = dto.lastPositionSec;
    if (dto.completed !== undefined) data.completedAt = dto.completed ? new Date() : null;
    const p = await this.prisma.lessonProgress.upsert({
      where: { userId_lessonId: { userId: user.id, lessonId } },
      update: data,
      create: { userId: user.id, lessonId, ...data },
    });
    return { completed: !!p.completedAt, lastPositionSec: p.lastPositionSec };
  }

  // ───────── Prompt, unduhan, lembar gaya, checklist ─────────
  async listPrompts(user: AuthUser, slug: string) {
    const { product, access } = await this.access.requireProduct(user, slug);
    return this.prisma.promptCategory.findMany({
      where: { productId: product.id },
      orderBy: { position: 'asc' },
      select: {
        id: true, name: true,
        prompts: {
          where: { minTier: { lte: access.tier }, ...(access.isAdmin ? {} : { isPublished: true }) },
          orderBy: { position: 'asc' },
          select: { id: true, title: true, description: true, content: true, tags: true, lessonId: true, favorites: { where: { userId: user.id }, select: { userId: true } } },
        },
      },
    }).then((cats) => cats.map((c) => ({ ...c, prompts: c.prompts.map(({ favorites, ...p }) => ({ ...p, favorite: favorites.length > 0 })) })));
  }

  async listDownloads(user: AuthUser, slug: string) {
    const { product, access } = await this.access.requireProduct(user, slug);
    return this.prisma.downloadGroup.findMany({
      where: { productId: product.id },
      orderBy: { position: 'asc' },
      select: {
        id: true, name: true,
        downloads: {
          where: { minTier: { lte: access.tier }, ...(access.isAdmin ? {} : { isPublished: true }) },
          orderBy: { position: 'asc' },
          select: { id: true, title: true, description: true, asset: { select: { filename: true, mimeType: true, sizeBytes: true } } },
        },
      },
    });
  }

  async listStyleSheets(user: AuthUser, slug: string) {
    const { product, access } = await this.access.requireProduct(user, slug);
    const sheets = await this.prisma.styleSheet.findMany({
      where: { productId: product.id, ...(access.isAdmin ? {} : { isPublished: true }) },
      orderBy: { position: 'asc' },
      select: {
        id: true, title: true, description: true,
        entries: {
          where: { minTier: { lte: access.tier } },
          orderBy: { position: 'asc' },
          select: {
            id: true, name: true, tagline: true, description: true, suitedFor: true, group: true, tags: true, promptText: true, revisionPrompt: true, settings: true,
            previewAsset: { select: { kind: true, provider: true, ref: true } },
            videoAsset: { select: { kind: true, provider: true, ref: true, durationSec: true } },
          },
        },
      },
    });
    // Isi file resep (≈20 KB per gaya) tidak ikut dimuat; cukup tahu mana yang punya file
    const withFile = new Set(
      (await this.prisma.styleEntry.findMany({
        where: { id: { in: sheets.flatMap((sh) => sh.entries.map((e) => e.id)) }, fileContent: { not: null } },
        select: { id: true },
      })).map((e) => e.id),
    );
    return Promise.all(sheets.map(async (sheet) => ({
      ...sheet,
      entries: await Promise.all(sheet.entries.map(async ({ previewAsset, videoAsset, revisionPrompt, ...e }) => ({
        ...e,
        hasFile: withFile.has(e.id),
        revisionPrompt: revisionPrompt || defaultRevisionPrompt(e.name),
        preview: await this.mediaView(previewAsset, URL_TTL.image),
        video: await this.mediaView(videoAsset, URL_TTL.video),
      }))),
    })));
  }

  /** Link unduhan berumur pendek, setelah akses & tier dicek. */
  async downloadLink(user: AuthUser, downloadId: string) {
    const d = await this.prisma.download.findUnique({
      where: { id: downloadId },
      include: { asset: true, group: { include: { product: { select: { isPublished: true } } } } },
    });
    const admin = user.role === 'SUPERADMIN';
    if (!d || (!admin && (!d.isPublished || !d.group.product.isPublished))) throw new NotFoundException('File tidak ditemukan.');
    const access = await this.access.resolve(user, d.group.productId);
    if (!access) throw new ForbiddenException('Kamu belum punya akses ke kelas ini.');
    if (access.tier < d.minTier) throw new ForbiddenException('File ini tersedia di paket yang lebih tinggi.');
    if (!isSignable(d.asset.provider)) {
      throw new ConflictException('File ini tidak tersimpan di penyimpanan yang bisa diunduh.');
    }
    const filename = d.asset.filename || d.asset.ref.split('/').pop() || 'file';
    const signed = await this.storage.readUrl(d.asset.ref, URL_TTL.download, filename);
    return { url: signed.url, expiresAt: signed.expiresAt, filename };
  }

  // ───────── Produk lain yang dibeli ─────────
  /**
   * "Produk saya": unduhan yang dimiliki (akses ACTIVE) + pesanan jasa yang sudah dibayar, terbaru dulu.
   * Link unduh diminta per file. Jasa membawa status pengerjaan dan brief miliknya sendiri.
   */
  async myProducts(user: AuthUser) {
    const [purchases, services] = await Promise.all([
      this.prisma.productPurchase.findMany({
        where: { userId: user.id, status: 'ACTIVE' },
        select: {
          createdAt: true, order: { select: { orderNo: true } },
          otherProduct: {
            select: {
              slug: true, kind: true, title: true, coverUrl: true,
              files: { orderBy: { position: 'asc' }, select: { id: true, title: true, asset: { select: { sizeBytes: true } } } },
            },
          },
        },
      }),
      this.prisma.orderItem.findMany({
        where: { otherProduct: { kind: 'SERVICE' }, order: { userId: user.id, status: 'PAID' } },
        select: {
          brief: true, fulfillment: true, deliveryNote: true,
          order: { select: { orderNo: true, paidAt: true, createdAt: true } },
          otherProduct: { select: { slug: true, kind: true, title: true, coverUrl: true } },
        },
      }),
    ]);
    const rows = [
      ...purchases.map((p) => ({
        product: { slug: p.otherProduct.slug, title: p.otherProduct.title, kind: p.otherProduct.kind, coverUrl: p.otherProduct.coverUrl },
        purchasedAt: p.createdAt,
        orderNo: p.order?.orderNo ?? null,
        files: p.otherProduct.files.map((f) => ({ id: f.id, title: f.title, sizeBytes: fileSize(f.asset) })),
        service: null,
      })),
      ...services.map((i) => ({
        product: { slug: i.otherProduct!.slug, title: i.otherProduct!.title, kind: i.otherProduct!.kind, coverUrl: i.otherProduct!.coverUrl },
        purchasedAt: i.order.paidAt ?? i.order.createdAt,
        orderNo: i.order.orderNo,
        files: [],
        service: { fulfillment: i.fulfillment ?? 'NEW', deliveryNote: i.deliveryNote, brief: i.brief },
      })),
    ];
    return rows.sort((a, b) => b.purchasedAt.getTime() - a.purchasedAt.getTime());
  }

  /** Link unduhan berumur pendek untuk satu file produk lain; hanya pemilik dengan akses ACTIVE. */
  async otherProductFileLink(user: AuthUser, slug: string, fileId: string) {
    const f = await this.prisma.otherProductFile.findFirst({
      where: { id: fileId, otherProduct: { slug } },
      include: { asset: true, otherProduct: { select: { id: true } } },
    });
    const owned = f && await this.prisma.productPurchase.findFirst({ where: { userId: user.id, otherProductId: f.otherProduct.id, status: 'ACTIVE' }, select: { id: true } });
    if (!f || !owned) throw new NotFoundException('File tidak ditemukan.');
    if (!isSignable(f.asset.provider)) throw new ConflictException('File ini tidak tersimpan di penyimpanan yang bisa diunduh.');
    const filename = f.asset.filename || f.asset.ref.split('/').pop() || 'file';
    const signed = await this.storage.readUrl(f.asset.ref, URL_TTL.download, filename);
    return { url: signed.url, expiresAt: signed.expiresAt, filename };
  }

  async listChecklist(user: AuthUser, slug: string) {
    const { product } = await this.access.requireProduct(user, slug);
    const items = await this.prisma.checklistItem.findMany({
      where: { productId: product.id },
      orderBy: { position: 'asc' },
      select: { id: true, label: true, lessonId: true, progress: { where: { userId: user.id }, select: { id: true } } },
    });
    return items.map((i) => ({ id: i.id, label: i.label, lessonId: i.lessonId, done: i.progress.length > 0 }));
  }

  async toggleChecklist(user: AuthUser, itemId: string) {
    const item = await this.prisma.checklistItem.findUnique({ where: { id: itemId } });
    if (!item) throw new NotFoundException();
    const access = await this.access.resolve(user, item.productId);
    if (!access) throw new ForbiddenException();
    const key = { userId_itemId: { userId: user.id, itemId } };
    const existing = await this.prisma.checklistProgress.findUnique({ where: key });
    if (existing) {
      await this.prisma.checklistProgress.delete({ where: key });
      return { done: false };
    }
    await this.prisma.checklistProgress.create({ data: { userId: user.id, itemId } });
    return { done: true };
  }
}
