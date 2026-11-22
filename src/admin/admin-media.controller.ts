import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles, type AuthUser } from '../common/decorators.js';
import { AdminMediaService } from './admin-media.service.js';
import * as D from './admin.dto.js';

@ApiTags('Admin · media')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@Controller('admin/media')
export class AdminMediaController {
  constructor(private readonly media: AdminMediaService) {}

  /** 200 media terbaru */
  @Get()
  list() {
    return this.media.list();
  }

  /** Daftarkan media dari penyedia lain (mis. id video Bunny/Vimeo) */
  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: D.CreateMediaDto) {
    return this.media.create(u, dto);
  }

  /**
   * Upload ke R2, langkah 1: dapatkan URL upload (15 menit). Langkah 2: PUT file ke `upload.url`
   * dengan header `upload.headers`. Pakai `asset.id` untuk lesson/unduhan.
   */
  @Post('upload-url')
  requestUpload(@CurrentUser() u: AuthUser, @Body() dto: D.RequestUploadDto) {
    return this.media.requestUpload(u, dto);
  }

  /** URL pratinjau (R2: signed URL 1 jam) */
  @Get(':id/url')
  previewUrl(@Param('id', ParseUUIDPipe) id: string) {
    return this.media.previewUrl(id);
  }

  /** 409 bila media masih dipakai */
  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.media.remove(u, id);
  }
}
