import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles, type AuthUser } from '../common/decorators.js';
import { AdminLibraryService } from './admin-library.service.js';
import * as D from './admin.dto.js';

/** Prompt, unduhan, lembar gaya, checklist. Item baru selalu ditambahkan di urutan terakhir. */
@ApiTags('Admin · prompt, unduhan, lembar gaya, checklist')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@Controller('admin')
export class AdminLibraryController {
  constructor(private readonly library: AdminLibraryService) {}

  // ───────── Daftar untuk admin (termasuk draf & semua tier, urut posisi) ─────────
  /** Kategori prompt + prompt (termasuk draf & semua tier) */
  @Get('products/:id/prompt-categories')
  promptCategoriesList(@Param('id', ParseUUIDPipe) productId: string) {
    return this.library.promptCategories(productId);
  }

  /** Lembar gaya + entri (tanpa isi file; hasFile & fileSize) */
  @Get('products/:id/style-sheets')
  styleSheetsList(@Param('id', ParseUUIDPipe) productId: string) {
    return this.library.styleSheets(productId);
  }

  /** Grup unduhan + unduhan (termasuk draf & semua tier) */
  @Get('products/:id/download-groups')
  downloadGroupsList(@Param('id', ParseUUIDPipe) productId: string) {
    return this.library.downloadGroups(productId);
  }

  /** Item checklist kelas */
  @Get('products/:id/checklist')
  checklistList(@Param('id', ParseUUIDPipe) productId: string) {
    return this.library.checklist(productId);
  }

  /** Isi file resep gaya (.md) untuk dimuat di editor */
  @Get('style-entries/:id/file')
  @Header('Content-Type', 'text/markdown; charset=utf-8')
  styleEntryFile(@Param('id', ParseUUIDPipe) id: string) {
    return this.library.styleEntryFile(id);
  }

