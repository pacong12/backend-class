import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import { ContentService } from './content.service.js';

const user = { id: 'u1', email: 'a@a.com', role: 'USER' as const };
const admin = { id: 'a1', email: 'admin@a.com', role: 'SUPERADMIN' as const };

const lessonRow = (over: Record<string, unknown> = {}, moduleOver: Record<string, unknown> = {}) => ({
  id: 'l2', isPublished: true, isPreview: false, minTier: 1, unlockAfterLessonId: null,
  module: { productId: 'p1', isPublished: true, minTier: 1, product: { isPublished: true }, ...moduleOver },
  ...over,
});

function setup() {
  const prisma = {
    lesson: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), count: vi.fn().mockResolvedValue(0) },
    product: { findMany: vi.fn() },
    download: { findUnique: vi.fn() },
    lessonProgress: { findUnique: vi.fn(), findMany: vi.fn(), upsert: vi.fn(), count: vi.fn().mockResolvedValue(0) },
    module: { findMany: vi.fn() },
    checklistItem: { findUnique: vi.fn() },
    checklistProgress: { findUnique: vi.fn(), create: vi.fn(), delete: vi.fn() },
  };
  const access = { resolve: vi.fn(), requireProduct: vi.fn() };
  const storage = { readUrl: vi.fn(async (key: string, ttl: number, as?: string) => ({ url: `https://r2.test/${key}?ttl=${ttl}${as ? `&as=${as}` : ''}`, expiresAt: new Date(Date.now() + ttl * 1000) })) };
  return { service: new ContentService(prisma as any, access as any, storage as any, { features: vi.fn().mockResolvedValue({}) } as any, { view: vi.fn().mockResolvedValue({ thumbnail: null, thumbnailUrl: null }) } as any), prisma, access, storage };
}

