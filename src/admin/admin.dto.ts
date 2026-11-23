import { OmitType, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDefined, IsEnum, IsInt, IsOptional, IsString, IsUUID, IsUrl, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { BlockType, LessonType, MediaKind, MediaProvider } from '../generated/prisma/enums.js';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// ── Produk & paket ──
export class CreateProductDto {
  @Matches(SLUG) slug: string;
  @IsString() @MaxLength(200) title: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsUrl() coverUrl?: string;
  @IsOptional() @IsInt() @Min(0) compareAtPrice?: number;
  @IsOptional() @IsBoolean() isPublished?: boolean;
  /** Aktifkan form "Brand kamu" untuk member kelas ini */
  @IsOptional() @IsBoolean() brandProfileEnabled?: boolean;
}
export class UpdateProductDto extends PartialType(CreateProductDto) {}

export class CreatePlanDto {
  @Matches(SLUG) code: string;
  @IsString() @MaxLength(100) name: string;
  @IsInt() @Min(1) tier: number;
  @IsInt() @Min(0) price: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
export class UpdatePlanDto extends PartialType(CreatePlanDto) {}

// ── Modul & lesson ──
export class CreateModuleDto {
  @IsString() @MaxLength(200) title: string;
  @IsOptional() @IsString() summary?: string;
  @IsOptional() @IsInt() @Min(1) minTier?: number;
  @IsOptional() @IsBoolean() isPublished?: boolean;
}
export class UpdateModuleDto extends PartialType(CreateModuleDto) {}

export class CreateLessonDto {
  @Matches(SLUG) slug: string;
  @IsString() @MaxLength(200) title: string;
  @IsOptional() @IsString() summary?: string;
  @IsOptional() @IsEnum(LessonType) type?: LessonType;
  @IsOptional() @IsUUID() videoAssetId?: string;
  /** Thumbnail di silabus & kurikulum: media IMAGE (boleh GIF/WebP animasi) atau VIDEO teaser pendek (≤ 60 dtk, ≤ 30 MB) */
  @IsOptional() @IsUUID() thumbnailAssetId?: string;
  @IsOptional() @IsInt() @Min(0) durationSec?: number;
  @IsOptional() @IsInt() @Min(1) minTier?: number;
  @IsOptional() @IsBoolean() isPreview?: boolean;
  @IsOptional() @IsBoolean() isPublished?: boolean;
  @IsOptional() @IsUUID() unlockAfterLessonId?: string;
}
export class UpdateLessonDto extends PartialType(OmitType(CreateLessonDto, ['videoAssetId', 'thumbnailAssetId', 'unlockAfterLessonId'] as const)) {
  /** null = lepas video */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() videoAssetId?: string | null;
  /** null = hapus thumbnail */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() thumbnailAssetId?: string | null;
  /** null = hapus prasyarat */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() unlockAfterLessonId?: string | null;
}

export class ReorderDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID(undefined, { each: true }) ids: string[];
}

export class BlockDto {
  @IsEnum(BlockType) type: BlockType;
  @IsDefined() content: unknown;
}
export class ReplaceBlocksDto {
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => BlockDto) blocks: BlockDto[];
}

export class ResourceDto {
  @IsString() title: string;
  @IsUrl() url: string;
  @IsOptional() @IsString() type?: string;
}
export class ReplaceResourcesDto {
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => ResourceDto) resources: ResourceDto[];
}

// ── Media ──
export class CreateMediaDto {
  @IsEnum(MediaKind) kind: MediaKind;
  @IsEnum(MediaProvider) provider: MediaProvider;
  @IsString() ref: string;
  @IsOptional() @IsString() filename?: string;
  @IsOptional() @IsString() mimeType?: string;
  @IsOptional() @IsInt() @Min(0) sizeBytes?: number;
  @IsOptional() @IsInt() @Min(0) durationSec?: number;
}

/** R2: satu PUT maksimal 5 GiB. */
export const MAX_UPLOAD_BYTES = 5 * 1024 ** 3;

