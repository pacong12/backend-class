import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../common/decorators.js';
import { ContentService } from './content.service.js';
import { ProgressDto } from './content.dto.js';

@ApiTags('Kelas member')
@ApiBearerAuth()
@Controller()
export class ContentController {
  constructor(private readonly content: ContentService) {}

  /** Kelas yang dimiliki member beserta persentase progres */
  @Get('courses')
  list(@CurrentUser() u: AuthUser) {
    return this.content.listCourses(u);
  }

  /** Modul & lesson sebuah kelas dengan status locked / completed / posisi terakhir video */
  @Get('courses/:slug')
  course(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    return this.content.getCourse(u, slug);
  }

  /** Perpustakaan prompt kelas, sesuai tier paket member */
  @Get('courses/:slug/prompts')
  prompts(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    return this.content.listPrompts(u, slug);
  }

  /** Daftar file unduhan kelas (link diminta per file lewat /downloads/:id/link) */
  @Get('courses/:slug/downloads')
  downloads(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    return this.content.listDownloads(u, slug);
  }

  /** Lembar gaya kelas beserta gambar pratinjau (signed URL 1 jam) */
  @Get('courses/:slug/style-sheets')
  styleSheets(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    return this.content.listStyleSheets(u, slug);
  }

  /** Checklist kelas beserta status centang member */
  @Get('courses/:slug/checklist')
  checklist(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    return this.content.listChecklist(u, slug);
  }

  /** Centang / batalkan satu item checklist */
  @HttpCode(200)
  @Post('checklist/:itemId/toggle')
  toggle(@CurrentUser() u: AuthUser, @Param('itemId', ParseUUIDPipe) id: string) {
    return this.content.toggleChecklist(u, id);
  }

  /** Link unduhan sekali pakai (berlaku 10 menit) setelah akses & tier dicek */
  @Get('downloads/:id/link')
  downloadLink(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.content.downloadLink(u, id);
  }

  /** Isi lesson: video (signed URL 4 jam), blok, lampiran, prompt, checklist, progres. 403 bila terkunci */
  @Get('lessons/:id')
  lesson(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.content.getLesson(u, id);
  }

  /** Simpan posisi video (lastPositionSec) dan/atau tandai selesai (completed) */
  @Put('lessons/:id/progress')
  progress(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProgressDto) {
    return this.content.setProgress(u, id, dto);
  }
}
