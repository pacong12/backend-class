import { PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDate, IsEnum, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import { CouponType, OrderStatus } from '../generated/prisma/enums.js';
import { PageQueryDto } from '../common/pagination.js';


export class ListOrdersQuery extends PageQueryDto {
  @IsOptional() @IsEnum(OrderStatus) status?: OrderStatus;
  /** Cari di nomor order, email, atau nama pembeli */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  @IsOptional() @Type(() => Date) @IsDate() to?: Date;
}

export class CreateCouponDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z0-9_-]{3,50}$/) code: string;
  @IsEnum(CouponType) type: CouponType;
  /** PERCENT: 1–100 (dicek di controller), FIXED: rupiah */
  @IsInt() @Min(1) value: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) maxUses?: number | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() productId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Date) @IsDate() validFrom?: Date | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Date) @IsDate() validUntil?: Date | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
export class UpdateCouponDto extends PartialType(CreateCouponDto) {}

export class ListAuditQuery extends PageQueryDto {
  @IsOptional() @IsUUID() actorId?: string;
  @IsOptional() @IsString() @MaxLength(50) targetType?: string;
  @IsOptional() @IsString() @MaxLength(100) targetId?: string;
  /** Awalan aksi, mis. "order." atau "user.update" */
  @IsOptional() @IsString() @MaxLength(50) action?: string;
}
