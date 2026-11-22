import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from './common/decorators.js';
import { AppService } from './app.service.js';

@ApiTags('Sistem')
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  /** Cek kesehatan: 200 bila API & database siap, 503 bila database tidak terjangkau */
  @Public()
  @Get('health')
  health() {
    return this.appService.health();
  }
}
