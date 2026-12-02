import { Module } from '@nestjs/common';
import { AdminCommerceController } from './admin-commerce.controller.js';
import { AdminCommerceService } from './admin-commerce.service.js';
import { AdminCurriculumController } from './admin-curriculum.controller.js';
import { AdminCurriculumService } from './admin-curriculum.service.js';
import { AdminLibraryController } from './admin-library.controller.js';
import { AdminLibraryService } from './admin-library.service.js';
import { AdminMediaController } from './admin-media.controller.js';
import { AdminMediaService } from './admin-media.service.js';
import { AdminOtherProductsController, AdminServiceOrdersController } from './admin-other-products.controller.js';
import { AdminOtherProductsService } from './admin-other-products.service.js';
import { AdminProductsController } from './admin-products.controller.js';
import { AdminProductsService } from './admin-products.service.js';
import { AdminStatsController } from './admin-stats.controller.js';
import { AdminStatsService } from './admin-stats.service.js';
import { AdminUsersController } from './admin-users.controller.js';
import { AdminUsersService } from './admin-users.service.js';
import { AdminWriter } from './admin-writer.service.js';
import { AuditService } from './audit.service.js';
import { MediaCleanupService } from './media-cleanup.service.js';
import { AdminAffiliateController, AffiliateController, ReferralController } from '../affiliate/affiliate.controller.js';
import { AffiliateService } from '../affiliate/affiliate.service.js';

@Module({
  controllers: [
    AdminProductsController,
    AdminOtherProductsController,
    AdminServiceOrdersController,
    AdminCurriculumController,
    AdminMediaController,
    AdminLibraryController,
    AdminUsersController,
    AdminCommerceController,
    AdminStatsController,
    AffiliateController,
    ReferralController,
    AdminAffiliateController,
  ],
  providers: [
    AffiliateService,
    AuditService,
    AdminWriter,
    AdminProductsService,
    AdminOtherProductsService,
    AdminCurriculumService,
    AdminMediaService,
    AdminLibraryService,
    AdminUsersService,
    AdminCommerceService,
    AdminStatsService,
    MediaCleanupService,
  ],
  exports: [AuditService],
})
export class AdminModule {}
