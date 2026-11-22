import { ABANDONED_UPLOAD_MS, MediaCleanupService } from './media-cleanup.service.js';

function setup(opts: { configured?: boolean; candidates?: { id: string; ref: string }[]; existing?: string[] } = {}) {
  const prisma = {
    mediaAsset: { findMany: vi.fn().mockResolvedValue(opts.candidates ?? []), deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
    auditLog: { create: vi.fn() },
  };
  const storage = { configured: opts.configured ?? true, exists: vi.fn(async (k: string) => (opts.existing ?? []).includes(k)) };
  return { service: new MediaCleanupService(prisma as any, storage as any), prisma, storage };
}

describe('MediaCleanupService', () => {
  it('hanya menyasar media R2 > 24 jam yang tidak dipakai di mana pun', async () => {
    const s = setup();
    await s.service.removeAbandonedUploads();
    const where = s.prisma.mediaAsset.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ provider: 'R2', lessons: { none: {} }, downloads: { none: {} }, styleEntries: { none: {} } });
    expect(Math.abs(where.createdAt.lt.getTime() - (Date.now() - ABANDONED_UPLOAD_MS))).toBeLessThan(1000);
  });

  it('file yang ada di bucket tidak dihapus; yang tidak ada dihapus & dicatat', async () => {
    const s = setup({ candidates: [{ id: 'a', ref: 'video/hilang.mp4' }, { id: 'b', ref: 'video/ada.mp4' }], existing: ['video/ada.mp4'] });
    await expect(s.service.removeAbandonedUploads()).resolves.toEqual({ checked: 2, removed: 1 });
    expect(s.prisma.mediaAsset.deleteMany).toHaveBeenCalledOnce();
    expect(s.prisma.mediaAsset.deleteMany.mock.calls[0][0].where).toMatchObject({ id: 'a', lessons: { none: {} } });
    expect(s.prisma.auditLog.create.mock.calls[0][0].data).toMatchObject({ action: 'media.cleanup', targetId: 'a', meta: { ref: 'video/hilang.mp4' } });
  });

  it('media yang baru saja dipakai saat proses berjalan tidak ikut terhapus', async () => {
    const s = setup({ candidates: [{ id: 'a', ref: 'x' }] });
    s.prisma.mediaAsset.deleteMany.mockResolvedValue({ count: 0 });
    await expect(s.service.removeAbandonedUploads()).resolves.toEqual({ checked: 1, removed: 0 });
    expect(s.prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('R2 belum dikonfigurasi: tidak melakukan apa pun', async () => {
    const s = setup({ configured: false });
    await expect(s.service.removeAbandonedUploads()).resolves.toEqual({ checked: 0, removed: 0 });
    expect(s.prisma.mediaAsset.findMany).not.toHaveBeenCalled();
  });

  it('error saat job berjalan tidak menghentikan aplikasi', async () => {
    const s = setup();
    s.prisma.mediaAsset.findMany.mockRejectedValue(new Error('db down'));
    await expect(s.service.run()).resolves.toBeUndefined();
  });
});
