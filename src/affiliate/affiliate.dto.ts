import { Type } from 'class-transformer';
import { IsDate, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateIf } from 'class-validator';
import { PageQueryDto } from '../common/pagination.js';

export class AffiliateOrdersQuery extends PageQueryDto {
  @IsOptional() @IsUUID() couponId?: string;
}

export class CreatePayoutDto {
  /** Rupiah yang ditransfer ke afiliasi */
  @IsInt() @Min(1) amount: number;
  /** Tanggal transfer; kosong = sekarang */
  @IsOptional() @Type(() => Date) @IsDate() paidAt?: Date;
  /** Catatan bebas, mis. nomor referensi transfer */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(300) note?: string | null;
}
