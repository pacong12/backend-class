import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles, type AuthUser } from '../common/decorators.js';
import * as D from './admin-other-products.dto.js';
import { AdminOtherProductsService } from './admin-other-products.service.js';
import { ReorderDto } from './admin.dto.js';

@ApiTags('Admin · produk lain')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@Controller('admin/other-products')
export class AdminOtherProductsController {
  constructor(private readonly products: AdminOtherProductsService) {}

  @Get()
  list() {
    return this.products.list();
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: D.CreateOtherProductDto) {
    return this.products.create(u, dto);
  }

  /** Urutan kartu di katalog: kirim semua id sesuai urutan tampil */
  @Put('order')
  reorder(@CurrentUser() u: AuthUser, @Body() dto: ReorderDto) {
    return this.products.reorder(u, dto.ids);
  }

  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateOtherProductDto) {
    return this.products.update(u, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.products.remove(u, id);
  }
}
