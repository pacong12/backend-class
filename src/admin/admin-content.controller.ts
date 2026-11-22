import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles, type AuthUser } from '../common/decorators.js';
import { mapPrismaErrors as guard } from '../common/prisma-errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SIGNABLE_PROVIDERS, StorageService } from '../storage/storage.service.js';
import { AuditService } from './audit.service.js';
import * as D from './admin.dto.js';

const uuid = () => new ParseUUIDPipe();

@ApiTags('Admin · konten')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@Controller('admin')
export class AdminContentController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  private async done<T extends { id: string }>(u: AuthUser, action: string, type: string, row: T) {
    await this.audit.log(u.id, action, type, row.id);
    return row;
  }

  // ───────── Produk & paket ─────────
  @Get('products')
  products() {
    return this.prisma.product.findMany({ include: { plans: true }, orderBy: { createdAt: 'asc' } });
  }

  @Post('products')
  createProduct(@CurrentUser() u: AuthUser, @Body() dto: D.CreateProductDto) {
    return guard(async () => this.done(u, 'product.create', 'Product', await this.prisma.product.create({ data: dto })));
  }

  @Patch('products/:id')
  updateProduct(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Body() dto: D.UpdateProductDto) {
    return guard(async () => this.done(u, 'product.update', 'Product', await this.prisma.product.update({ where: { id }, data: dto })));
  }

  @Delete('products/:id')
  @HttpCode(204)
  async deleteProduct(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    await guard(() => this.prisma.product.delete({ where: { id } }));
    await this.audit.log(u.id, 'product.delete', 'Product', id);
  }

  @Post('products/:id/plans')
  createPlan(@CurrentUser() u: AuthUser, @Param('id', uuid()) productId: string, @Body() dto: D.CreatePlanDto) {
    return guard(async () => this.done(u, 'plan.create', 'ProductPlan', await this.prisma.productPlan.create({ data: { ...dto, productId } })));
  }

  @Patch('plans/:id')
  updatePlan(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Body() dto: D.UpdatePlanDto) {
    return guard(async () => this.done(u, 'plan.update', 'ProductPlan', await this.prisma.productPlan.update({ where: { id }, data: dto })));
  }

  // ───────── Modul ─────────
  @Get('products/:id/modules')
  modules(@Param('id', uuid()) productId: string) {
    return this.prisma.module.findMany({
      where: { productId },
      orderBy: { position: 'asc' },
      include: { lessons: { orderBy: { position: 'asc' }, select: { id: true, slug: true, title: true, position: true, isPublished: true } } },
    });
  }

  @Post('products/:id/modules')
  async createModule(@CurrentUser() u: AuthUser, @Param('id', uuid()) productId: string, @Body() dto: D.CreateModuleDto) {
    const max = await this.prisma.module.aggregate({ where: { productId }, _max: { position: true } });
    return guard(async () =>
      this.done(u, 'module.create', 'Module', await this.prisma.module.create({ data: { ...dto, productId, position: (max._max.position ?? 0) + 1 } })));
  }

  @Patch('modules/:id')
  updateModule(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Body() dto: D.UpdateModuleDto) {
    return guard(async () => this.done(u, 'module.update', 'Module', await this.prisma.module.update({ where: { id }, data: dto })));
  }

  @Delete('modules/:id')
  @HttpCode(204)
  async deleteModule(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    await guard(() => this.prisma.module.delete({ where: { id } }));
    await this.audit.log(u.id, 'module.delete', 'Module', id);
  }

  @Put('products/:id/modules/order')
  async reorderModules(@CurrentUser() u: AuthUser, @Param('id', uuid()) productId: string, @Body() dto: D.ReorderDto) {
    const rows = await this.prisma.module.findMany({ where: { productId }, select: { id: true } });
    this.assertSameSet(rows.map((r) => r.id), dto.ids);
    // Dua tahap supaya unique (productId, position) tidak bentrok di tengah jalan
    await this.prisma.$transaction([
      ...dto.ids.map((id, i) => this.prisma.module.update({ where: { id }, data: { position: -(i + 1) } })),
      ...dto.ids.map((id, i) => this.prisma.module.update({ where: { id }, data: { position: i + 1 } })),
    ]);
    await this.audit.log(u.id, 'module.reorder', 'Product', productId);
    return { ok: true };
  }

  // ───────── Lesson ─────────
  @Get('lessons/:id')
  lesson(@Param('id', uuid()) id: string) {
    return this.prisma.lesson.findUniqueOrThrow({
      where: { id },
      include: { blocks: { orderBy: { position: 'asc' } }, resources: { orderBy: { position: 'asc' } }, videoAsset: true },
    });
  }

  @Post('modules/:id/lessons')
  async createLesson(@CurrentUser() u: AuthUser, @Param('id', uuid()) moduleId: string, @Body() dto: D.CreateLessonDto) {
    if (dto.unlockAfterLessonId) await this.assertUnlockTarget(null, moduleId, dto.unlockAfterLessonId);
    const max = await this.prisma.lesson.aggregate({ where: { moduleId }, _max: { position: true } });
    return guard(async () =>
      this.done(u, 'lesson.create', 'Lesson', await this.prisma.lesson.create({ data: { ...dto, moduleId, position: (max._max.position ?? 0) + 1 } })));
  }

  @Patch('lessons/:id')
  async updateLesson(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Body() dto: D.UpdateLessonDto) {
    if (dto.unlockAfterLessonId) {
      const lesson = await this.prisma.lesson.findUnique({ where: { id }, select: { moduleId: true } });
      if (!lesson) throw new NotFoundException('Data tidak ditemukan.');
      await this.assertUnlockTarget(id, lesson.moduleId, dto.unlockAfterLessonId);
    }
    return guard(async () => this.done(u, 'lesson.update', 'Lesson', await this.prisma.lesson.update({ where: { id }, data: dto })));
  }

  @Delete('lessons/:id')
  @HttpCode(204)
  async deleteLesson(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    await guard(() => this.prisma.lesson.delete({ where: { id } }));
    await this.audit.log(u.id, 'lesson.delete', 'Lesson', id);
  }

  @Put('modules/:id/lessons/order')
  async reorderLessons(@CurrentUser() u: AuthUser, @Param('id', uuid()) moduleId: string, @Body() dto: D.ReorderDto) {
    const rows = await this.prisma.lesson.findMany({ where: { moduleId }, select: { id: true } });
    this.assertSameSet(rows.map((r) => r.id), dto.ids);
    await this.prisma.$transaction([
      ...dto.ids.map((id, i) => this.prisma.lesson.update({ where: { id }, data: { position: -(i + 1) } })),
      ...dto.ids.map((id, i) => this.prisma.lesson.update({ where: { id }, data: { position: i + 1 } })),
    ]);
    await this.audit.log(u.id, 'lesson.reorder', 'Module', moduleId);
    return { ok: true };
  }

  @Put('lessons/:id/blocks')
  async replaceBlocks(@CurrentUser() u: AuthUser, @Param('id', uuid()) lessonId: string, @Body() dto: D.ReplaceBlocksDto) {
    await guard(() =>
      this.prisma.$transaction([
        this.prisma.lessonBlock.deleteMany({ where: { lessonId } }),
        this.prisma.lessonBlock.createMany({
          data: dto.blocks.map((b, i) => ({ lessonId, position: i + 1, type: b.type, content: b.content as Prisma.InputJsonValue })),
        }),
      ]));
    await this.audit.log(u.id, 'lesson.blocks', 'Lesson', lessonId, { count: dto.blocks.length });
    return { count: dto.blocks.length };
  }

  @Put('lessons/:id/resources')
  async replaceResources(@CurrentUser() u: AuthUser, @Param('id', uuid()) lessonId: string, @Body() dto: D.ReplaceResourcesDto) {
    await guard(() =>
      this.prisma.$transaction([
        this.prisma.lessonResource.deleteMany({ where: { lessonId } }),
        this.prisma.lessonResource.createMany({ data: dto.resources.map((r, i) => ({ ...r, lessonId, position: i })) }),
      ]));
    await this.audit.log(u.id, 'lesson.resources', 'Lesson', lessonId, { count: dto.resources.length });
    return { count: dto.resources.length };
  }

  // ───────── Media ─────────
  @Get('media')
  async media() {
    const rows = await this.prisma.mediaAsset.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
    return rows.map((r) => ({ ...r, sizeBytes: r.sizeBytes === null ? null : Number(r.sizeBytes) }));
  }

  @Post('media')
  async createMedia(@CurrentUser() u: AuthUser, @Body() dto: D.CreateMediaDto) {
    const row = await this.prisma.mediaAsset.create({ data: dto });
    await this.audit.log(u.id, 'media.create', 'MediaAsset', row.id);
    return { ...row, sizeBytes: row.sizeBytes === null ? null : Number(row.sizeBytes) };
  }

  /**
   * Langkah 1 upload: membuat data media + URL upload R2 (berlaku 15 menit).
   * Langkah 2: browser mengirim file dengan HTTP PUT ke `uploadUrl` dan header Content-Type yang sama.
   * File tidak melewati server ini, jadi video besar tidak membebani API.
   */
  @Post('media/upload-url')
  async requestUpload(@CurrentUser() u: AuthUser, @Body() dto: D.RequestUploadDto) {
    const mime = dto.mimeType.toLowerCase();
    if (dto.kind === 'VIDEO' && !mime.startsWith('video/')) throw new BadRequestException('Media VIDEO harus bertipe video/*.');
    if (dto.kind === 'IMAGE' && !mime.startsWith('image/')) throw new BadRequestException('Media IMAGE harus bertipe image/*.');
    const key = StorageService.buildKey(dto.kind, dto.filename);
    const upload = await this.storage.uploadUrl(key, mime);
    const row = await this.prisma.mediaAsset.create({
      data: { kind: dto.kind, provider: 'R2', ref: key, filename: dto.filename, mimeType: mime, sizeBytes: dto.sizeBytes, durationSec: dto.durationSec },
    });
    await this.audit.log(u.id, 'media.upload', 'MediaAsset', row.id, { key, sizeBytes: dto.sizeBytes });
    return {
      asset: { ...row, sizeBytes: row.sizeBytes === null ? null : Number(row.sizeBytes) },
      upload: { method: 'PUT', url: upload.url, headers: { 'Content-Type': mime }, expiresAt: upload.expiresAt },
    };
  }

  /** Pratinjau file untuk admin (URL berlaku 1 jam). */
  @Get('media/:id/url')
  async mediaUrl(@Param('id', uuid()) id: string) {
    const row = await this.prisma.mediaAsset.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Media tidak ditemukan.');
    if (!(SIGNABLE_PROVIDERS as readonly string[]).includes(row.provider)) return { provider: row.provider, ref: row.ref };
    return { provider: row.provider, ...(await this.storage.readUrl(row.ref, 3600)) };
  }

  @Delete('media/:id')
  @HttpCode(204)
  async deleteMedia(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    await guard(() => this.prisma.mediaAsset.delete({ where: { id } }));
    await this.audit.log(u.id, 'media.delete', 'MediaAsset', id);
  }

  // ───────── Prompt ─────────
  @Post('products/:id/prompt-categories')
  async createPromptCategory(@CurrentUser() u: AuthUser, @Param('id', uuid()) productId: string, @Body() dto: D.CreateNamedGroupDto) {
    const max = await this.prisma.promptCategory.aggregate({ where: { productId }, _max: { position: true } });
    return guard(async () =>
      this.done(u, 'promptCategory.create', 'PromptCategory', await this.prisma.promptCategory.create({ data: { ...dto, productId, position: (max._max.position ?? 0) + 1 } })));
  }

  @Patch('prompt-categories/:id')
  updatePromptCategory(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Body() dto: D.UpdateNamedGroupDto) {
    return guard(async () => this.done(u, 'promptCategory.update', 'PromptCategory', await this.prisma.promptCategory.update({ where: { id }, data: dto })));
  }

  @Delete('prompt-categories/:id')
  @HttpCode(204)
  async deletePromptCategory(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    await guard(() => this.prisma.promptCategory.delete({ where: { id } }));
    await this.audit.log(u.id, 'promptCategory.delete', 'PromptCategory', id);
  }

  @Post('prompt-categories/:id/prompts')
  async createPrompt(@CurrentUser() u: AuthUser, @Param('id', uuid()) categoryId: string, @Body() dto: D.CreatePromptDto) {
    const max = await this.prisma.prompt.aggregate({ where: { categoryId }, _max: { position: true } });
    return guard(async () =>
      this.done(u, 'prompt.create', 'Prompt', await this.prisma.prompt.create({ data: { ...dto, categoryId, position: (max._max.position ?? 0) + 1 } })));
  }

  @Patch('prompts/:id')
  updatePrompt(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Body() dto: D.UpdatePromptDto) {
    return guard(async () => this.done(u, 'prompt.update', 'Prompt', await this.prisma.prompt.update({ where: { id }, data: dto })));
  }

  @Delete('prompts/:id')
  @HttpCode(204)
  async deletePrompt(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    await guard(() => this.prisma.prompt.delete({ where: { id } }));
    await this.audit.log(u.id, 'prompt.delete', 'Prompt', id);
  }

  // ───────── Unduhan ─────────
  @Post('products/:id/download-groups')
  async createDownloadGroup(@CurrentUser() u: AuthUser, @Param('id', uuid()) productId: string, @Body() dto: D.CreateNamedGroupDto) {
    const max = await this.prisma.downloadGroup.aggregate({ where: { productId }, _max: { position: true } });
    return guard(async () =>
      this.done(u, 'downloadGroup.create', 'DownloadGroup', await this.prisma.downloadGroup.create({ data: { ...dto, productId, position: (max._max.position ?? 0) + 1 } })));
  }

  @Patch('download-groups/:id')
  updateDownloadGroup(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Body() dto: D.UpdateNamedGroupDto) {
    return guard(async () => this.done(u, 'downloadGroup.update', 'DownloadGroup', await this.prisma.downloadGroup.update({ where: { id }, data: dto })));
  }

  @Delete('download-groups/:id')
  @HttpCode(204)
  async deleteDownloadGroup(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    await guard(() => this.prisma.downloadGroup.delete({ where: { id } }));
    await this.audit.log(u.id, 'downloadGroup.delete', 'DownloadGroup', id);
  }

  @Post('download-groups/:id/downloads')
  async createDownload(@CurrentUser() u: AuthUser, @Param('id', uuid()) groupId: string, @Body() dto: D.CreateDownloadDto) {
    const max = await this.prisma.download.aggregate({ where: { groupId }, _max: { position: true } });
    return guard(async () =>
      this.done(u, 'download.create', 'Download', await this.prisma.download.create({ data: { ...dto, groupId, position: (max._max.position ?? 0) + 1 } })));
  }

  @Patch('downloads/:id')
  updateDownload(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Body() dto: D.UpdateDownloadDto) {
    return guard(async () => this.done(u, 'download.update', 'Download', await this.prisma.download.update({ where: { id }, data: dto })));
  }

  @Delete('downloads/:id')
  @HttpCode(204)
  async deleteDownload(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    await guard(() => this.prisma.download.delete({ where: { id } }));
    await this.audit.log(u.id, 'download.delete', 'Download', id);
  }

  // ───────── Lembar gaya ─────────
  @Post('products/:id/style-sheets')
  async createStyleSheet(@CurrentUser() u: AuthUser, @Param('id', uuid()) productId: string, @Body() dto: D.CreateStyleSheetDto) {
    const max = await this.prisma.styleSheet.aggregate({ where: { productId }, _max: { position: true } });
    return guard(async () =>
      this.done(u, 'styleSheet.create', 'StyleSheet', await this.prisma.styleSheet.create({ data: { ...dto, productId, position: (max._max.position ?? 0) + 1 } })));
  }

  @Patch('style-sheets/:id')
  updateStyleSheet(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Body() dto: D.UpdateStyleSheetDto) {
    return guard(async () => this.done(u, 'styleSheet.update', 'StyleSheet', await this.prisma.styleSheet.update({ where: { id }, data: dto })));
  }

  @Delete('style-sheets/:id')
  @HttpCode(204)
  async deleteStyleSheet(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    await guard(() => this.prisma.styleSheet.delete({ where: { id } }));
    await this.audit.log(u.id, 'styleSheet.delete', 'StyleSheet', id);
  }

  @Post('style-sheets/:id/entries')
  async createStyleEntry(@CurrentUser() u: AuthUser, @Param('id', uuid()) sheetId: string, @Body() dto: D.CreateStyleEntryDto) {
    const max = await this.prisma.styleEntry.aggregate({ where: { sheetId }, _max: { position: true } });
    return guard(async () =>
      this.done(u, 'styleEntry.create', 'StyleEntry', await this.prisma.styleEntry.create({
        data: { ...dto, settings: (dto.settings ?? {}) as Prisma.InputJsonValue, sheetId, position: (max._max.position ?? 0) + 1 },
      })));
  }

  @Patch('style-entries/:id')
  updateStyleEntry(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Body() dto: D.UpdateStyleEntryDto) {
    return guard(async () =>
      this.done(u, 'styleEntry.update', 'StyleEntry', await this.prisma.styleEntry.update({
        where: { id }, data: { ...dto, settings: dto.settings as Prisma.InputJsonValue | undefined },
      })));
  }

  @Delete('style-entries/:id')
  @HttpCode(204)
  async deleteStyleEntry(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    await guard(() => this.prisma.styleEntry.delete({ where: { id } }));
    await this.audit.log(u.id, 'styleEntry.delete', 'StyleEntry', id);
  }

  // ───────── Checklist ─────────
  @Post('products/:id/checklist')
  async createChecklistItem(@CurrentUser() u: AuthUser, @Param('id', uuid()) productId: string, @Body() dto: D.CreateChecklistItemDto) {
    const max = await this.prisma.checklistItem.aggregate({ where: { productId }, _max: { position: true } });
    return guard(async () =>
      this.done(u, 'checklist.create', 'ChecklistItem', await this.prisma.checklistItem.create({ data: { ...dto, productId, position: (max._max.position ?? 0) + 1 } })));
  }

  @Patch('checklist/:id')
  updateChecklistItem(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string, @Body() dto: D.UpdateChecklistItemDto) {
    return guard(async () => this.done(u, 'checklist.update', 'ChecklistItem', await this.prisma.checklistItem.update({ where: { id }, data: dto })));
  }

  @Delete('checklist/:id')
  @HttpCode(204)
  async deleteChecklistItem(@CurrentUser() u: AuthUser, @Param('id', uuid()) id: string) {
    await guard(() => this.prisma.checklistItem.delete({ where: { id } }));
    await this.audit.log(u.id, 'checklist.delete', 'ChecklistItem', id);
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

  private assertSameSet(existing: string[], given: string[]) {
    const a = [...existing].sort();
    const b = [...given].sort();
    if (a.length !== b.length || a.some((v, i) => v !== b[i])) {
      throw new BadRequestException('Daftar id harus memuat semua item yang ada, tanpa tambahan atau duplikat.');
    }
  }
}
