import { NotFoundException } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../common/decorators.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';

const productRow = (over: Record<string, unknown> = {}) => ({
  slug: 'kelas', title: 'Kelas AI', description: 'd', coverUrl: null, compareAtPrice: 199000,
  plans: [{ code: 'standar', name: 'Standar', tier: 1, price: 150000 }, { code: 'kreator', name: 'Kreator', tier: 2, price: 300000 }],
  modules: [
    { title: 'Bab 1', summary: null, minTier: 1, lessons: [
      { id: 'l1', title: 'Intro', type: 'VIDEO', durationSec: 120, minTier: 1, isPreview: true },
      { id: 'l2', title: 'Dasar', type: 'VIDEO', durationSec: null, minTier: 1, isPreview: false },
    ] },
    { title: 'Bab 2', summary: null, minTier: 2, lessons: [{ id: 'l3', title: 'Pro', type: 'TEXT', durationSec: 300, minTier: 2, isPreview: false }] },
  ],
  ...over,
});

function setup() {
  const prisma = { product: { findMany: vi.fn(), findFirst: vi.fn() } };
  const thumbnails = { view: vi.fn().mockResolvedValue({ thumbnail: null, thumbnailUrl: null }) };
  const storage = { readUrl: vi.fn().mockResolvedValue({ url: 'https://signed.test/v', expiresAt: new Date(0) }) };
  return { service: new CatalogService(prisma as any, thumbnails as any, storage as any), prisma, thumbnails, storage };
}

describe('CatalogService', () => {
  it('controller katalog terbuka tanpa login', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, CatalogController)).toBe(true);
  });

  it('daftar: hanya produk, paket, modul, dan lesson yang terbit', async () => {
    const s = setup();
    s.prisma.product.findMany.mockResolvedValue([]);
    await s.service.list();
    const q = s.prisma.product.findMany.mock.calls[0][0];
    expect(q.where).toEqual({ isPublished: true });
    expect(q.orderBy).toEqual([{ position: 'asc' }, { createdAt: 'asc' }]); // urutan diatur admin
    expect(q.select.plans.where).toEqual({ isActive: true });
    expect(q.select.modules.where).toEqual({ isPublished: true });
    expect(q.select.modules.select.lessons.where).toEqual({ isPublished: true });
  });

  it('daftar: statistik dan harga mulai dari paket termurah', async () => {
    const s = setup();
    s.prisma.product.findMany.mockResolvedValue([productRow()]);
    const [p] = await s.service.list();
    expect(p).toMatchObject({ moduleCount: 2, lessonCount: 3, totalDurationSec: 420, startingPrice: 150000 });
    expect(p).not.toHaveProperty('modules');
  });

  it('total durasi memakai durasi video bila lesson punya video', async () => {
    const s = setup();
    s.prisma.product.findMany.mockResolvedValue([productRow({ modules: [{ lessons: [
      { durationSec: 100, videoAsset: { durationSec: 600 } }, // video 10 menit, isian lesson diabaikan
      { durationSec: 300, videoAsset: null }, // lesson teks
    ] }] })]);
    expect((await s.service.list())[0].totalDurationSec).toBe(900);
  });

  it('harga mulai kosong (null) bila belum ada paket aktif — tidak ada harga yang bisa dibeli', async () => {
    const s = setup();
    s.prisma.product.findMany.mockResolvedValue([productRow({ plans: [] })]);
    expect((await s.service.list())[0].startingPrice).toBeNull();
  });

  it('detail: 404 untuk kelas yang tidak ada atau draf', async () => {
    const s = setup();
    s.prisma.product.findFirst.mockResolvedValue(null);
    await expect(s.service.detail('x')).rejects.toBeInstanceOf(NotFoundException);
    expect(s.prisma.product.findFirst.mock.calls[0][0].where).toEqual({ slug: 'x', isPublished: true });
  });

  it('detail: silabus tanpa isi materi; id lesson hanya untuk preview', async () => {
    const s = setup();
    s.prisma.product.findFirst.mockResolvedValue(productRow());
    const d = await s.service.detail('kelas');
    const lessons = d.curriculum.flatMap((m: any) => m.lessons);
    expect(lessons.map((l: any) => l.previewLessonId)).toEqual(['l1', null, null]);
    expect(lessons.every((l: any) => !('id' in l))).toBe(true);

    // Query tidak pernah memilih kolom isi materi
    const lessonSelect = s.prisma.product.findFirst.mock.calls[0][0].select.modules.select.lessons.select;
    for (const forbidden of ['videoAssetId', 'blocks', 'resources', 'prompts', 'body']) expect(lessonSelect).not.toHaveProperty(forbidden);
  });
});
