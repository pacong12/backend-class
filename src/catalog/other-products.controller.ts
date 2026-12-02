import { Controller, Get, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CacheControl, PUBLIC_SHORT } from '../common/cache-control.js';
import { Public } from '../common/decorators.js';
import { CatalogService } from './catalog.service.js';

/** Di luar /catalog supaya tidak bentrok dengan /catalog/:slug */
@ApiTags('Katalog (publik)')
@Public()
@CacheControl(PUBLIC_SHORT)
@Controller('other-products')
export class OtherProductsController {
  constructor(private readonly catalog: CatalogService) {}

  /** Produk lain (SFX, template, jasa, …) untuk kartu di katalog; `href` null = belum bisa dibeli */
  @Get()
  list() {
    return this.catalog.otherProducts();
  }

  /** Detail untuk halaman jual (kind, harga, daftar file); 404 bila tidak aktif / tidak punya slug */
  @Get(':slug')
  detail(@Param('slug') slug: string) {
    return this.catalog.otherProduct(slug);
  }
}
