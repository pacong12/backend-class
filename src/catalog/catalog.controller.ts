import { Controller, Get, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators.js';
import { CatalogService } from './catalog.service.js';

@ApiTags('Katalog (publik)')
@Public()
@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  list() {
    return this.catalog.list();
  }

  @Get(':slug')
  detail(@Param('slug') slug: string) {
    return this.catalog.detail(slug);
  }
}
