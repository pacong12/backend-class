import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../common/decorators.js';
import { ContentService } from './content.service.js';
import { ProgressDto } from './content.dto.js';

@ApiTags('Kelas member')
@ApiBearerAuth()
@Controller()
export class ContentController {
  constructor(private readonly content: ContentService) {}

  @Get('courses')
  list(@CurrentUser() u: AuthUser) {
    return this.content.listCourses(u);
  }

  @Get('courses/:slug')
  course(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    return this.content.getCourse(u, slug);
  }

  @Get('courses/:slug/prompts')
  prompts(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    return this.content.listPrompts(u, slug);
  }

  @Get('courses/:slug/downloads')
  downloads(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    return this.content.listDownloads(u, slug);
  }

  @Get('courses/:slug/style-sheets')
  styleSheets(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    return this.content.listStyleSheets(u, slug);
  }

  @Get('courses/:slug/checklist')
  checklist(@CurrentUser() u: AuthUser, @Param('slug') slug: string) {
    return this.content.listChecklist(u, slug);
  }

  @HttpCode(200)
  @Post('checklist/:itemId/toggle')
  toggle(@CurrentUser() u: AuthUser, @Param('itemId', ParseUUIDPipe) id: string) {
    return this.content.toggleChecklist(u, id);
  }

  @Get('downloads/:id/link')
  downloadLink(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.content.downloadLink(u, id);
  }

  @Get('lessons/:id')
  lesson(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.content.getLesson(u, id);
  }

  @Put('lessons/:id/progress')
  progress(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProgressDto) {
    return this.content.setProgress(u, id, dto);
  }
}
