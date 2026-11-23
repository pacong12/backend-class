import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';

const HEX = /^#[0-9A-Fa-f]{6}$/;

export class BrandColorsDto {
  @IsOptional() @Matches(HEX, { message: 'Warna caption harus #RRGGBB.' }) caption?: string;
  @IsOptional() @Matches(HEX, { message: 'Warna aksen harus #RRGGBB.' }) accent?: string;
  @IsOptional() @Matches(HEX, { message: 'Warna kotak/latar harus #RRGGBB.' }) box?: string;
}

/**
 * Profil brand member per kelas ("Brand kamu"); frontend membuat gaya.md dari sini. Semua opsional, nilai pilihan
 * disimpan sebagai teks bebas (label). Pengaturan teknis (1080×1920, 60 fps, −14 LUFS) tetap, tidak disimpan. Maks 8 KB.
 */
export class BrandProfileDto {
  @IsOptional() @IsString() @MaxLength(80) brandName?: string;
  @IsOptional() @IsString() @MaxLength(200) sells?: string;
  @IsOptional() @IsString() @MaxLength(200) audience?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsString({ each: true }) @MaxLength(40, { each: true }) impressions?: string[];
  @IsOptional() @ValidateNested() @Type(() => BrandColorsDto) colors?: BrandColorsDto;
  @IsOptional() @IsString() @MaxLength(60) captionFont?: string;
  @IsOptional() @IsString() @MaxLength(60) captionStyle?: string;
  /** Label pilihan bebas, mis. "Whip", "Zoom potong" */
  @IsOptional() @IsArray() @ArrayMaxSize(6) @IsString({ each: true }) @MaxLength(60, { each: true }) transitions?: string[];
  /** Mis. "Whoosh", "Pop" */
  @IsOptional() @IsArray() @ArrayMaxSize(6) @IsString({ each: true }) @MaxLength(60, { each: true }) sfx?: string[];
  /** Mis. "Pelan (lo-fi)" */
  @IsOptional() @IsString() @MaxLength(100) music?: string;
  /** Ajakan penutup, mis. "Cek link di bio" */
  @IsOptional() @IsString() @MaxLength(120) closingCta?: string;
  /** Yang harus dihindari dalam edit */
  @IsOptional() @IsString() @MaxLength(200) avoid?: string;
}
