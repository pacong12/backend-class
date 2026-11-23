import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles, type AuthUser } from '../common/decorators.js';
import { AdminProductsService } from './admin-products.service.js';
import * as D from './admin.dto.js';

@ApiTags('Admin · produk & paket')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@Controller('admin')
export class AdminProductsController {
  constructor(private readonly products: AdminProductsService) {}

  /** Semua produk (termasuk draf) beserta paketnya */
  @Get('products')
  list() {
    return this.products.list();
  }

  @Post('products')
  create(@CurrentUser() u: AuthUser, @Body() dto: D.CreateProductDto) {
    return this.products.create(u, dto);
  }

  /** Urutan kelas di katalog: kirim semua id produk sesuai urutan tampil yang diinginkan */
  @Put('products/order')
  reorder(@CurrentUser() u: AuthUser, @Body() dto: D.ReorderDto) {
    return this.products.reorder(u, dto.ids);
  }

  @Patch('products/:id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateProductDto) {
    return this.products.update(u, id, dto);
  }

  /** 409 bila produk sudah pernah dibeli */
  @Delete('products/:id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.products.remove(u, id);
  }

  @Post('products/:id/plans')
  createPlan(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) productId: string, @Body() dto: D.CreatePlanDto) {
    return this.products.createPlan(u, productId, dto);
  }

  @Patch('plans/:id')
  updatePlan(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdatePlanDto) {
    return this.products.updatePlan(u, id, dto);
  }
}
