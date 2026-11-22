import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators.js';
import { StatsQuery } from './admin-stats.dto.js';
import { AdminStatsService } from './admin-stats.service.js';

@ApiTags('Admin · statistik')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@Controller('admin/stats')
export class AdminStatsController {
  constructor(private readonly stats: AdminStatsService) {}

  /** Ringkasan penjualan & member untuk dashboard (default 30 hari terakhir, harian menurut APP_TIMEZONE) */
  @Get()
  summary(@Query() q: StatsQuery) {
    return this.stats.summary(q);
  }
}
