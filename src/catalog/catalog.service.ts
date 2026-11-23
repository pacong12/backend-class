import { Injectable, NotFoundException } from '@nestjs/common';
import { LESSON_DURATION_SELECT, lessonDuration } from '../content/lesson-duration.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LESSON_MEDIA_SELECT, LessonThumbnails } from '../content/lesson-thumbnail.js';

const PUBLISHED_LESSONS = { where: { isPublished: true }, orderBy: { position: 'asc' as const } };

/** Data untuk halaman jualan. Hanya kelas & paket yang terbit; isi materi tidak pernah dikirim. */
@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly thumbnails: LessonThumbnails,
  ) {}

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
          thumbnailUrl: await this.thumbnails.url({ isPreview, videoAsset, thumbnailAsset }),
        }))),
      }))),
    };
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
