import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDate, IsEmail, IsEnum, IsOptional, IsString, IsUUID, Matches, MaxLength, MinDate, ValidateIf } from 'class-validator';
import { PageQueryDto } from '../common/pagination.js';
import { EnrollmentStatus, Role } from '../generated/prisma/enums.js';


const lower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

export class ListUsersQuery extends PageQueryDto {
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsEnum(Role) role?: Role;
  @IsOptional() @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value)) @IsBoolean() isActive?: boolean;
}

export class CreateUserDto {
  @Transform(lower) @IsEmail() email: string;
  @IsString() @MaxLength(120) name: string;
  @IsOptional() @Matches(/^\+?[0-9]{8,15}$/) phone?: string;
  @IsOptional() @IsEnum(Role) role?: Role;
  /** Kirim email berisi tautan atur password (default: true) */
  @IsOptional() @IsBoolean() sendSetupEmail?: boolean;
}

export class UpdateUserDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(/^\+?[0-9]{8,15}$/) phone?: string | null;
  @IsOptional() @IsEnum(Role) role?: Role;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ListEnrollmentsQuery extends PageQueryDto {
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsEnum(EnrollmentStatus) status?: EnrollmentStatus;
}

export class GrantEnrollmentDto {
  @IsUUID() userId: string;
  @IsUUID() productId: string;
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) planCode: string;
  /** Kosong = seumur hidup */
  @IsOptional() @Type(() => Date) @IsDate() @MinDate(() => new Date()) expiresAt?: Date;
}

export class UpdateEnrollmentDto {
  @IsOptional() @IsEnum(EnrollmentStatus) status?: EnrollmentStatus;
  @IsOptional() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) planCode?: string;
  /** null = hapus batas waktu */
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Date) @IsDate() expiresAt?: Date | null;
}
