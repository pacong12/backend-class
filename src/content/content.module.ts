import { Module } from '@nestjs/common';
import { AccessService } from './access.service.js';
import { ContentController } from './content.controller.js';
import { ContentService } from './content.service.js';
import { LibraryService } from './library.service.js';
import { LessonThumbnails } from './lesson-thumbnail.js';

@Module({
  controllers: [ContentController],
  providers: [ContentService, LibraryService, LessonThumbnails, AccessService],
  exports: [AccessService],
})
export class ContentModule {}
