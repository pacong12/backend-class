import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles, type AuthUser } from '../common/decorators.js';
import { AdminCurriculumService } from './admin-curriculum.service.js';
import * as D from './admin.dto.js';

@ApiTags('Admin · modul & lesson')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@Controller('admin')
export class AdminCurriculumController {
  constructor(private readonly curriculum: AdminCurriculumService) {}

  /** Modul sebuah produk beserta ringkasan lesson-nya, urut posisi */
  @Get('products/:id/modules')
  listModules(@Param('id', ParseUUIDPipe) productId: string) {
    return this.curriculum.listModules(productId);
  }

  /** Modul baru ditambahkan di urutan terakhir */
  @Post('products/:id/modules')
  createModule(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) productId: string, @Body() dto: D.CreateModuleDto) {
    return this.curriculum.createModule(u, productId, dto);
  }

  @Patch('modules/:id')
  updateModule(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateModuleDto) {
    return this.curriculum.updateModule(u, id, dto);
  }

  @Delete('modules/:id')
  @HttpCode(204)
  async removeModule(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.curriculum.removeModule(u, id);
  }

  /** Urutan baru: kirim semua id modul produk ini sesuai urutan yang diinginkan */
  @Put('products/:id/modules/order')
  reorderModules(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) productId: string, @Body() dto: D.ReorderDto) {
    return this.curriculum.reorderModules(u, productId, dto.ids);
  }

  /** Lesson lengkap untuk diedit (termasuk draf, blok, lampiran, video) */
  @Get('lessons/:id')
  getLesson(@Param('id', ParseUUIDPipe) id: string) {
    return this.curriculum.getLesson(id);
  }

  /** Lesson baru ditambahkan di urutan terakhir modul */
  @Post('modules/:id/lessons')
  createLesson(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) moduleId: string, @Body() dto: D.CreateLessonDto) {
    return this.curriculum.createLesson(u, moduleId, dto);
  }

  @Patch('lessons/:id')
  updateLesson(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateLessonDto) {
    return this.curriculum.updateLesson(u, id, dto);
  }

  @Delete('lessons/:id')
  @HttpCode(204)
  async removeLesson(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.curriculum.removeLesson(u, id);
  }

  /** Urutan baru: kirim semua id lesson modul ini sesuai urutan yang diinginkan */
  @Put('modules/:id/lessons/order')
  reorderLessons(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) moduleId: string, @Body() dto: D.ReorderDto) {
    return this.curriculum.reorderLessons(u, moduleId, dto.ids);
  }

  /** Ganti seluruh blok isi lesson (daftar kosong = hapus semua) */
  @Put('lessons/:id/blocks')
  replaceBlocks(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) lessonId: string, @Body() dto: D.ReplaceBlocksDto) {
    return this.curriculum.replaceBlocks(u, lessonId, dto.blocks);
  }

  /** Ganti seluruh lampiran lesson (daftar kosong = hapus semua) */
  @Put('lessons/:id/resources')
  replaceResources(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) lessonId: string, @Body() dto: D.ReplaceResourcesDto) {
    return this.curriculum.replaceResources(u, lessonId, dto.resources);
  }
}
