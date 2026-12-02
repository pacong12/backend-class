import { Global, Module } from '@nestjs/common';
import { PrivacyService } from './privacy.service.js';
import { RetentionJobs } from './retention.jobs.js';
import { RetentionService } from './retention.service.js';

@Global()
@Module({ providers: [PrivacyService, RetentionService, RetentionJobs], exports: [PrivacyService] })
export class PrivacyModule {}
