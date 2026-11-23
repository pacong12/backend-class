import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminWriter, assertSameSet, nextPosition, twoPhaseReorder } from './admin-writer.service.js';
import type * as D from './admin.dto.js';
import { THUMBNAIL_VIDEO_MAX_BYTES, THUMBNAIL_VIDEO_MAX_SEC } from '../content/lesson-thumbnail.js';
import { isSignable } from '../storage/storage.service.js';

/** Kurikulum: modul, lesson, isi lesson (blok & lampiran), urutan, dan prasyarat. */
@Injectable()
export class AdminCurriculumService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly writer: AdminWriter,
  ) {}

  // ───────── Modul ─────────
  listModules(productId: string) {
    return this.prisma.module.findMany({
      where: { productId },
      orderBy: { position: 'asc' },
      include: { lessons: { orderBy: { position: 'asc' }, select: { id: true, slug: true, title: true, position: true, isPublished: true } } },
    });
  }

  async createModule(actor: AuthUser, productId: string, dto: D.CreateModuleDto) {
    const position = await nextPosition(this.prisma.module.aggregate({ where: { productId }, _max: { position: true } }));
    return this.writer.save(actor, 'module.create', 'Module', () => this.prisma.module.create({ data: { ...dto, productId, position } }));
  }

  updateModule(actor: AuthUser, id: string, dto: D.UpdateModuleDto) {
    return this.writer.save(actor, 'module.update', 'Module', () => this.prisma.module.update({ where: { id }, data: dto }));
  }

  removeModule(actor: AuthUser, id: string) {
    return this.writer.run(actor, 'module.delete', 'Module', id, () => this.prisma.module.delete({ where: { id } }));
  }

  async reorderModules(actor: AuthUser, productId: string, ids: string[]) {
    const rows = await this.prisma.module.findMany({ where: { productId }, select: { id: true } });
    assertSameSet(rows.map((r) => r.id), ids);
    await this.writer.run(actor, 'module.reorder', 'Product', productId, () =>
      this.prisma.$transaction(twoPhaseReorder(ids, (id, position) => this.prisma.module.update({ where: { id }, data: { position } }))));
    return { ok: true };
  }

  // ───────── Lesson ─────────
  getLesson(id: string) {
    return this.prisma.lesson.findUniqueOrThrow({
      where: { id },
      include: { blocks: { orderBy: { position: 'asc' } }, resources: { orderBy: { position: 'asc' } }, videoAsset: true },
    });
  }

  async createLesson(actor: AuthUser, moduleId: string, dto: D.CreateLessonDto) {
    await this.assertThumbnail(dto.thumbnailAssetId, dto.videoAssetId);
    if (dto.unlockAfterLessonId) await this.assertUnlockTarget(null, moduleId, dto.unlockAfterLessonId);
    const position = await nextPosition(this.prisma.lesson.aggregate({ where: { moduleId }, _max: { position: true } }));
    return this.writer.save(actor, 'lesson.create', 'Lesson', () => this.prisma.lesson.create({ data: { ...dto, moduleId, position } }));
  }

  async updateLesson(actor: AuthUser, id: string, dto: D.UpdateLessonDto) {
    if (dto.thumbnailAssetId || dto.videoAssetId) {
      const current = await this.prisma.lesson.findUnique({ where: { id }, select: { videoAssetId: true, thumbnailAssetId: true } });
      if (!current) throw new NotFoundException('Data tidak ditemukan.');
      const video = dto.videoAssetId === undefined ? current.videoAssetId : dto.videoAssetId;
      await this.assertThumbnail(dto.thumbnailAssetId === undefined ? current.thumbnailAssetId : dto.thumbnailAssetId, video);
    }
    if (dto.unlockAfterLessonId) {
      const lesson = await this.prisma.lesson.findUnique({ where: { id }, select: { moduleId: true } });
      if (!lesson) throw new NotFoundException('Data tidak ditemukan.');
      await this.assertUnlockTarget(id, lesson.moduleId, dto.unlockAfterLessonId);
    }
    return this.writer.save(actor, 'lesson.update', 'Lesson', () => this.prisma.lesson.update({ where: { id }, data: dto }));
  }

  /**
   * Thumbnail: gambar (termasuk GIF/WebP animasi) atau video teaser pendek. Video teaser harus file tersendiri
   * (R2/S3 atau URL https, bukan video lesson itu sendiri — supaya video berbayar tidak bocor lewat silabus publik),
   * maks 60 detik & 30 MB.
   */
  private async assertThumbnail(assetId: string | null | undefined, lessonVideoId: string | null | undefined) {
    if (!assetId) return;
    const a = await this.prisma.mediaAsset.findUnique({ where: { id: assetId }, select: { kind: true, provider: true, ref: true, durationSec: true, sizeBytes: true } });
    if (!a) throw new NotFoundException('Media thumbnail tidak ditemukan.');
    if (a.kind === 'IMAGE') return;
    if (a.kind !== 'VIDEO') throw new BadRequestException('Thumbnail harus gambar atau video pendek.');
    if (assetId === lessonVideoId) throw new BadRequestException('Thumbnail tidak boleh memakai video lesson itu sendiri; unggah video teaser pendek terpisah.');
    if (!isSignable(a.provider) && !a.ref.startsWith('https://')) throw new BadRequestException('Video teaser harus file di penyimpanan (R2) atau URL https, bukan embed.');
    if (a.durationSec != null && a.durationSec > THUMBNAIL_VIDEO_MAX_SEC) throw new BadRequestException(`Video teaser maksimal ${THUMBNAIL_VIDEO_MAX_SEC} detik.`);
    if (a.sizeBytes != null && a.sizeBytes > BigInt(THUMBNAIL_VIDEO_MAX_BYTES)) throw new BadRequestException('Video teaser maksimal 30 MB.');
  }

  removeLesson(actor: AuthUser, id: string) {
    return this.writer.run(actor, 'lesson.delete', 'Lesson', id, () => this.prisma.lesson.delete({ where: { id } }));
  }

  async reorderLessons(actor: AuthUser, moduleId: string, ids: string[]) {
    const rows = await this.prisma.lesson.findMany({ where: { moduleId }, select: { id: true } });
    assertSameSet(rows.map((r) => r.id), ids);
    await this.writer.run(actor, 'lesson.reorder', 'Module', moduleId, () =>
      this.prisma.$transaction(twoPhaseReorder(ids, (id, position) => this.prisma.lesson.update({ where: { id }, data: { position } }))));
    return { ok: true };
  }

  /** Ganti seluruh blok isi lesson sekaligus (posisi mulai 1, sesuai urutan kiriman). */
  async replaceBlocks(actor: AuthUser, lessonId: string, blocks: D.BlockDto[]) {
    await this.writer.run(actor, 'lesson.blocks', 'Lesson', lessonId, () =>
      this.prisma.$transaction([
        this.prisma.lessonBlock.deleteMany({ where: { lessonId } }),
        this.prisma.lessonBlock.createMany({
          data: blocks.map((b, i) => ({ lessonId, position: i + 1, type: b.type, content: b.content as Prisma.InputJsonValue })),
        }),
      ]), { count: blocks.length });
    return { count: blocks.length };
  }

  /** Ganti seluruh lampiran lesson sekaligus (posisi mulai 0, sesuai urutan kiriman). */
  async replaceResources(actor: AuthUser, lessonId: string, resources: D.ResourceDto[]) {
    await this.writer.run(actor, 'lesson.resources', 'Lesson', lessonId, () =>
      this.prisma.$transaction([
        this.prisma.lessonResource.deleteMany({ where: { lessonId } }),
        this.prisma.lessonResource.createMany({ data: resources.map((r, i) => ({ title: r.title, url: r.url, type: r.type, lessonId, position: i })) }),
      ]), { count: resources.length });
    return { count: resources.length };
  }

  /**
   * Prasyarat harus lesson lain di kelas yang sama dan tidak boleh membentuk lingkaran
   * (A menunggu B, B menunggu A) — lesson seperti itu terkunci selamanya.
   */
  private async assertUnlockTarget(lessonId: string | null, moduleId: string, targetId: string) {
    if (targetId === lessonId) throw new BadRequestException('Lesson tidak bisa menjadi prasyarat dirinya sendiri.');
    const [target, mod] = await Promise.all([
      this.prisma.lesson.findUnique({ where: { id: targetId }, select: { module: { select: { productId: true } } } }),
      this.prisma.module.findUnique({ where: { id: moduleId }, select: { productId: true } }),
    ]);
    if (!mod) throw new NotFoundException('Modul tidak ditemukan.');
    if (!target) throw new NotFoundException('Lesson prasyarat tidak ditemukan.');
    if (target.module.productId !== mod.productId) throw new BadRequestException('Prasyarat harus lesson di kelas yang sama.');
    if (!lessonId) return; // lesson baru belum bisa ditunggu lesson lain
    // Telusuri rantai prasyarat dari target; bila kembali ke lesson ini, terbentuk lingkaran
    const seen = new Set<string>();
    for (let cur: string | null = targetId; cur && !seen.has(cur); ) {
      if (cur === lessonId) throw new BadRequestException('Prasyarat membentuk lingkaran.');
      seen.add(cur);
      const row: { unlockAfterLessonId: string | null } | null = await this.prisma.lesson.findUnique({
        where: { id: cur }, select: { unlockAfterLessonId: true },
      });
      cur = row?.unlockAfterLessonId ?? null;
    }
  }
}
