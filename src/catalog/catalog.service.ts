import { Injectable, NotFoundException } from '@nestjs/common';
import { fileSize } from '../payments/order-item-view.js';
import { LESSON_DURATION_SELECT, lessonDuration } from '../content/lesson-duration.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LESSON_MEDIA_SELECT, LessonThumbnails } from '../content/lesson-thumbnail.js';
import { mediaView } from '../content/media-view.js';
import { StorageService } from '../storage/storage.service.js';

const PUBLISHED_LESSONS = { where: { isPublished: true }, orderBy: { position: 'asc' as const } };

/** Data untuk halaman jualan. Hanya kelas & paket yang terbit; isi materi tidak pernah dikirim. */
@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly thumbnails: LessonThumbnails,
    private readonly storage: StorageService,
  ) {}

  /**
   * Trailer: video lesson preview untuk siapa saja tanpa login (akun hanya ada setelah membeli).
   * Hanya video-nya; isi blok, unduhan, prompt, dll. tetap khusus pembeli.
   */
  async preview(slug: string, lessonId: string) {
    const lesson = await this.prisma.lesson.findFirst({
      where: { id: lessonId, isPreview: true, isPublished: true, module: { isPublished: true, product: { slug, isPublished: true } } },
      select: { id: true, title: true, summary: true, videoAsset: { select: { kind: true, provider: true, ref: true, durationSec: true } } },
    });
    if (!lesson?.videoAsset) throw new NotFoundException('Trailer tidak ditemukan.');
    return { id: lesson.id, title: lesson.title, summary: lesson.summary, video: await mediaView(this.storage, lesson.videoAsset, 4 * 3600) };
  }

  async list() {
    const products = await this.prisma.product.findMany({
      where: { isPublished: true },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      select: {
        slug: true, title: true, description: true, coverUrl: true, compareAtPrice: true,
        plans: { where: { isActive: true }, orderBy: { tier: 'asc' }, select: { code: true, name: true, tier: true, price: true } },
        modules: { where: { isPublished: true }, select: { lessons: { ...PUBLISHED_LESSONS, select: LESSON_DURATION_SELECT } } },
      },
    });
    return products.map(({ modules, ...p }) => ({ ...p, ...this.stats(modules), startingPrice: this.startingPrice(p) }));
  }

  /** Produk lain yang ditampilkan di katalog (bukan kelas), sesuai urutan admin. */
  otherProducts() {
    return this.prisma.otherProduct.findMany({
      where: { isActive: true },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, kind: true, slug: true, title: true, description: true, coverUrl: true, price: true, compareAtPrice: true, startsFrom: true, icon: true, href: true },
    });
  }

  /** Detail satu produk lain untuk halaman jualnya (butuh slug); file DOWNLOAD hanya judul & ukuran, tanpa tautan unduh. */
  async otherProduct(slug: string) {
    const p = await this.prisma.otherProduct.findFirst({
      where: { slug, isActive: true },
      select: {
        id: true, kind: true, slug: true, title: true, description: true, longDescription: true, coverUrl: true, price: true, compareAtPrice: true, startsFrom: true, icon: true, href: true,
        files: { orderBy: { position: 'asc' }, select: { id: true, title: true, asset: { select: { sizeBytes: true } } } },
      },
    });
    if (!p) throw new NotFoundException('Produk tidak ditemukan.');
    const { files, ...rest } = p;
    return { ...rest, files: files.map(({ asset, ...f }) => ({ ...f, sizeBytes: fileSize(asset) })) };
  }

  /** Daftar paket bundel aktif untuk katalog. */
  async bundles() {
    return this.findBundles({ isActive: true });
  }

  /** Detail satu paket bundel untuk halaman jualannya (mis. "Paket Pelajar"); 404 bila tidak aktif/tidak bisa dibeli. */
  async bundle(slug: string) {
    const [b] = await this.findBundles({ slug, isActive: true });
    if (!b) throw new NotFoundException('Paket bundel tidak ditemukan.');
    return b;
  }

  /** Bundel yang semua isinya bisa dibeli: isi, harga, dan nilai satuannya (worth). */
  private async findBundles(where: { isActive: true; slug?: string }) {
    const rows = await this.prisma.bundle.findMany({
      where,
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      select: {
        slug: true, title: true, description: true, price: true, compareAtPrice: true, coverUrl: true,
        items: {
          select: {
            otherProduct: { select: { slug: true, kind: true, title: true, description: true, coverUrl: true, icon: true, price: true, isActive: true } },
            plan: {
              select: {
                code: true, name: true, tier: true, price: true, isActive: true,
                product: {
                  select: {
                    slug: true, title: true, coverUrl: true, isPublished: true,
                    // Ringkasan tiap kelas: deskripsi pendek, jumlah modul/lesson, durasi
                    description: true,
                    modules: { where: { isPublished: true }, select: { lessons: { ...PUBLISHED_LESSONS, select: LESSON_DURATION_SELECT } } },
                  },
                },
              },
            },
          },
        },
      },
    });
    return rows
      .filter((b) => b.items.length && b.items.every((i) => (i.plan ? i.plan.isActive && i.plan.product.isPublished : !!i.otherProduct?.isActive && i.otherProduct.kind === 'DOWNLOAD')))
      .map(({ items, ...b }) => ({
        ...b,
        items: items.map(({ plan, otherProduct }) =>
          plan
            ? { kind: 'COURSE' as const, product: this.bundleProduct((({ isPublished: _p, ...p }) => p)(plan.product)), plan: (({ isActive: _a, product: _pr, ...p }) => p)(plan) }
            : { kind: 'OTHER' as const, otherProduct: (({ isActive: _a, ...p }) => p)(otherProduct!) }),
        worth: items.reduce((t, i) => t + (i.plan?.price ?? i.otherProduct?.price ?? 0), 0),
      }));
  }

  async detail(slug: string) {
    const product = await this.prisma.product.findFirst({
      where: { slug, isPublished: true },
      select: {
        slug: true, title: true, description: true, coverUrl: true, compareAtPrice: true,
        plans: { where: { isActive: true }, orderBy: { tier: 'asc' }, select: { code: true, name: true, tier: true, price: true } },
        modules: {
          where: { isPublished: true },
          orderBy: { position: 'asc' },
          select: {
            title: true, summary: true, minTier: true,
            lessons: {
              ...PUBLISHED_LESSONS,
              // Silabus saja: judul & durasi. id hanya untuk lesson preview (boleh ditonton tanpa membeli).
              select: { id: true, title: true, type: true, minTier: true, ...LESSON_MEDIA_SELECT },
            },
          },
        },
      },
    });
    if (!product) throw new NotFoundException('Kelas tidak ditemukan.');
    const { modules, ...rest } = product;
    return {
      ...rest,
      ...this.stats(modules),
      startingPrice: this.startingPrice(rest),
      curriculum: await Promise.all(modules.map(async (m) => ({
        ...m,
        lessons: await Promise.all(m.lessons.map(async ({ id, isPreview, videoAsset, thumbnailAsset, ...l }) => ({
          ...l, durationSec: lessonDuration({ ...l, videoAsset }), isPreview, previewLessonId: isPreview ? id : null,
          ...(await this.thumbnails.view({ isPreview, videoAsset, thumbnailAsset })),
        }))),
      }))),
    };
  }

  /** Kelas di dalam bundel: deskripsi dipendekkan + jumlah modul/lesson & durasi */
  private bundleProduct({ modules, description, ...product }: { slug: string; title: string; coverUrl: string | null; description: string | null; modules: { lessons: Parameters<typeof lessonDuration>[0][] }[] }) {
    const short = description && description.length > 280 ? `${description.slice(0, 277).trimEnd()}…` : description;
    return { ...product, description: short, ...this.stats(modules) };
  }

  private stats(modules: { lessons: Parameters<typeof lessonDuration>[0][] }[]) {
    const lessons = modules.flatMap((m) => m.lessons);
    return {
      moduleCount: modules.length,
      lessonCount: lessons.length,
      totalDurationSec: lessons.reduce((t, l) => t + (lessonDuration(l) ?? 0), 0),
    };
  }

  /** Harga termurah dari paket aktif — harga yang benar-benar bisa dibeli; null bila belum ada paket. */
  private startingPrice(p: { plans: { price: number }[] }) {
    return p.plans.length ? Math.min(...p.plans.map((x) => x.price)) : null;
  }
}