export class RequestUploadDto {
  @IsEnum(MediaKind) kind: MediaKind;
  @IsString() @MaxLength(200) filename: string;
  /** VIDEO harus video/*, IMAGE harus image/* */
  @Matches(/^[a-z]+\/[a-z0-9.+-]+$/i) mimeType: string;
  @IsInt() @Min(1) @Max(MAX_UPLOAD_BYTES) sizeBytes: number;
  @IsOptional() @IsInt() @Min(0) durationSec?: number;
}

// ── Prompt ──
export class CreateNamedGroupDto {
  @IsString() @MaxLength(200) name: string;
}
export class UpdateNamedGroupDto extends PartialType(CreateNamedGroupDto) {}

export class CreatePromptDto {
  @IsString() title: string;
  @IsString() content: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsUUID() lessonId?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) tags?: string[];
  @IsOptional() @IsInt() @Min(1) minTier?: number;
  @IsOptional() @IsBoolean() isPublished?: boolean;
}
export class UpdatePromptDto extends PartialType(CreatePromptDto) {}

// ── Unduhan ──
export class CreateDownloadDto {
  @IsUUID() assetId: string;
  @IsString() title: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsInt() @Min(1) minTier?: number;
  @IsOptional() @IsBoolean() isPublished?: boolean;
}
export class UpdateDownloadDto extends PartialType(CreateDownloadDto) {}

// ── Lembar gaya ──
export class CreateStyleSheetDto {
  @IsString() title: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsBoolean() isPublished?: boolean;
}
export class UpdateStyleSheetDto extends PartialType(CreateStyleSheetDto) {}

export class CreateStyleEntryDto {
  @IsString() @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(160) tagline?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsString() @MaxLength(500) suitedFor?: string;
  /** Kelompok tampilan bebas, mis. Terang / Berani / Gelap / Kertas */
  @IsOptional() @IsString() @MaxLength(40) group?: string;
  @IsOptional() @IsUUID() previewAssetId?: string;
  /** Video contoh (media VIDEO) */
  @IsOptional() @IsUUID() videoAssetId?: string;
  @IsOptional() @IsString() promptText?: string;
  /** "Salin prompt"; kosong = dibuat otomatis dari nama gaya */
  @IsOptional() @IsString() @MaxLength(2000) revisionPrompt?: string;
  /** Isi file resep gaya (.md) untuk "Unduh gaya", maks 200 KB */
  @IsOptional() @IsString() @MaxLength(200_000) fileContent?: string;
  @IsOptional() settings?: Record<string, unknown>;
  @IsOptional() @IsArray() @IsString({ each: true }) tags?: string[];
  @IsOptional() @IsInt() @Min(1) minTier?: number;
}
export class UpdateStyleEntryDto extends PartialType(CreateStyleEntryDto) {}

// ── Kamus istilah ──
export class CreateGlossaryTermDto {
  @IsString() @MaxLength(80) term: string;
  /** Mis. Dasar, Lapisan, Transisi, Gerak, Teks, Suara, Format */
  @IsString() @MaxLength(40) category: string;
  @IsString() @MaxLength(2000) definition: string;
  /** Contoh kalimat "Bilang ke Claude" */
  @IsOptional() @IsString() @MaxLength(500) example?: string;
  /** Lesson di kelas yang sama yang membahas istilah ini */
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) lessonIds?: string[];
  @IsOptional() @IsUUID() visualAssetId?: string;
  @IsOptional() @IsInt() @Min(1) minTier?: number;
  @IsOptional() @IsInt() @Min(0) position?: number;
  @IsOptional() @IsBoolean() isPublished?: boolean;
}
export class UpdateGlossaryTermDto extends PartialType(CreateGlossaryTermDto) {}

// ── Checklist ──
export class CreateChecklistItemDto {
  @IsString() label: string;
  @IsOptional() @IsUUID() lessonId?: string;
}
export class UpdateChecklistItemDto extends PartialType(CreateChecklistItemDto) {}
