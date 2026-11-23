import { Module } from '@nestjs/common';
import { AccessService } from './access.service.js';
import { ContentController } from './content.controller.js';
import { ContentService } from './content.service.js';
import { LibraryService } from './library.service.js';

@Module({
  controllers: [ContentController],
  providers: [ContentService, LibraryService, AccessService],
  exports: [AccessService],
})
export class ContentModule {}
