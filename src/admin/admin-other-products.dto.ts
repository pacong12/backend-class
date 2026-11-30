import { PartialType } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export const OTHER_PRODUCT_ICONS = ['sfx', 'template', 'service', 'motion', 'image', 'book', 'package', 'sparkles'] as const;

/** Tautan beli: https, atau path di situs sendiri ("/kelas", bukan "//host" maupun "/\host"). Skema lain (javascript:, data:) ditolak. */
const HREF = /^(?:https:\/\/[^\s/?#]\S*|\/(?![/\\])\S*)$/;
const MAX_PRICE = 2_000_000_000; // kolom Int 32-bit

export class CreateOtherProductDto {
  @IsString() @Matches(/\S/) @MaxLength(80) title: string;
  @IsString() @MaxLength(200) description: string;
  @IsInt() @Min(0) @Max(MAX_PRICE) price: number;
  /** Harga coret, harus di atas `price`; null = tanpa harga coret */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_PRICE) compareAtPrice?: number | null;
  /** Harga "mulai dari" (mis. jasa) */
  @ValidateIf((_, v) => v !== undefined) @IsBoolean() startsFrom?: boolean;
  @ValidateIf((_, v) => v !== undefined) @IsIn(OTHER_PRODUCT_ICONS) icon?: (typeof OTHER_PRODUCT_ICONS)[number];
  /** Tempat membeli (checkout, WhatsApp, marketplace); null = kartu "Segera hadir" */
  @IsOptional() @MaxLength(500) @Matches(HREF, { message: 'Tautan harus diawali https:// atau / (halaman di situs ini).' }) href?: string | null;
  @ValidateIf((_, v) => v !== undefined) @IsBoolean() isActive?: boolean;
}
/** skipNullProperties: false → null tidak melewati validasi (kecuali field yang memang boleh null) */
export class UpdateOtherProductDto extends PartialType(CreateOtherProductDto, { skipNullProperties: false }) {}
