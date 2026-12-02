import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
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

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.get(id);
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

  // ───────── File produk DOWNLOAD (aset diunggah lewat /admin/media/upload-url) ─────────
  @Get(':id/files')
  files(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.files(id);
  }

  @Post(':id/files')
  attachFile(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.AttachOtherProductFileDto) {
    return this.products.attachFile(u, id, dto);
  }

  /** Urutan file: kirim semua id file sesuai urutan tampil */
  @Put(':id/files/order')
  reorderFiles(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReorderDto) {
    return this.products.reorderFiles(u, id, dto.ids);
  }

  @Patch(':id/files/:fileId')
  renameFile(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Body() dto: D.UpdateOtherProductFileDto) {
    return this.products.renameFile(u, id, fileId, dto);
  }

  /** Melepas file dari produk (aset media-nya tetap ada) */
  @Delete(':id/files/:fileId')
  @HttpCode(204)
  async detachFile(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string) {
    await this.products.detachFile(u, id, fileId);
  }
}

@ApiTags('Admin · pesanan jasa')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@Controller('admin/service-orders')
export class AdminServiceOrdersController {
  constructor(private readonly products: AdminOtherProductsService) {}

  /** Pesanan jasa yang sudah dibayar; `status` = NEW | IN_PROGRESS | DONE */
  @Get()
  list(@Query() q: D.ListServiceOrdersQuery) {
    return this.products.serviceOrders(q);
  }

  /** Ubah status pengerjaan + catatan hasil (teks/tautan); tercatat di audit log */
  @Patch(':orderNo')
  update(@CurrentUser() u: AuthUser, @Param('orderNo') orderNo: string, @Body() dto: D.UpdateServiceOrderDto) {
    return this.products.updateServiceOrder(u, orderNo, dto);
  }
}
