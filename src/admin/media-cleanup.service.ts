import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { describeError } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';

/** Upload yang dimulai lebih dari ini dan tetap tidak ada filenya dianggap batal. */
export const ABANDONED_UPLOAD_MS = 24 * 3_600_000;

/**
 * Membersihkan media R2 yang upload-nya tidak pernah selesai: data media dibuat saat admin meminta URL
 * upload, jadi bila upload batal datanya tertinggal tanpa file. Hanya media yang tidak dipakai di mana pun,
 * berumur > 24 jam, DAN filenya terbukti tidak ada di bucket yang dihapus — file yang ada tidak disentuh.
 */
@Injectable()
export class MediaCleanupService {
  private readonly log = new Logger(MediaCleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async removeAbandonedUploads(batch = 200) {
    if (!this.storage.configured) return { checked: 0, removed: 0 };
    const candidates = await this.prisma.mediaAsset.findMany({
      where: {
        provider: 'R2',
        createdAt: { lt: new Date(Date.now() - ABANDONED_UPLOAD_MS) },
        lessons: { none: {} },
        downloads: { none: {} },
        styleEntries: { none: {} },
        otherProductFiles: { none: {} },
      },
      select: { id: true, ref: true },
      take: batch,
    });
    let removed = 0;
    for (const m of candidates) {
      if (await this.storage.exists(m.ref)) continue;
      // deleteMany + syarat ulang: media yang baru saja dipakai admin tidak ikut terhapus
      const r = await this.prisma.mediaAsset.deleteMany({
        where: { id: m.id, lessons: { none: {} }, downloads: { none: {} }, styleEntries: { none: {} }, otherProductFiles: { none: {} } },
      });
      if (r.count) {
        removed++;
        await this.prisma.auditLog.create({ data: { action: 'media.cleanup', targetType: 'MediaAsset', targetId: m.id, meta: { ref: m.ref } } });
      }
    }
    return { checked: candidates.length, removed };
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: 'cleanup-abandoned-uploads' })
  async run() {
    try {
      const r = await this.removeAbandonedUploads();
      if (r.removed) this.log.log(`${r.removed} media tanpa file dihapus (dari ${r.checked} diperiksa)`);
    } catch (e) {
      this.log.error(`Gagal membersihkan media: ${describeError(e)}`);
    }
  }
}
