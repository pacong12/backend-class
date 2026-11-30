import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller.js';
import { OtherProductsController } from './other-products.controller.js';
import { CatalogService } from './catalog.service.js';
import { LessonThumbnails } from '../content/lesson-thumbnail.js';

@Module({ controllers: [CatalogController, OtherProductsController], providers: [CatalogService, LessonThumbnails] })
export class CatalogModule {}