  // ───────── Urutan: kirim semua id sesuai urutan baru ─────────
  @Put('products/:id/prompt-categories/order')
  reorderPromptCategories(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) productId: string, @Body() dto: D.ReorderDto) {
    return this.library.reorderPromptCategories(u, productId, dto.ids);
  }

  @Put('prompt-categories/:id/prompts/order')
  reorderPrompts(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) categoryId: string, @Body() dto: D.ReorderDto) {
    return this.library.reorderPrompts(u, categoryId, dto.ids);
  }

  @Put('products/:id/style-sheets/order')
  reorderStyleSheets(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) productId: string, @Body() dto: D.ReorderDto) {
    return this.library.reorderStyleSheets(u, productId, dto.ids);
  }

  @Put('style-sheets/:id/entries/order')
  reorderStyleEntries(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) sheetId: string, @Body() dto: D.ReorderDto) {
    return this.library.reorderStyleEntries(u, sheetId, dto.ids);
  }

  @Put('products/:id/download-groups/order')
  reorderDownloadGroups(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) productId: string, @Body() dto: D.ReorderDto) {
    return this.library.reorderDownloadGroups(u, productId, dto.ids);
  }

  @Put('download-groups/:id/downloads/order')
  reorderDownloads(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) groupId: string, @Body() dto: D.ReorderDto) {
    return this.library.reorderDownloads(u, groupId, dto.ids);
  }

  @Put('products/:id/checklist/order')
  reorderChecklist(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) productId: string, @Body() dto: D.ReorderDto) {
    return this.library.reorderChecklist(u, productId, dto.ids);
  }

  // ───────── Kategori prompt ─────────
  @Post('products/:id/prompt-categories')
  createPromptCategory(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) productId: string, @Body() dto: D.CreateNamedGroupDto) {
    return this.library.createPromptCategory(u, productId, dto);
  }

  @Patch('prompt-categories/:id')
  updatePromptCategory(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateNamedGroupDto) {
    return this.library.updatePromptCategory(u, id, dto);
  }

  @Delete('prompt-categories/:id')
  @HttpCode(204)
  async removePromptCategory(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.library.removePromptCategory(u, id);
  }

  // ───────── Prompt ─────────
  @Post('prompt-categories/:id/prompts')
  createPrompt(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) categoryId: string, @Body() dto: D.CreatePromptDto) {
    return this.library.createPrompt(u, categoryId, dto);
  }

  @Patch('prompts/:id')
  updatePrompt(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdatePromptDto) {
    return this.library.updatePrompt(u, id, dto);
  }

  @Delete('prompts/:id')
  @HttpCode(204)
  async removePrompt(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.library.removePrompt(u, id);
  }

  // ───────── Grup unduhan ─────────
  @Post('products/:id/download-groups')
  createDownloadGroup(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) productId: string, @Body() dto: D.CreateNamedGroupDto) {
    return this.library.createDownloadGroup(u, productId, dto);
  }

  @Patch('download-groups/:id')
  updateDownloadGroup(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateNamedGroupDto) {
    return this.library.updateDownloadGroup(u, id, dto);
  }

  @Delete('download-groups/:id')
  @HttpCode(204)
  async removeDownloadGroup(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.library.removeDownloadGroup(u, id);
  }

  // ───────── Unduhan ─────────
  @Post('download-groups/:id/downloads')
  createDownload(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) groupId: string, @Body() dto: D.CreateDownloadDto) {
    return this.library.createDownload(u, groupId, dto);
  }

  @Patch('downloads/:id')
  updateDownload(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateDownloadDto) {
    return this.library.updateDownload(u, id, dto);
  }

  @Delete('downloads/:id')
  @HttpCode(204)
  async removeDownload(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.library.removeDownload(u, id);
  }

  // ───────── Lembar gaya ─────────
  @Post('products/:id/style-sheets')
  createStyleSheet(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) productId: string, @Body() dto: D.CreateStyleSheetDto) {
    return this.library.createStyleSheet(u, productId, dto);
  }

  @Patch('style-sheets/:id')
  updateStyleSheet(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateStyleSheetDto) {
    return this.library.updateStyleSheet(u, id, dto);
  }

  @Delete('style-sheets/:id')
  @HttpCode(204)
  async removeStyleSheet(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.library.removeStyleSheet(u, id);
  }

  // ───────── Entri lembar gaya ─────────
  @Post('style-sheets/:id/entries')
  createStyleEntry(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) sheetId: string, @Body() dto: D.CreateStyleEntryDto) {
    return this.library.createStyleEntry(u, sheetId, dto);
  }

  @Patch('style-entries/:id')
  updateStyleEntry(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateStyleEntryDto) {
    return this.library.updateStyleEntry(u, id, dto);
  }

  @Delete('style-entries/:id')
  @HttpCode(204)
  async removeStyleEntry(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.library.removeStyleEntry(u, id);
  }

  // ───────── Checklist ─────────
  // ───────── Kamus istilah ─────────
  @Get('products/:id/glossary')
  glossary(@Param('id', ParseUUIDPipe) productId: string) {
    return this.library.glossary(productId);
  }

  @Post('products/:id/glossary')
  createGlossaryTerm(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) productId: string, @Body() dto: D.CreateGlossaryTermDto) {
    return this.library.createGlossaryTerm(u, productId, dto);
  }

  @Patch('glossary/:id')
  updateGlossaryTerm(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateGlossaryTermDto) {
    return this.library.updateGlossaryTerm(u, id, dto);
  }

  @Delete('glossary/:id')
  @HttpCode(204)
  async removeGlossaryTerm(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.library.removeGlossaryTerm(u, id);
  }

  @Post('products/:id/checklist')
  createChecklistItem(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) productId: string, @Body() dto: D.CreateChecklistItemDto) {
    return this.library.createChecklistItem(u, productId, dto);
  }

  @Patch('checklist/:id')
  updateChecklistItem(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateChecklistItemDto) {
    return this.library.updateChecklistItem(u, id, dto);
  }

  @Delete('checklist/:id')
  @HttpCode(204)
  async removeChecklistItem(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.library.removeChecklistItem(u, id);
  }
}
