import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { AuthService } from '../auth/auth.service.js';
import type { AuthUser } from '../common/decorators.js';
import { paged, pageArgs } from '../common/pagination.js';
import { mapPrismaErrors } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { frontendUrl } from '../common/urls.js';
import { MailService } from '../mail/mail.service.js';
import { accountCreated, passwordReset } from '../mail/templates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type * as D from './admin-users.dto.js';
import { AuditService } from './audit.service.js';
import { decryptProps, encryptField } from '../common/field-crypto.js';

const USER_LIST_SELECT = {
  id: true, email: true, name: true, phone: true, role: true, isActive: true, lastLoginAt: true, createdAt: true,
  _count: { select: { enrollments: true, orders: true } },
} satisfies Prisma.UserSelect;

@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  // ───────── User ─────────
  async list(q: D.ListUsersQuery) {
    const p = pageArgs(q);
    const where: Prisma.UserWhereInput = {
      ...(q.role ? { role: q.role } : {}),
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.search
        ? { OR: [{ email: { contains: q.search, mode: 'insensitive' } }, { name: { contains: q.search, mode: 'insensitive' } }] }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({ where, select: USER_LIST_SELECT, orderBy: { createdAt: 'desc' }, skip: p.skip, take: p.take }),
      this.prisma.user.count({ where }),
    ]);
    return paged(items.map((u) => decryptProps(u, 'phone')), total, p);
  }

  async detail(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        ...USER_LIST_SELECT,
        updatedAt: true,
        enrollments: { orderBy: { createdAt: 'desc' }, include: { product: { select: { slug: true, title: true } } } },
        orders: { orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, orderNo: true, status: true, total: true, createdAt: true, paidAt: true } },
      },
    });
    if (!user) throw new NotFoundException('User tidak ditemukan.');
    const activeSessions = await this.prisma.session.count({ where: { userId: id, revokedAt: null, expiresAt: { gt: new Date() } } });
    return { ...decryptProps(user, 'phone'), activeSessions };
  }

  async create(actor: AuthUser, dto: D.CreateUserDto) {
    const user = await mapPrismaErrors(async () =>
      this.prisma.user.create({
        data: {
          email: dto.email, name: dto.name.trim(), phone: encryptField(dto.phone), role: dto.role ?? 'USER',
          // Password acak yang tidak diketahui siapa pun; user mengatur sendiri lewat tautan
          passwordHash: await this.auth.hashPassword(randomBytes(32).toString('hex')),
        },
        select: USER_LIST_SELECT,
      }));
    await this.audit.log(actor.id, 'user.create', 'User', user.id, { role: user.role });
    const { emailSent, link } = await this.issuePasswordLink(user.id, dto.sendSetupEmail ?? true, 'setup');
    return { ...decryptProps(user, 'phone'), emailSent, setupLink: link };
  }

  async update(actor: AuthUser, id: string, dto: D.UpdateUserDto) {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException('User tidak ditemukan.');

    const demoting = dto.role !== undefined && dto.role !== target.role && target.role === 'SUPERADMIN';
    const deactivating = dto.isActive === false && target.isActive;
    if (id === actor.id && (dto.role !== undefined && dto.role !== target.role || deactivating)) {
      throw new ForbiddenException('Tidak bisa mengubah role atau menonaktifkan akun sendiri.');
    }
    if (target.role === 'SUPERADMIN' && (demoting || deactivating)) {
      const others = await this.prisma.user.count({ where: { role: 'SUPERADMIN', isActive: true, id: { not: id } } });
      if (others === 0) throw new ConflictException('Harus ada minimal satu superadmin aktif.');
    }

    const user = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.update({ where: { id }, data: { ...dto, ...(dto.phone !== undefined ? { phone: encryptField(dto.phone) } : {}) }, select: USER_LIST_SELECT });
      // Akun dinonaktifkan atau role berubah → paksa login ulang di semua perangkat
      if (deactivating || (dto.role !== undefined && dto.role !== target.role)) {
        await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
        await tx.user.update({ where: { id }, data: { credentialsChangedAt: new Date() } });
      }
      return u;
    });
    // Nomor HP tidak ditulis ke audit log (data pribadi); cukup dicatat bahwa nomor diubah
    await this.audit.log(actor.id, 'user.update', 'User', id, { changes: { ...dto, ...(dto.phone !== undefined ? { phone: '[diubah]' } : {}) } });
    return decryptProps(user, 'phone');
  }

  async sendPasswordReset(actor: AuthUser, id: string) {
    const exists = await this.prisma.user.count({ where: { id } });
    if (!exists) throw new NotFoundException('User tidak ditemukan.');
    const { emailSent, link } = await this.issuePasswordLink(id, true, 'reset');
    await this.audit.log(actor.id, 'user.passwordReset', 'User', id, { emailSent });
    return { emailSent, link };
  }

  /** Paksa keluar di semua perangkat: sesi dicabut dan access token yang masih berlaku ikut ditolak. */
  async revokeSessions(actor: AuthUser, id: string) {
    const now = new Date();
    const [r] = await this.prisma.$transaction([
      this.prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now } }),
      this.prisma.user.update({ where: { id }, data: { credentialsChangedAt: now } }),
    ]);
    await this.audit.log(actor.id, 'user.revokeSessions', 'User', id, { count: r.count });
    return { revoked: r.count };
  }

  /**
   * Membuat token atur password dan mengirimnya lewat email bila diminta.
   * Tautan hanya dikembalikan ke admin bila email TIDAK terkirim (supaya bisa dibagikan manual);
   * bila email terkirim, tautan cukup ada di inbox pemilik akun.
   */
  private async issuePasswordLink(userId: string, sendEmail: boolean, kind: 'setup' | 'reset') {
    const hours = kind === 'setup' ? 72 : 2;
    const token = await this.auth.createPasswordToken(userId, hours);
    const link = `${frontendUrl(this.config)}/atur-password?token=${token}`;
    let emailSent = false;
    if (sendEmail) {
      const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, name: true } });
      const brand = this.mail.brand;
      emailSent = await this.mail.send(
        user.email,
        kind === 'setup' ? accountCreated({ brand, name: user.name, setPasswordUrl: link }) : passwordReset({ brand, name: user.name, url: link, hours }),
      );
    }
    return { emailSent, link: emailSent ? null : link };
  }

  // ───────── Enrollment ─────────
  async listEnrollments(q: D.ListEnrollmentsQuery) {
    const p = pageArgs(q);
    const where: Prisma.EnrollmentWhereInput = {
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.userId ? { userId: q.userId } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.enrollment.findMany({
        where, orderBy: { createdAt: 'desc' }, skip: p.skip, take: p.take,
        include: { user: { select: { email: true, name: true } }, product: { select: { slug: true, title: true } } },
      }),
      this.prisma.enrollment.count({ where }),
    ]);
    return paged(items, total, p);
  }

  /** Beri akses manual. Bila user sudah punya enrollment produk ini, enrollment itu diperbarui. */
  async grant(actor: AuthUser, dto: D.GrantEnrollmentDto) {
    const [user, plan] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: dto.userId }, select: { id: true } }),
      this.prisma.productPlan.findUnique({ where: { productId_code: { productId: dto.productId, code: dto.planCode } } }),
    ]);
    if (!user) throw new NotFoundException('User tidak ditemukan.');
    if (!plan) throw new NotFoundException('Paket tidak ditemukan untuk produk ini.');

    const data = { planCode: plan.code, tier: plan.tier, status: 'ACTIVE' as const, expiresAt: dto.expiresAt ?? null, grantedAt: new Date() };
    const enrollment = await this.prisma.enrollment.upsert({
      where: { userId_productId: { userId: dto.userId, productId: dto.productId } },
      create: { userId: dto.userId, productId: dto.productId, ...data },
      update: data,
    });
    await this.audit.log(actor.id, 'enrollment.grant', 'Enrollment', enrollment.id, {
      userId: dto.userId, productId: dto.productId, planCode: plan.code, expiresAt: dto.expiresAt ?? null,
    });
    return enrollment;
  }

  async updateEnrollment(actor: AuthUser, id: string, dto: D.UpdateEnrollmentDto) {
    const current = await this.prisma.enrollment.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Enrollment tidak ditemukan.');

    const data: Prisma.EnrollmentUpdateInput = {};
    if (dto.status) data.status = dto.status;
    if (dto.expiresAt !== undefined) data.expiresAt = dto.expiresAt;
    if (dto.planCode) {
      const plan = await this.prisma.productPlan.findUnique({ where: { productId_code: { productId: current.productId, code: dto.planCode } } });
      if (!plan) throw new NotFoundException('Paket tidak ditemukan untuk produk ini.');
      data.planCode = plan.code;
      data.tier = plan.tier;
    }
    if (!Object.keys(data).length) throw new BadRequestException('Tidak ada perubahan.');

    const enrollment = await this.prisma.enrollment.update({ where: { id }, data });
    await this.audit.log(actor.id, 'enrollment.update', 'Enrollment', id, { changes: dto });
    return enrollment;
  }
}
