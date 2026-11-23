import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role } from '../generated/prisma/enums.js';

export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const ROLES_KEY = 'roles';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
  /** Email terbukti milik pemilik akun. Kosong/false = belum (daftar sendiri tanpa klik tautan verifikasi). */
  emailVerified?: boolean;
}

/**
 * Order milik user: yang terhubung ke akunnya, plus order tamu dengan email yang sama — yang terakhir hanya
 * bila email akun sudah terverifikasi. Tanpa syarat ini, siapa pun yang mendaftar memakai email orang lain
 * (login boleh sebelum verifikasi) bisa melihat atau mengubah order pemilik email itu.
 */
export function ownedOrdersWhere(user: { id: string; email: string; emailVerified?: boolean }) {
  return { OR: [{ userId: user.id }, ...(user.emailVerified ? [{ buyerEmail: user.email }] : [])] };
}

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});
