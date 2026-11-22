import { Controller, Get, Param } from '@nestjs/common';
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

  /** Detail kelas untuk halaman jualan: paket & silabus (judul/durasi saja); previewLessonId bisa ditonton gratis */
  @Get(':slug')
  detail(@Param('slug') slug: string) {
    return this.catalog.detail(slug);
  }
}
