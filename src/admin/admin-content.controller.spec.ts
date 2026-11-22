import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ROLES_KEY } from '../common/decorators.js';
import { Prisma } from '../generated/prisma/client.js';
import { AdminContentController } from './admin-content.controller.js';

const admin = { id: 'a1', email: 'admin@a.com', role: 'SUPERADMIN' as const };
const prismaError = (code: string) => new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: 'test' });

/** Delegate Prisma tiruan dengan semua method yang dipakai controller. */
const delegate = () => ({
  findMany: vi.fn().mockResolvedValue([]),
  findUnique: vi.fn().mockResolvedValue(null),
  findUniqueOrThrow: vi.fn(),
  create: vi.fn(async ({ data }: any) => ({ id: 'new-id', ...data })),
  update: vi.fn(async ({ where, data }: any) => ({ ...where, ...data })),
  delete: vi.fn().mockResolvedValue({}),
  deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  createMany: vi.fn().mockResolvedValue({ count: 0 }),
  aggregate: vi.fn().mockResolvedValue({ _max: { position: null } }),
});

function setup() {
  const prisma = {
    product: delegate(), productPlan: delegate(), module: delegate(), lesson: delegate(),
    lessonBlock: delegate(), lessonResource: delegate(), mediaAsset: delegate(),
    promptCategory: delegate(), prompt: delegate(), downloadGroup: delegate(), download: delegate(),
    styleSheet: delegate(), styleEntry: delegate(), checklistItem: delegate(),
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const audit = { log: vi.fn().mockResolvedValue({}) };
  const storage = {
    uploadUrl: vi.fn(async (key: string) => ({ url: `https://r2.test/put/${key}`, expiresAt: new Date() })),
    readUrl: vi.fn(async (key: string) => ({ url: `https://r2.test/get/${key}`, expiresAt: new Date() })),
  };
  return { ctrl: new AdminContentController(prisma as any, audit as any, storage as any), prisma, audit, storage };
}

describe('AdminContentController', () => {
  it('seluruh controller dibatasi untuk SUPERADMIN', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminContentController)).toEqual(['SUPERADMIN']);
  });

  describe('pemetaan error Prisma', () => {
    it.each([
      ['P2002 (unik bentrok)', 'P2002', ConflictException],
      ['P2025 (tidak ditemukan)', 'P2025', NotFoundException],
      ['P2003 (masih direferensikan)', 'P2003', ConflictException],
    ])('%s → %s', async (_, code, Err) => {
      const { ctrl, prisma, audit } = setup();
      prisma.product.update.mockRejectedValue(prismaError(code));
      await expect(ctrl.updateProduct(admin, 'p1', { title: 'x' })).rejects.toBeInstanceOf(Err);
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('error lain diteruskan apa adanya', async () => {
      const { ctrl, prisma } = setup();
      const boom = new Error('koneksi putus');
      prisma.product.create.mockRejectedValue(boom);
      await expect(ctrl.createProduct(admin, { slug: 'a', title: 'A' })).rejects.toBe(boom);
    });

    it('hapus yang gagal tidak menulis audit log', async () => {
      const { ctrl, prisma, audit } = setup();
      prisma.mediaAsset.delete.mockRejectedValue(prismaError('P2003'));
      await expect(ctrl.deleteMedia(admin, 'm1')).rejects.toBeInstanceOf(ConflictException);
      expect(audit.log).not.toHaveBeenCalled();
    });
  });

  describe('audit log', () => {
    it('mencatat pembuatan dengan id baris baru', async () => {
      const { ctrl, audit } = setup();
      await ctrl.createProduct(admin, { slug: 'a', title: 'A' });
      expect(audit.log).toHaveBeenCalledWith('a1', 'product.create', 'Product', 'new-id');
    });

    it('mencatat penghapusan', async () => {
      const { ctrl, audit } = setup();
      await ctrl.deleteLesson(admin, 'l1');
      expect(audit.log).toHaveBeenCalledWith('a1', 'lesson.delete', 'Lesson', 'l1');
    });
  });

  describe('posisi otomatis', () => {
    it('item pertama mendapat posisi 1', async () => {
      const { ctrl, prisma } = setup();
      const row = await ctrl.createModule(admin, 'p1', { title: 'Bab 1' });
      expect(row).toMatchObject({ productId: 'p1', position: 1 });
      expect(prisma.module.aggregate).toHaveBeenCalledWith({ where: { productId: 'p1' }, _max: { position: true } });
    });

    it('item berikutnya = posisi terbesar + 1, dihitung per induk', async () => {
      const { ctrl, prisma } = setup();
      prisma.lesson.aggregate.mockResolvedValue({ _max: { position: 4 } });
      const row = await ctrl.createLesson(admin, 'm9', { slug: 'x', title: 'X' });
      expect(row).toMatchObject({ moduleId: 'm9', position: 5 });
      expect(prisma.lesson.aggregate).toHaveBeenCalledWith({ where: { moduleId: 'm9' }, _max: { position: true } });
    });

    it.each([
      ['prompt', (c: AdminContentController) => c.createPrompt(admin, 'g1', { title: 't', content: 'c' }), 'prompt', 'categoryId'],
      ['download', (c: AdminContentController) => c.createDownload(admin, 'g1', { assetId: 'a', title: 't' }), 'download', 'groupId'],
      ['checklist', (c: AdminContentController) => c.createChecklistItem(admin, 'g1', { label: 'l' }), 'checklistItem', 'productId'],
    ])('%s mengikuti aturan yang sama', async (_, run, model, parentKey) => {
      const s = setup();
      (s.prisma as any)[model].aggregate.mockResolvedValue({ _max: { position: 2 } });
      await expect(run(s.ctrl)).resolves.toMatchObject({ [parentKey]: 'g1', position: 3 });
    });
  });

  describe('reorder', () => {
    const existing = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

    it.each([
      ['ada id yang kurang', ['a', 'b']],
      ['ada id asing', ['a', 'b', 'z']],
      ['ada id ganda', ['a', 'a', 'b']],
      ['ada tambahan', ['a', 'b', 'c', 'd']],
    ])('menolak bila %s', async (_, ids) => {
      const { ctrl, prisma } = setup();
      prisma.module.findMany.mockResolvedValue(existing);
      await expect(ctrl.reorderModules(admin, 'p1', { ids })).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('dua tahap: semua ke posisi negatif dulu, lalu ke posisi final', async () => {
      const { ctrl, prisma, audit } = setup();
      prisma.module.findMany.mockResolvedValue(existing);
      await expect(ctrl.reorderModules(admin, 'p1', { ids: ['c', 'a', 'b'] })).resolves.toEqual({ ok: true });

      const calls = prisma.module.update.mock.calls.map(([q]: any) => [q.where.id, q.data.position]);
      expect(calls).toEqual([['c', -1], ['a', -2], ['b', -3], ['c', 1], ['a', 2], ['b', 3]]);
      expect(prisma.$transaction).toHaveBeenCalledOnce();
      expect(audit.log).toHaveBeenCalledWith('a1', 'module.reorder', 'Product', 'p1');
    });

    it('lesson memakai aturan yang sama, dibatasi pada modulnya', async () => {
      const { ctrl, prisma } = setup();
      prisma.lesson.findMany.mockResolvedValue([{ id: 'x' }, { id: 'y' }]);
      await ctrl.reorderLessons(admin, 'm1', { ids: ['y', 'x'] });
      expect(prisma.lesson.findMany).toHaveBeenCalledWith({ where: { moduleId: 'm1' }, select: { id: true } });
      expect(prisma.lesson.update.mock.calls.at(-1)![0]).toEqual({ where: { id: 'x' }, data: { position: 2 } });
    });
  });

  describe('ganti blok & lampiran lesson', () => {
    it('blok lama dihapus, blok baru diberi posisi berurutan mulai 1', async () => {
      const { ctrl, prisma } = setup();
      const blocks = [{ type: 'MARKDOWN', content: { text: 'a' } }, { type: 'CODE', content: { code: 'b' } }] as any;
      await expect(ctrl.replaceBlocks(admin, 'l1', { blocks })).resolves.toEqual({ count: 2 });
      expect(prisma.lessonBlock.deleteMany).toHaveBeenCalledWith({ where: { lessonId: 'l1' } });
      expect(prisma.lessonBlock.createMany.mock.calls[0][0].data).toEqual([
        { lessonId: 'l1', position: 1, type: 'MARKDOWN', content: { text: 'a' } },
        { lessonId: 'l1', position: 2, type: 'CODE', content: { code: 'b' } },
      ]);
    });

    it('daftar kosong menghapus semua blok', async () => {
      const { ctrl, prisma } = setup();
      await expect(ctrl.replaceBlocks(admin, 'l1', { blocks: [] })).resolves.toEqual({ count: 0 });
      expect(prisma.lessonBlock.deleteMany).toHaveBeenCalled();
    });

    it('lampiran diberi posisi berurutan mulai 0', async () => {
      const { ctrl, prisma } = setup();
      await ctrl.replaceResources(admin, 'l1', { resources: [{ title: 'A', url: 'https://a' }, { title: 'B', url: 'https://b' }] });
      expect(prisma.lessonResource.createMany.mock.calls[0][0].data.map((r: any) => r.position)).toEqual([0, 1]);
    });
  });

  describe('media', () => {
    it('sizeBytes BigInt diubah ke number supaya bisa dijadikan JSON', async () => {
      const { ctrl, prisma } = setup();
      prisma.mediaAsset.findMany.mockResolvedValue([{ id: 'm1', sizeBytes: 1048576n }, { id: 'm2', sizeBytes: null }]);
      const rows = await ctrl.media();
      expect(rows).toEqual([{ id: 'm1', sizeBytes: 1048576 }, { id: 'm2', sizeBytes: null }]);
      expect(() => JSON.stringify(rows)).not.toThrow();
    });
  });

  describe('lembar gaya', () => {
    it('settings default {} bila tidak dikirim', async () => {
      const { ctrl, prisma } = setup();
      await ctrl.createStyleEntry(admin, 's1', { name: 'Cinematic' });
      expect(prisma.styleEntry.create.mock.calls[0][0].data).toMatchObject({ sheetId: 's1', settings: {}, position: 1 });
    });

    it('update tanpa settings tidak menimpa settings lama', async () => {
      const { ctrl, prisma } = setup();
      await ctrl.updateStyleEntry(admin, 'e1', { name: 'Baru' });
      expect(prisma.styleEntry.update.mock.calls[0][0].data.settings).toBeUndefined();
    });
  });

  describe('prasyarat lesson (unlockAfterLessonId)', () => {
    /** Graf lesson tiruan: id → { produk, prasyarat } */
    function withLessons(graph: Record<string, { product: string; after?: string | null }>, moduleProduct = 'p1') {
      const s = setup();
      s.prisma.module.findUnique.mockResolvedValue({ productId: moduleProduct });
      s.prisma.lesson.findUnique.mockImplementation(async ({ where, select }: any) => {
        const l = graph[where.id];
        if (!l) return null;
        if (select?.moduleId) return { moduleId: 'm1' };
        if (select?.unlockAfterLessonId) return { unlockAfterLessonId: l.after ?? null };
        return { module: { productId: l.product } };
      });
      return s;
    }

    it('lesson tidak boleh menjadi prasyarat dirinya sendiri', async () => {
      const s = withLessons({ a: { product: 'p1' } });
      await expect(s.ctrl.updateLesson(admin, 'a', { unlockAfterLessonId: 'a' })).rejects.toThrow('dirinya sendiri');
    });

    it('prasyarat harus dari kelas yang sama', async () => {
      const s = withLessons({ x: { product: 'p-lain' } });
      await expect(s.ctrl.createLesson(admin, 'm1', { slug: 'b', title: 'B', unlockAfterLessonId: 'x' })).rejects.toThrow('kelas yang sama');
      expect(s.prisma.lesson.create).not.toHaveBeenCalled();
    });

    it('404 bila lesson prasyarat tidak ada', async () => {
      const s = withLessons({});
      await expect(s.ctrl.createLesson(admin, 'm1', { slug: 'b', title: 'B', unlockAfterLessonId: 'zzz' })).rejects.toThrow('prasyarat tidak ditemukan');
    });

    it('menolak lingkaran tidak langsung: a → c sementara c → b → a', async () => {
      const s = withLessons({ a: { product: 'p1' }, b: { product: 'p1', after: 'a' }, c: { product: 'p1', after: 'b' } });
      await expect(s.ctrl.updateLesson(admin, 'a', { unlockAfterLessonId: 'c' })).rejects.toThrow('lingkaran');
      expect(s.prisma.lesson.update).not.toHaveBeenCalled();
    });

    it('rantai lurus diterima: c → b sementara b → a', async () => {
      const s = withLessons({ a: { product: 'p1' }, b: { product: 'p1', after: 'a' }, c: { product: 'p1' } });
      await expect(s.ctrl.updateLesson(admin, 'c', { unlockAfterLessonId: 'b' })).resolves.toBeDefined();
    });

    it('lingkaran lama di data tidak membuat pengecekan berputar selamanya', async () => {
      const s = withLessons({ a: { product: 'p1' }, x: { product: 'p1', after: 'y' }, y: { product: 'p1', after: 'x' } });
      await expect(s.ctrl.updateLesson(admin, 'a', { unlockAfterLessonId: 'x' })).resolves.toBeDefined();
    });

    it('null menghapus prasyarat tanpa pengecekan', async () => {
      const s = withLessons({});
      await s.ctrl.updateLesson(admin, 'a', { unlockAfterLessonId: null });
      expect(s.prisma.lesson.update).toHaveBeenCalledWith({ where: { id: 'a' }, data: { unlockAfterLessonId: null } });
    });
  });

  describe('upload media ke R2', () => {
    it('membuat media R2 dengan key unik dan URL upload ber-Content-Type', async () => {
      const { ctrl, prisma, storage, audit } = setup();
      const res: any = await ctrl.requestUpload(admin, { kind: 'VIDEO' as any, filename: 'Intro Kelas.mp4', mimeType: 'Video/MP4', sizeBytes: 1048576 });
      const key = storage.uploadUrl.mock.calls[0][0];
      expect(key).toMatch(/^video\/\d{4}\/[0-9a-f-]{36}\/Intro-Kelas\.mp4$/);
      expect(storage.uploadUrl).toHaveBeenCalledWith(key, 'video/mp4');
      expect(prisma.mediaAsset.create.mock.calls[0][0].data).toMatchObject({ kind: 'VIDEO', provider: 'R2', ref: key, filename: 'Intro Kelas.mp4', mimeType: 'video/mp4' });
      expect(res.upload).toMatchObject({ method: 'PUT', url: `https://r2.test/put/${key}`, headers: { 'Content-Type': 'video/mp4' } });
      expect(res.asset.sizeBytes).toBe(1048576);
      expect(audit.log).toHaveBeenCalledWith('a1', 'media.upload', 'MediaAsset', 'new-id', expect.objectContaining({ key }));
    });

    it.each([
      ['VIDEO', 'application/zip'],
      ['IMAGE', 'video/mp4'],
    ])('%s dengan tipe %s ditolak sebelum apa pun dibuat', async (kind, mimeType) => {
      const { ctrl, prisma, storage } = setup();
      await expect(ctrl.requestUpload(admin, { kind: kind as any, filename: 'x', mimeType, sizeBytes: 1 })).rejects.toBeInstanceOf(BadRequestException);
      expect(storage.uploadUrl).not.toHaveBeenCalled();
      expect(prisma.mediaAsset.create).not.toHaveBeenCalled();
    });

    it('FILE boleh tipe apa pun', async () => {
      const { ctrl } = setup();
      await expect(ctrl.requestUpload(admin, { kind: 'FILE' as any, filename: 'preset.zip', mimeType: 'application/zip', sizeBytes: 10 })).resolves.toBeDefined();
    });

    it('pratinjau admin: R2 → signed URL; provider lain → ref', async () => {
      const { ctrl, prisma } = setup();
      prisma.mediaAsset.findUnique.mockResolvedValueOnce({ provider: 'R2', ref: 'image/2026/x/a.png' }).mockResolvedValueOnce({ provider: 'BUNNY', ref: 'b-1' });
      await expect(ctrl.mediaUrl('m1')).resolves.toMatchObject({ provider: 'R2', url: 'https://r2.test/get/image/2026/x/a.png' });
      await expect(ctrl.mediaUrl('m2')).resolves.toEqual({ provider: 'BUNNY', ref: 'b-1' });
    });
  });
});
