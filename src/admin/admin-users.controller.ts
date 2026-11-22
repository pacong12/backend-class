import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles, type AuthUser } from '../common/decorators.js';
import * as D from './admin-users.dto.js';
import { AdminUsersService } from './admin-users.service.js';

@ApiTags('Admin · user & enrollment')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@Controller('admin')
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get('users')
  list(@Query() q: D.ListUsersQuery) {
    return this.users.list(q);
  }

  @Get('users/:id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.users.detail(id);
  }

  @Post('users')
  create(@CurrentUser() u: AuthUser, @Body() dto: D.CreateUserDto) {
    return this.users.create(u, dto);
  }

  @Patch('users/:id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateUserDto) {
    return this.users.update(u, id, dto);
  }

  @HttpCode(200)
  @Post('users/:id/password-reset')
  passwordReset(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.sendPasswordReset(u, id);
  }

  @HttpCode(200)
  @Post('users/:id/revoke-sessions')
  revokeSessions(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.revokeSessions(u, id);
  }

  @Get('enrollments')
  enrollments(@Query() q: D.ListEnrollmentsQuery) {
    return this.users.listEnrollments(q);
  }

  @Post('enrollments')
  grant(@CurrentUser() u: AuthUser, @Body() dto: D.GrantEnrollmentDto) {
    return this.users.grant(u, dto);
  }

  @Patch('enrollments/:id')
  updateEnrollment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateEnrollmentDto) {
    return this.users.updateEnrollment(u, id, dto);
  }
}
