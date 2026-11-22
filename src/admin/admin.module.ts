import { Module } from '@nestjs/common';
import { AdminCommerceController } from './admin-commerce.controller.js';
import { AdminContentController } from './admin-content.controller.js';
import { AdminStatsController } from './admin-stats.controller.js';
import { AdminStatsService } from './admin-stats.service.js';
import { AdminUsersController } from './admin-users.controller.js';
import { AdminUsersService } from './admin-users.service.js';
import { AuditService } from './audit.service.js';

@Module({
  controllers: [AdminContentController, AdminUsersController, AdminCommerceController, AdminStatsController],
  providers: [AuditService, AdminUsersService, AdminStatsService],
  exports: [AuditService],
})
export class AdminModule {}
