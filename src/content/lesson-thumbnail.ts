import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isSignable, StorageService } from '../storage/storage.service.js';

/** Select bersama: durasi (lesson-duration) + sumber thumbnail. */
export const LESSON_MEDIA_SELECT = {
  durationSec: true,
  isPreview: true,
  videoAsset: { select: { durationSec: true, provider: true, ref: true } },
  thumbnailAsset: { select: { provider: true, ref: true } },
} as const;

type ThumbSource = {
  isPreview: boolean;
  videoAsset?: { provider: string; ref: string } | null;
  thumbnailAsset?: { provider: string; ref: string } | null;
};

/** Signed URL gambar thumbnail: cukup lama untuk halaman yang di-cache, tetap kedaluwarsa. */
const THUMB_TTL_SEC = 24 * 3600;

/**
 * Thumbnail lesson untuk silabus (publik) dan kurikulum member.
 * 1. Gambar dari admin (Lesson.thumbnailAsset) selalu dipakai lebih dulu.
 * 2. Thumbnail YouTube dari video lesson — URL-nya memuat id video, sehingga untuk video berbayar (unlisted)
 *    id itu cukup untuk menontonnya. Karena itu dibatasi CATALOG_VIDEO_THUMBNAILS:
 *    - "preview" (bawaan): hanya lesson preview (memang gratis) dan, untuk member, lesson yang sudah terbuka;
 *    - "all": semua lesson (hanya untuk video dummy/publik).
 * 3. Selain itu null (frontend menampilkan ikon putar netral).
 */
@Injectable()
export class LessonThumbnails {
  constructor(
    private readonly storage: StorageService,
    private readonly config: ConfigService,
  ) {}

  private get allVideos() {
    return this.config.get<string>('CATALOG_VIDEO_THUMBNAILS')?.trim().toLowerCase() === 'all';
  }

  /** `unlocked`: viewer boleh menonton lesson ini (member dengan akses). Silabus publik: false. */
  async url(l: ThumbSource, unlocked = false): Promise<string | null> {
    const img = l.thumbnailAsset;
    if (img) {
      if (isSignable(img.provider)) return (await this.storage.readUrl(img.ref, THUMB_TTL_SEC)).url;
      if (img.ref.startsWith('https://')) return img.ref;
    }
    const v = l.videoAsset;
    if (v?.provider === 'YOUTUBE' && /^[A-Za-z0-9_-]{11}$/.test(v.ref) && (this.allVideos || l.isPreview || unlocked)) {
      return `https://i.ytimg.com/vi/${v.ref}/hqdefault.jpg`;
    }
    return null;
  }
}
