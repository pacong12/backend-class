import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isSignable, StorageService } from '../storage/storage.service.js';

/** Select bersama: durasi (lesson-duration) + sumber thumbnail. */
export const LESSON_MEDIA_SELECT = {
  durationSec: true,
  isPreview: true,
  videoAsset: { select: { durationSec: true, provider: true, ref: true } },
  thumbnailAsset: { select: { kind: true, provider: true, ref: true, mimeType: true } },
} as const;

/** Batas video teaser sebagai thumbnail: pendek & ringan supaya silabus tetap cepat */
export const THUMBNAIL_VIDEO_MAX_SEC = 60;
export const THUMBNAIL_VIDEO_MAX_BYTES = 30 * 1024 * 1024;

type ThumbSource = {
  isPreview: boolean;
  videoAsset?: { provider: string; ref: string } | null;
  thumbnailAsset?: { kind: string; provider: string; ref: string; mimeType?: string | null } | null;
};

export type LessonThumbnail = { kind: 'IMAGE' | 'VIDEO'; url: string; mimeType: string | null };

/** Signed URL thumbnail: cukup lama untuk halaman yang di-cache, tetap kedaluwarsa. */
const THUMB_TTL_SEC = 24 * 3600;

/**
 * Thumbnail lesson untuk silabus (publik) dan kurikulum member.
 * 1. Media dari admin (Lesson.thumbnailAsset): gambar (termasuk GIF/WebP animasi) atau video teaser pendek
 *    (MP4/WebM di R2 atau URL https) — file terpisah dari video lesson, jadi aman untuk lesson berbayar.
 * 2. Thumbnail YouTube dari video lesson — URL-nya memuat id video, sehingga untuk video berbayar (unlisted)
 *    id itu cukup untuk menontonnya. Dibatasi CATALOG_VIDEO_THUMBNAILS:
 *    - "preview" (bawaan, untuk produksi): hanya lesson preview, dan untuk member lesson yang boleh ditonton;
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

  /**
   * `thumbnail` = media lengkap (gambar/video); `thumbnailUrl` = URL gambar saja (kompatibel lama; null bila
   * thumbnail berupa video). `unlocked`: viewer boleh menonton lesson ini. Silabus publik: false.
   */
  async view(l: ThumbSource, unlocked = false): Promise<{ thumbnail: LessonThumbnail | null; thumbnailUrl: string | null }> {
    const thumbnail = await this.resolve(l, unlocked);
    return { thumbnail, thumbnailUrl: thumbnail?.kind === 'IMAGE' ? thumbnail.url : null };
  }

  async url(l: ThumbSource, unlocked = false) {
    return (await this.view(l, unlocked)).thumbnailUrl;
  }

  private async resolve(l: ThumbSource, unlocked: boolean): Promise<LessonThumbnail | null> {
    const a = l.thumbnailAsset;
    if (a && (a.kind === 'IMAGE' || a.kind === 'VIDEO')) {
      const url = isSignable(a.provider) ? (await this.storage.readUrl(a.ref, THUMB_TTL_SEC)).url : a.ref.startsWith('https://') ? a.ref : null;
      if (url) return { kind: a.kind, url, mimeType: a.mimeType ?? null };
    }
    const v = l.videoAsset;
    if (v?.provider === 'YOUTUBE' && /^[A-Za-z0-9_-]{11}$/.test(v.ref) && (this.allVideos || l.isPreview || unlocked)) {
      return { kind: 'IMAGE', url: `https://i.ytimg.com/vi/${v.ref}/hqdefault.jpg`, mimeType: 'image/jpeg' };
    }
    return null;
  }
}
