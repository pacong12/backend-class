import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsOptional } from 'class-validator';
import { Roles } from '../common/decorators.js';
import { AdminStatsService } from './admin-stats.service.js';

export class StatsQuery {
  /** Default: 30 hari sebelum `to` */
  @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  /** Default: sekarang */
  @IsOptional() @Type(() => Date) @IsDate() to?: Date;
}

@ApiTags('Admin · statistik')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@Controller('admin/stats')
export class AdminStatsController {
  constructor(private readonly stats: AdminStatsService) {}

  @Get()
  summary(@Query() q: StatsQuery) {
    return this.stats.summary(q);
  }
}
