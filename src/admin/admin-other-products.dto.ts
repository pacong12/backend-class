import { PartialType } from '@nestjs/swagger';
import { PageQueryDto } from '../common/pagination.js';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export const OTHER_PRODUCT_ICONS = ['sfx', 'template', 'service', 'motion', 'image', 'book', 'package', 'sparkles'] as const;

/** Tautan beli: https, atau path di situs sendiri ("/kelas", bukan "//host" maupun "/\host"). Skema lain (javascript:, data:) ditolak. */
const HREF = /^(?:https:\/\/[^\s/?#]\S*|\/(?![/\\])\S*)$/;
export const OTHER_PRODUCT_KINDS = ['LINK', 'DOWNLOAD', 'SERVICE'] as const;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_PRICE = 2_000_000_000; // kolom Int 32-bit

export class CreateOtherProductDto {
  /** LINK (bawaan) = kartu ke tautan luar; DOWNLOAD = file dikirim setelah bayar; SERVICE = jasa, ditangani admin */
  @ValidateIf((_, v) => v !== undefined) @IsIn(OTHER_PRODUCT_KINDS) kind?: (typeof OTHER_PRODUCT_KINDS)[number];
  /** Wajib untuk DOWNLOAD/SERVICE; unik */
  @IsOptional() @MaxLength(80) @Matches(SLUG, { message: 'Slug hanya huruf kecil, angka, dan tanda hubung.' }) slug?: string | null;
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
  /** Sampul kartu & halaman jual (https atau path di situs ini); null = tanpa sampul */
  @IsOptional() @MaxLength(500) @Matches(HREF, { message: 'Sampul harus diawali https:// atau /.' }) coverUrl?: string | null;
  /** Deskripsi panjang (markdown) untuk halaman jual */
  @IsOptional() @IsString() @MaxLength(20_000) longDescription?: string | null;
}
/** skipNullProperties: false → null tidak melewati validasi (kecuali field yang memang boleh null) */
export class UpdateOtherProductDto extends PartialType(CreateOtherProductDto, { skipNullProperties: false }) {}

/** Lampirkan aset media (yang sudah diunggah lewat /admin/media) sebagai file produk DOWNLOAD */
export class AttachOtherProductFileDto {
  @IsUUID() assetId: string;
  @IsString() @Matches(/\S/) @MaxLength(120) title: string;
}
export class UpdateOtherProductFileDto {
  @IsString() @Matches(/\S/) @MaxLength(120) title: string;
}

export const FULFILLMENTS = ['NEW', 'IN_PROGRESS', 'DONE'] as const;
export type Fulfillment = (typeof FULFILLMENTS)[number];

export class ListServiceOrdersQuery extends PageQueryDto {
  @IsOptional() @IsIn(FULFILLMENTS) status?: Fulfillment;
}

/** Ubah status pengerjaan jasa; deliveryNote (teks/tautan hasil) null = kosongkan */
export class UpdateServiceOrderDto {
  @IsIn(FULFILLMENTS) fulfillment: Fulfillment;
  @IsOptional() @IsString() @MaxLength(2000) deliveryNote?: string | null;
}
