import { Global, Module } from '@nestjs/common';
import { PrivacyService } from './privacy.service.js';

@Global()
@Module({ providers: [PrivacyService], exports: [PrivacyService] })
export class PrivacyModule {}
