import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Put, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../common/decorators.js';
import { ContentService } from './content.service.js';
import { ProgressDto } from './content.dto.js';
import { BrandProfileDto } from './brand.dto.js';
import { LibraryService } from './library.service.js';

@ApiTags('Kelas member')
@ApiBearerAuth()
@Controller()
export class ContentController {
  constructor(
    private readonly content: ContentService,
    private readonly library: LibraryService,
  ) {}

  /** "Produk saya": unduhan yang dimiliki + pesanan jasa (status & brief) */
  @Get('auth/me/products')
  myProducts(@CurrentUser() u: AuthUser) {
    return this.content.myProducts(u);
  }

  /** Link unduhan berumur pendek (10 menit); 404 bila bukan pemilik aktif */
  @Get('auth/me/products/:slug/files/:fileId/download')
  otherProductFileLink(@CurrentUser() u: AuthUser, @Param('slug') slug: string, @Param('fileId', ParseUUIDPipe) fileId: string) {
    return this.content.otherProductFileLink(u, slug, fileId);
  }

  /** Kamus istilah kelas (sesuai tier), urut kategori */
  @Get('courses/:slug/glossary')
  glossary(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    return this.library.glossary(u, slug);
  }

  /** Profil brand member untuk kelas ini; 404 bila kelas tidak punya form brand */
  @Get('courses/:slug/brand')
  brand(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    return this.library.getBrand(u, slug);
  }

  /** Simpan profil brand (mengganti seluruh isi). Maks 8 KB */
  @Put('courses/:slug/brand')
  saveBrand(@CurrentUser() u: AuthUser, @Param('slug') slug: string, @Body() dto: BrandProfileDto) {
    return this.library.putBrand(u, slug, dto);
  }

  /** Mulai ulang kelas: hapus progres lesson & checklist (profil brand & favorit tetap) */
  @HttpCode(204)
  @Post('courses/:slug/progress/reset')
  async resetProgress(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    await this.library.resetProgress(u, slug);
  }

  /** Tandai / batalkan prompt favorit (toggle) */
  @HttpCode(200)
  @Post('prompts/:id/favorite')
  toggleFavorite(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.library.setFavorite(u, id);
  }

  @Put('prompts/:id/favorite')
  addFavorite(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.library.setFavorite(u, id, true);
  }

  @Delete('prompts/:id/favorite')
  removeFavorite(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.library.setFavorite(u, id, false);
  }

  /** Unduh resep gaya (.md) setelah akses & tier dicek */
  @Get('style-entries/:id/file')
  @Header('Content-Type', 'text/markdown; charset=utf-8')
  async styleFile(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const f = await this.library.styleFile(u, id);
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
    return new StreamableFile(Buffer.from(f.content, 'utf8'));
  }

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
