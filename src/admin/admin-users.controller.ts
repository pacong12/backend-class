import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles, type AuthUser } from '../common/decorators.js';
import { PrivacyService } from '../privacy/privacy.service.js';
import * as D from './admin-users.dto.js';
import { AdminUsersService } from './admin-users.service.js';

@ApiTags('Admin · user & enrollment')
@ApiBearerAuth()
@Roles('SUPERADMIN')
@Controller('admin')
export class AdminUsersController {
  constructor(
    private readonly users: AdminUsersService,
    private readonly privacy: PrivacyService,
  ) {}

  /** Daftar user dengan pencarian (email/nama), filter role & status, paginasi */
  @Get('users')
  list(@Query() q: D.ListUsersQuery) {
    return this.users.list(q);
  }

  /** Detail user: enrollment, 20 order terakhir, jumlah sesi aktif */
  @Get('users/:id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.users.detail(id);
  }

  /** Buat user + kirim email atur password; setupLink hanya dikembalikan bila email gagal terkirim */
  @Post('users')
  create(@CurrentUser() u: AuthUser, @Body() dto: D.CreateUserDto) {
    return this.users.create(u, dto);
  }

  /** Ubah nama/HP/role/status. Nonaktif atau ganti role → semua sesinya dicabut */
  @Patch('users/:id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateUserDto) {
    return this.users.update(u, id, dto);
  }

  /** Kirim email reset password (2 jam); link dikembalikan bila email gagal terkirim */
  @HttpCode(200)
  @Post('users/:id/password-reset')
  passwordReset(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.sendPasswordReset(u, id);
  }

  /** Paksa user keluar dari semua perangkat */
  @HttpCode(200)
  @Post('users/:id/revoke-sessions')
  revokeSessions(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.revokeSessions(u, id);
  }

  /** Daftar akses kelas (filter produk, user, status) */
  /** Hapus data pribadi user atas permintaannya (UU PDP). Catatan transaksi tetap ada tanpa identitas. Tidak bisa dibatalkan */
  @HttpCode(200)
  @Post('users/:id/anonymize')
  anonymize(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.privacy.anonymize(id, { actorId: u.id, by: 'admin' });
  }

  @Get('enrollments')
  enrollments(@Query() q: D.ListEnrollmentsQuery) {
    return this.users.listEnrollments(q);
  }

  /** Beri akses kelas manual; bila sudah ada, akses diperbarui (tier diambil dari paket) */
  @Post('enrollments')
  grant(@CurrentUser() u: AuthUser, @Body() dto: D.GrantEnrollmentDto) {
    return this.users.grant(u, dto);
  }

  /** Ganti paket, cabut akses (status REVOKED), atau atur/hapus batas waktu (expiresAt null) */
  @Patch('enrollments/:id')
  updateEnrollment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: D.UpdateEnrollmentDto) {
    return this.users.updateEnrollment(u, id, dto);
  }
}
