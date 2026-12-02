import { PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsDate, IsEnum, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, Max, ValidateIf, IsUrl } from 'class-validator';
import { CouponScope, CouponType, OrderStatus } from '../generated/prisma/enums.js';
import { PageQueryDto } from '../common/pagination.js';


export class ListOrdersQuery extends PageQueryDto {
  @IsOptional() @IsEnum(OrderStatus) status?: OrderStatus;
  /** Cari di nomor order, email, atau nama pembeli */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsUUID() productId?: string;
  /** Hanya order yang terjual lewat afiliasi ini */
  @IsOptional() @IsUUID() affiliateUserId?: string;
  @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  @IsOptional() @Type(() => Date) @IsDate() to?: Date;
}

export class CreateCouponDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z0-9_-]{3,50}$/) code: string;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  @IsOptional() @IsString() @MaxLength(100) affiliateName?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() affiliateUserId?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(100) commissionPercent?: number;
  @IsEnum(CouponType) type: CouponType;
  /** PERCENT: 1–100 (dicek di controller), FIXED: rupiah */
  @IsInt() @Min(1) value: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) maxUses?: number | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() productId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Date) @IsDate() validFrom?: Date | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Type(() => Date) @IsDate() validUntil?: Date | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
  /** UPGRADE: hanya berlaku saat upgrade paket */
  @IsOptional() @IsEnum(CouponScope) appliesTo?: CouponScope;
  /** Hanya untuk kupon UPGRADE: khusus pemilik kelas yang didapat dari bundel ini */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() requiresBundleId?: string | null;
}
export class UpdateCouponDto extends PartialType(CreateCouponDto) {}

/** Paket bundel: minimal 2 isi (paket kelas dari kelas berbeda dan/atau produk lain), harga tetap. */
export class CreateBundleDto {
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) @MaxLength(80) slug: string;
  @IsString() @MaxLength(120) title: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) description?: string | null;
  @IsInt() @Min(0) price: number;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) compareAtPrice?: number | null;
  /** Sampul halaman jualan bundel; null = disusun frontend dari sampul kelas */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUrl() @MaxLength(500) coverUrl?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() @Min(0) position?: number;
  /** id ProductPlan; satu paket per kelas */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ArrayUnique() @IsUUID('all', { each: true }) planIds?: string[];
  /** id OtherProduct (DOWNLOAD/SERVICE); total isi bundel (kelas + produk lain) minimal 2 */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ArrayUnique() @IsUUID('all', { each: true }) otherProductIds?: string[];
}
export class UpdateBundleDto extends PartialType(CreateBundleDto) {}

export class ListAuditQuery extends PageQueryDto {
  @IsOptional() @IsUUID() actorId?: string;
  @IsOptional() @IsString() @MaxLength(50) targetType?: string;
  @IsOptional() @IsString() @MaxLength(100) targetId?: string;
  /** Awalan aksi, mis. "order." atau "user.update" */
  @IsOptional() @IsString() @MaxLength(50) action?: string;
}
