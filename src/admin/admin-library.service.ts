import { BadRequestException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminWriter, nextPosition } from './admin-writer.service.js';
import type * as D from './admin.dto.js';

/** Perpustakaan kelas: prompt, unduhan, lembar gaya, dan checklist. Item baru selalu di urutan terakhir. */
@Injectable()
export class AdminLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly writer: AdminWriter,
  ) {}

  // ───────── Prompt ─────────
  async createPromptCategory(actor: AuthUser, productId: string, dto: D.CreateNamedGroupDto) {
    const position = await nextPosition(this.prisma.promptCategory.aggregate({ where: { productId }, _max: { position: true } }));
    return this.writer.save(actor, 'promptCategory.create', 'PromptCategory', () => this.prisma.promptCategory.create({ data: { ...dto, productId, position } }));
  }

  updatePromptCategory(actor: AuthUser, id: string, dto: D.UpdateNamedGroupDto) {
    return this.writer.save(actor, 'promptCategory.update', 'PromptCategory', () => this.prisma.promptCategory.update({ where: { id }, data: dto }));
  }

  removePromptCategory(actor: AuthUser, id: string) {
    return this.writer.run(actor, 'promptCategory.delete', 'PromptCategory', id, () => this.prisma.promptCategory.delete({ where: { id } }));
  }

  async createPrompt(actor: AuthUser, categoryId: string, dto: D.CreatePromptDto) {
    const position = await nextPosition(this.prisma.prompt.aggregate({ where: { categoryId }, _max: { position: true } }));
    return this.writer.save(actor, 'prompt.create', 'Prompt', () => this.prisma.prompt.create({ data: { ...dto, categoryId, position } }));
  }

  updatePrompt(actor: AuthUser, id: string, dto: D.UpdatePromptDto) {
    return this.writer.save(actor, 'prompt.update', 'Prompt', () => this.prisma.prompt.update({ where: { id }, data: dto }));
  }

  removePrompt(actor: AuthUser, id: string) {
    return this.writer.run(actor, 'prompt.delete', 'Prompt', id, () => this.prisma.prompt.delete({ where: { id } }));
  }

  // ───────── Unduhan ─────────
  async createDownloadGroup(actor: AuthUser, productId: string, dto: D.CreateNamedGroupDto) {
    const position = await nextPosition(this.prisma.downloadGroup.aggregate({ where: { productId }, _max: { position: true } }));
    return this.writer.save(actor, 'downloadGroup.create', 'DownloadGroup', () => this.prisma.downloadGroup.create({ data: { ...dto, productId, position } }));
  }

  updateDownloadGroup(actor: AuthUser, id: string, dto: D.UpdateNamedGroupDto) {
    return this.writer.save(actor, 'downloadGroup.update', 'DownloadGroup', () => this.prisma.downloadGroup.update({ where: { id }, data: dto }));
  }

  removeDownloadGroup(actor: AuthUser, id: string) {
    return this.writer.run(actor, 'downloadGroup.delete', 'DownloadGroup', id, () => this.prisma.downloadGroup.delete({ where: { id } }));
  }

  async createDownload(actor: AuthUser, groupId: string, dto: D.CreateDownloadDto) {
    const position = await nextPosition(this.prisma.download.aggregate({ where: { groupId }, _max: { position: true } }));
    return this.writer.save(actor, 'download.create', 'Download', () => this.prisma.download.create({ data: { ...dto, groupId, position } }));
  }

  updateDownload(actor: AuthUser, id: string, dto: D.UpdateDownloadDto) {
    return this.writer.save(actor, 'download.update', 'Download', () => this.prisma.download.update({ where: { id }, data: dto }));
  }

  removeDownload(actor: AuthUser, id: string) {
    return this.writer.run(actor, 'download.delete', 'Download', id, () => this.prisma.download.delete({ where: { id } }));
  }

  // ───────── Lembar gaya ─────────
  async createStyleSheet(actor: AuthUser, productId: string, dto: D.CreateStyleSheetDto) {
    const position = await nextPosition(this.prisma.styleSheet.aggregate({ where: { productId }, _max: { position: true } }));
    return this.writer.save(actor, 'styleSheet.create', 'StyleSheet', () => this.prisma.styleSheet.create({ data: { ...dto, productId, position } }));
  }

  updateStyleSheet(actor: AuthUser, id: string, dto: D.UpdateStyleSheetDto) {
    return this.writer.save(actor, 'styleSheet.update', 'StyleSheet', () => this.prisma.styleSheet.update({ where: { id }, data: dto }));
  }

  removeStyleSheet(actor: AuthUser, id: string) {
    return this.writer.run(actor, 'styleSheet.delete', 'StyleSheet', id, () => this.prisma.styleSheet.delete({ where: { id } }));
  }

  async createStyleEntry(actor: AuthUser, sheetId: string, dto: D.CreateStyleEntryDto) {
    const position = await nextPosition(this.prisma.styleEntry.aggregate({ where: { sheetId }, _max: { position: true } }));
    const data = { ...dto, settings: (dto.settings ?? {}) as Prisma.InputJsonValue, sheetId, position };
    return this.writer.save(actor, 'styleEntry.create', 'StyleEntry', () => this.prisma.styleEntry.create({ data }));
  }

  /** settings tidak dikirim → settings lama tidak disentuh. */
  updateStyleEntry(actor: AuthUser, id: string, dto: D.UpdateStyleEntryDto) {
    const data = { ...dto, settings: dto.settings as Prisma.InputJsonValue | undefined };
    return this.writer.save(actor, 'styleEntry.update', 'StyleEntry', () => this.prisma.styleEntry.update({ where: { id }, data }));
  }

  removeStyleEntry(actor: AuthUser, id: string) {
    return this.writer.run(actor, 'styleEntry.delete', 'StyleEntry', id, () => this.prisma.styleEntry.delete({ where: { id } }));
  }

  // ───────── Kamus istilah ─────────
  glossary(productId: string) {
    return this.prisma.glossaryTerm.findMany({ where: { productId }, orderBy: [{ category: 'asc' }, { position: 'asc' }, { term: 'asc' }] });
  }

  async createGlossaryTerm(actor: AuthUser, productId: string, dto: D.CreateGlossaryTermDto) {
    await this.assertLessons(productId, dto.lessonIds);
    const position = dto.position ?? (await nextPosition(this.prisma.glossaryTerm.aggregate({ where: { productId, category: dto.category }, _max: { position: true } })));
    return this.writer.save(actor, 'glossary.create', 'GlossaryTerm', () => this.prisma.glossaryTerm.create({ data: { ...dto, productId, position } }));
  }

  async updateGlossaryTerm(actor: AuthUser, id: string, dto: D.UpdateGlossaryTermDto) {
    if (dto.lessonIds) {
      const t = await this.prisma.glossaryTerm.findUnique({ where: { id }, select: { productId: true } });
      if (t) await this.assertLessons(t.productId, dto.lessonIds);
    }
    return this.writer.save(actor, 'glossary.update', 'GlossaryTerm', () => this.prisma.glossaryTerm.update({ where: { id }, data: dto }));
  }

  removeGlossaryTerm(actor: AuthUser, id: string) {
    return this.writer.run(actor, 'glossary.delete', 'GlossaryTerm', id, () => this.prisma.glossaryTerm.delete({ where: { id } }));
  }

  /** Lesson rujukan harus milik kelas yang sama */
  private async assertLessons(productId: string, ids?: string[]) {
    if (!ids?.length) return;
    const n = await this.prisma.lesson.count({ where: { id: { in: ids }, module: { productId } } });
    if (n !== new Set(ids).size) throw new BadRequestException('lessonIds harus lesson di kelas yang sama.');
  }

  // ───────── Checklist ─────────
  async createChecklistItem(actor: AuthUser, productId: string, dto: D.CreateChecklistItemDto) {
    const position = await nextPosition(this.prisma.checklistItem.aggregate({ where: { productId }, _max: { position: true } }));
    return this.writer.save(actor, 'checklist.create', 'ChecklistItem', () => this.prisma.checklistItem.create({ data: { ...dto, productId, position } }));
  }

  updateChecklistItem(actor: AuthUser, id: string, dto: D.UpdateChecklistItemDto) {
    return this.writer.save(actor, 'checklist.update', 'ChecklistItem', () => this.prisma.checklistItem.update({ where: { id }, data: dto }));
  }

  removeChecklistItem(actor: AuthUser, id: string) {
    return this.writer.run(actor, 'checklist.delete', 'ChecklistItem', id, () => this.prisma.checklistItem.delete({ where: { id } }));
  }
}
