import { Module } from '@nestjs/common';
import { AdminCommerceController } from './admin-commerce.controller.js';
import { AdminContentController } from './admin-content.controller.js';
import { AdminUsersController } from './admin-users.controller.js';
import { AdminUsersService } from './admin-users.service.js';
import { AuditService } from './audit.service.js';

@Module({
  controllers: [AdminContentController, AdminUsersController, AdminCommerceController],
  providers: [AuditService, AdminUsersService],
  exports: [AuditService],
})
export class AdminModule {}