describe('ContentService – akses lesson (via setProgress)', () => {
  const open = (s: ReturnType<typeof setup>, u: AuthUser = user) => s.service.setProgress(u, 'l2', { completed: true });

  beforeEach(() => vi.useRealTimers());

  it('404 bila lesson tidak ada', async () => {
    const s = setup();
    s.prisma.lesson.findUnique.mockResolvedValue(null);
    await expect(open(s)).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([
    ['lesson draf', lessonRow({ isPublished: false })],
    ['modul draf', lessonRow({}, { isPublished: false })],
    ['produk draf', lessonRow({}, { product: { isPublished: false } })],
  ])('404 untuk USER bila %s', async (_, row) => {
    const s = setup();
    s.prisma.lesson.findUnique.mockResolvedValue(row);
    await expect(open(s)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('SUPERADMIN bisa membuka lesson draf', async () => {
    const s = setup();
    s.prisma.lesson.findUnique.mockResolvedValue(lessonRow({ isPublished: false }));
    s.access.resolve.mockResolvedValue({ tier: 2_147_483_647, isAdmin: true });
    s.prisma.lessonProgress.upsert.mockResolvedValue({ completedAt: new Date(), lastPositionSec: 0 });
    await expect(open(s, admin)).resolves.toMatchObject({ completed: true });
  });

  it('lesson preview terbuka tanpa enrollment', async () => {
    const s = setup();
    s.prisma.lesson.findUnique.mockResolvedValue(lessonRow({ isPreview: true }));
    s.prisma.lessonProgress.upsert.mockResolvedValue({ completedAt: new Date(), lastPositionSec: 0 });
    await expect(open(s)).resolves.toMatchObject({ completed: true });
    expect(s.access.resolve).not.toHaveBeenCalled();
  });

  it('403 tanpa enrollment', async () => {
    const s = setup();
    s.prisma.lesson.findUnique.mockResolvedValue(lessonRow());
    s.access.resolve.mockResolvedValue(null);
    await expect(open(s)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each([
    ['minTier lesson', lessonRow({ minTier: 2 })],
    ['minTier modul', lessonRow({}, { minTier: 2 })],
  ])('403 bila tier member di bawah %s', async (_, row) => {
    const s = setup();
    s.prisma.lesson.findUnique.mockResolvedValue(row);
    s.access.resolve.mockResolvedValue({ tier: 1, isAdmin: false });
    await expect(open(s)).rejects.toThrow('paket yang lebih tinggi');
    expect(s.prisma.lessonProgress.upsert).not.toHaveBeenCalled();
  });

  it('403 bila lesson prasyarat belum selesai, lolos setelah selesai', async () => {
    const s = setup();
    s.prisma.lesson.findUnique.mockResolvedValue(lessonRow({ unlockAfterLessonId: 'l1' }));
    s.access.resolve.mockResolvedValue({ tier: 1, isAdmin: false });
    s.prisma.lessonProgress.findUnique.mockResolvedValueOnce({ completedAt: null });
    await expect(open(s)).rejects.toThrow('pelajaran sebelumnya');

    s.prisma.lessonProgress.findUnique.mockResolvedValueOnce({ completedAt: new Date() });
    s.prisma.lessonProgress.upsert.mockResolvedValue({ completedAt: new Date(), lastPositionSec: 0 });
    await expect(open(s)).resolves.toMatchObject({ completed: true });
  });
});

describe('ContentService.setProgress', () => {
  function allowed() {
    const s = setup();
    s.prisma.lesson.findUnique.mockResolvedValue(lessonRow());
    s.access.resolve.mockResolvedValue({ tier: 1, isAdmin: false });
    s.prisma.lessonProgress.upsert.mockResolvedValue({ completedAt: null, lastPositionSec: 10 });
    return s;
  }

  it('hanya menyimpan posisi tanpa mengubah status selesai', async () => {
    const s = allowed();
    await s.service.setProgress(user, 'l2', { lastPositionSec: 10 });
    expect(s.prisma.lessonProgress.upsert.mock.calls[0][0].update).toEqual({ lastPositionSec: 10 });
  });

  it('completed=false menghapus tanda selesai', async () => {
    const s = allowed();
    await s.service.setProgress(user, 'l2', { completed: false });
    expect(s.prisma.lessonProgress.upsert.mock.calls[0][0].update).toEqual({ completedAt: null });
  });
});

describe('ContentService.getCourse – status locked', () => {
  it('mengunci lesson di atas tier member dan lesson yang prasyaratnya belum selesai', async () => {
    const s = setup();
    s.access.requireProduct.mockResolvedValue({ product: { id: 'p1', slug: 'k', title: 'K' }, access: { tier: 1, isAdmin: false } });
    s.prisma.module.findMany.mockResolvedValue([
      {
        id: 'm1', minTier: 1, lessons: [
          { id: 'a', minTier: 1, unlockAfterLessonId: null },
          { id: 'b', minTier: 1, unlockAfterLessonId: 'a' },
          { id: 'c', minTier: 1, unlockAfterLessonId: 'x' },
          { id: 'd', minTier: 2, unlockAfterLessonId: null },
        ],
      },
      { id: 'm2', minTier: 2, lessons: [{ id: 'e', minTier: 1, unlockAfterLessonId: null }] },
    ]);
    s.prisma.lessonProgress.findMany.mockResolvedValue([{ lessonId: 'a', completedAt: new Date(), lastPositionSec: 30 }]);

    const res = await s.service.getCourse(user, 'k');
    const locked = Object.fromEntries(res.modules.flatMap((m: any) => m.lessons.map((l: any) => [l.id, l.locked])));
    expect(locked).toEqual({ a: false, b: false, c: true, d: true, e: true });
    expect(res.modules[0].lessons[0]).toMatchObject({ completed: true, lastPositionSec: 30 });
  });
});

describe('ContentService.toggleChecklist', () => {
  it('403 tanpa akses ke produk item', async () => {
    const s = setup();
    s.prisma.checklistItem.findUnique.mockResolvedValue({ id: 'c1', productId: 'p1' });
    s.access.resolve.mockResolvedValue(null);
    await expect(s.service.toggleChecklist(user, 'c1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('mencentang lalu membatalkan', async () => {
    const s = setup();
    s.prisma.checklistItem.findUnique.mockResolvedValue({ id: 'c1', productId: 'p1' });
    s.access.resolve.mockResolvedValue({ tier: 1, isAdmin: false });
    s.prisma.checklistProgress.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'x' });
    await expect(s.service.toggleChecklist(user, 'c1')).resolves.toEqual({ done: true });
    await expect(s.service.toggleChecklist(user, 'c1')).resolves.toEqual({ done: false });
  });
});

describe('ContentService.listCourses – persentase progres', () => {
  it('penyebut hanya lesson yang bisa dibuka dengan tier member', async () => {
    const s = setup();
    s.prisma.product.findMany.mockResolvedValue([{ id: 'p1', slug: 'k', title: 'K', enrollments: [{ tier: 1 }] }]);
    s.prisma.lesson.count.mockResolvedValue(3);
    s.prisma.lessonProgress.count.mockResolvedValue(3);
    const [c] = await s.service.listCourses(user);

    expect(s.prisma.lesson.count.mock.calls[0][0].where).toEqual({
      isPublished: true, minTier: { lte: 1 }, module: { productId: 'p1', isPublished: true, minTier: { lte: 1 } },
    });
    expect(s.prisma.lessonProgress.count.mock.calls[0][0].where.lesson).toEqual(s.prisma.lesson.count.mock.calls[0][0].where);
    expect(c).toMatchObject({ lessonCount: 3, completedCount: 3, progressPercent: 100 });
    expect(c).not.toHaveProperty('enrollments');
  });

  it('superadmin: semua lesson terbit dihitung tanpa batas tier', async () => {
    const s = setup();
    s.prisma.product.findMany.mockResolvedValue([{ id: 'p1', slug: 'k', title: 'K', enrollments: [] }]);
    await s.service.listCourses(admin);
    expect(s.prisma.lesson.count.mock.calls[0][0].where).toEqual({ isPublished: true, module: { productId: 'p1', isPublished: true } });
  });
});

describe('ContentService – video & unduhan (R2)', () => {
  function lessonWith(videoAsset: unknown) {
    const s = setup();
    s.prisma.lesson.findUnique.mockResolvedValue(lessonRow());
    s.access.resolve.mockResolvedValue({ tier: 1, isAdmin: false });
    s.prisma.lesson.findUniqueOrThrow.mockResolvedValue({
      id: 'l2', moduleId: 'm1', videoAssetId: 'v1', unlockAfterLessonId: null, title: 'L',
      videoAsset, blocks: [], resources: [], prompts: [], checklist: [], progress: [],
    });
    return s;
  }

  it('video R2: signed URL 4 jam, key asli tidak dikirim', async () => {
    const s = lessonWith({ kind: 'VIDEO', provider: 'R2', ref: 'video/2026/x/a.mp4', durationSec: 300 });
    const l: any = await s.service.getLesson(user, 'l2');
    expect(s.storage.readUrl).toHaveBeenCalledWith('video/2026/x/a.mp4', 4 * 3600);
    expect(l.video).toMatchObject({ kind: 'VIDEO', provider: 'R2', durationSec: 300, url: 'https://r2.test/video/2026/x/a.mp4?ttl=14400' });
    expect(l.video).not.toHaveProperty('ref');
    expect(l).not.toHaveProperty('videoAsset');
    expect(l).not.toHaveProperty('videoAssetId');
  });

  it('video Bunny/Vimeo: id embed dikirim apa adanya, tanpa signing', async () => {
    const s = lessonWith({ kind: 'VIDEO', provider: 'BUNNY', ref: 'bunny-id', durationSec: null });
    const l: any = await s.service.getLesson(user, 'l2');
    expect(l.video).toEqual({ kind: 'VIDEO', provider: 'BUNNY', durationSec: null, ref: 'bunny-id' });
    expect(s.storage.readUrl).not.toHaveBeenCalled();
  });

  it('lesson tanpa video: video = null', async () => {
    const s = lessonWith(null);
    expect(((await s.service.getLesson(user, 'l2')) as any).video).toBeNull();
  });

  const download = (over: Record<string, unknown> = {}, productPublished = true) => ({
    id: 'd1', isPublished: true, minTier: 1,
    asset: { provider: 'R2', ref: 'file/2026/x/preset.zip', filename: 'Preset Ngedit.zip' },
    group: { productId: 'p1', product: { isPublished: productPublished } },
    ...over,
  });

  it('link unduhan 10 menit dengan nama file asli', async () => {
    const s = setup();
    s.prisma.download.findUnique.mockResolvedValue(download());
    s.access.resolve.mockResolvedValue({ tier: 1, isAdmin: false });
    await expect(s.service.downloadLink(user, 'd1')).resolves.toMatchObject({ filename: 'Preset Ngedit.zip', url: expect.stringContaining('ttl=600') });
    expect(s.storage.readUrl).toHaveBeenCalledWith('file/2026/x/preset.zip', 600, 'Preset Ngedit.zip');
  });

  it.each([
    ['tidak ada', null],
    ['draf', download({ isPublished: false })],
    ['kelasnya draf', download({}, false)],
  ])('404 bila file %s', async (_, row) => {
    const s = setup();
    s.prisma.download.findUnique.mockResolvedValue(row);
    await expect(s.service.downloadLink(user, 'd1')).rejects.toBeInstanceOf(NotFoundException);
    expect(s.storage.readUrl).not.toHaveBeenCalled();
  });

  it('403 tanpa akses atau tier kurang — URL tidak pernah dibuat', async () => {
    const s = setup();
    s.prisma.download.findUnique.mockResolvedValue(download({ minTier: 2 }));
    s.access.resolve.mockResolvedValueOnce(null);
    await expect(s.service.downloadLink(user, 'd1')).rejects.toBeInstanceOf(ForbiddenException);
    s.access.resolve.mockResolvedValueOnce({ tier: 1, isAdmin: false });
    await expect(s.service.downloadLink(user, 'd1')).rejects.toThrow('paket yang lebih tinggi');
    expect(s.storage.readUrl).not.toHaveBeenCalled();
  });

  it('file bukan di R2 ditolak; nama file cadangan dari key', async () => {
    const s = setup();
    s.access.resolve.mockResolvedValue({ tier: 1, isAdmin: false });
    s.prisma.download.findUnique.mockResolvedValueOnce(download({ asset: { provider: 'VIMEO', ref: 'x', filename: null } }));
    await expect(s.service.downloadLink(user, 'd1')).rejects.toThrow('tidak tersimpan');
    s.prisma.download.findUnique.mockResolvedValueOnce(download({ asset: { provider: 'R2', ref: 'file/2026/x/asli.pdf', filename: null } }));
    await expect(s.service.downloadLink(user, 'd1')).resolves.toMatchObject({ filename: 'asli.pdf' });
  });
});
