import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

const PUBLISHED_LESSONS = { where: { isPublished: true }, orderBy: { position: 'asc' as const } };

/** Data untuk halaman jualan. Hanya kelas & paket yang terbit; isi materi tidak pernah dikirim. */
@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const products = await this.prisma.product.findMany({
      where: { isPublished: true },
      orderBy: { createdAt: 'asc' },
      select: {
        slug: true, title: true, description: true, coverUrl: true, price: true, compareAtPrice: true,
        plans: { where: { isActive: true }, orderBy: { tier: 'asc' }, select: { code: true, name: true, tier: true, price: true } },
        modules: { where: { isPublished: true }, select: { lessons: { ...PUBLISHED_LESSONS, select: { durationSec: true } } } },
      },
    });
    return products.map(({ modules, ...p }) => ({ ...p, ...this.stats(modules), startingPrice: this.startingPrice(p) }));
  }

  async detail(slug: string) {
    const product = await this.prisma.product.findFirst({
      where: { slug, isPublished: true },
      select: {
        slug: true, title: true, description: true, coverUrl: true, price: true, compareAtPrice: true,
        plans: { where: { isActive: true }, orderBy: { tier: 'asc' }, select: { code: true, name: true, tier: true, price: true } },
        modules: {
          where: { isPublished: true },
          orderBy: { position: 'asc' },
          select: {
            title: true, summary: true, minTier: true,
            lessons: {
              ...PUBLISHED_LESSONS,
              // Silabus saja: judul & durasi. id hanya untuk lesson preview (boleh ditonton tanpa membeli).
              select: { id: true, title: true, type: true, durationSec: true, minTier: true, isPreview: true },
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
      curriculum: modules.map((m) => ({
        ...m,
        lessons: m.lessons.map(({ id, isPreview, ...l }) => ({ ...l, isPreview, previewLessonId: isPreview ? id : null })),
      })),
    };
  }

  private stats(modules: { lessons: { durationSec: number | null }[] }[]) {
    const lessons = modules.flatMap((m) => m.lessons);
    return {
      moduleCount: modules.length,
      lessonCount: lessons.length,
      totalDurationSec: lessons.reduce((t, l) => t + (l.durationSec ?? 0), 0),
    };
  }

  /** Harga termurah dari paket aktif; bila belum ada paket, pakai harga produk. */
  private startingPrice(p: { price: number; plans: { price: number }[] }) {
    return p.plans.length ? Math.min(...p.plans.map((x) => x.price)) : p.price;
  }
}
