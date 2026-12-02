import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CacheControl, PUBLIC_SHORT } from '../common/cache-control.js';
import { Public } from '../common/decorators.js';
import { CatalogService } from './catalog.service.js';

@ApiTags('Katalog (publik)')
@Public()
@CacheControl(PUBLIC_SHORT)
@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  /** Daftar kelas terbit untuk halaman jualan: paket aktif, harga mulai, jumlah modul/lesson, total durasi */
  @Get()
  list() {
    return this.catalog.list();
  }

  /** Paket bundel promo yang sedang aktif */
  @Get('bundles')
  bundles() {
    return this.catalog.bundles();
  }

  /** Detail satu paket bundel aktif (isi kelas & paket, harga, nilai satuan) */
  @Get('bundles/:slug')
  bundle(@Param('slug') slug: string) {
    return this.catalog.bundle(slug);
  }

  /** Trailer: video lesson preview, bisa ditonton tanpa login */
  @Get(':slug/preview/:lessonId')
  preview(@Param('slug') slug: string, @Param('lessonId', ParseUUIDPipe) lessonId: string) {
    return this.catalog.preview(slug, lessonId);
  }

  /** Detail kelas untuk halaman jualan: paket & silabus (judul/durasi saja); previewLessonId bisa ditonton gratis */
  @Get(':slug')
  detail(@Param('slug') slug: string) {
    return this.catalog.detail(slug);
  }
}
