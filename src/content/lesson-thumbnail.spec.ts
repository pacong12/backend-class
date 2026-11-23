import { LessonThumbnails } from './lesson-thumbnail.js';

const storage = { readUrl: vi.fn(async (key: string) => ({ url: `https://r2.test/${key}?sig`, expiresAt: new Date() })) };
const thumbs = (policy?: string) => new LessonThumbnails(storage as any, { get: () => policy } as any);
const yt = { provider: 'YOUTUBE', ref: 'dQw4w9WgXcQ' };
const ytUrl = 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg';

describe('LessonThumbnails', () => {
  it('gambar dari admin selalu diutamakan: R2 → signed URL, https → apa adanya', async () => {
    await expect(thumbs().url({ isPreview: false, videoAsset: yt, thumbnailAsset: { kind: 'IMAGE', provider: 'R2', ref: 'image/a.jpg' } })).resolves.toBe('https://r2.test/image/a.jpg?sig');
    await expect(thumbs().url({ isPreview: false, thumbnailAsset: { kind: 'IMAGE', provider: 'CLOUDFLARE', ref: 'https://cdn.test/a.jpg' } })).resolves.toBe('https://cdn.test/a.jpg');
  });

  it('bawaan (preview): thumbnail YouTube hanya untuk lesson preview atau yang boleh ditonton viewer — id video berbayar tidak bocor', async () => {
    await expect(thumbs().url({ isPreview: true, videoAsset: yt })).resolves.toBe(ytUrl);
    await expect(thumbs().url({ isPreview: false, videoAsset: yt })).resolves.toBeNull();
    await expect(thumbs().url({ isPreview: false, videoAsset: yt }, true)).resolves.toBe(ytUrl);
  });

  it('CATALOG_VIDEO_THUMBNAILS=all: semua lesson YouTube (video dummy/publik)', async () => {
    await expect(thumbs(' ALL ').url({ isPreview: false, videoAsset: yt })).resolves.toBe(ytUrl);
  });

  it('video teaser pendek dari admin: thumbnail VIDEO, thumbnailUrl (khusus gambar) null', async () => {
    const r = await thumbs('all').view({ isPreview: false, videoAsset: yt, thumbnailAsset: { kind: 'VIDEO', provider: 'R2', ref: 'video/teaser.mp4', mimeType: 'video/mp4' } });
    expect(r).toEqual({ thumbnail: { kind: 'VIDEO', url: 'https://r2.test/video/teaser.mp4?sig', mimeType: 'video/mp4' }, thumbnailUrl: null });
  });

  it('GIF animasi dari admin diperlakukan sebagai gambar', async () => {
    const r = await thumbs().view({ isPreview: false, thumbnailAsset: { kind: 'IMAGE', provider: 'R2', ref: 'image/a.gif', mimeType: 'image/gif' } });
    expect(r.thumbnail).toMatchObject({ kind: 'IMAGE', mimeType: 'image/gif' });
    expect(r.thumbnailUrl).toBe(r.thumbnail!.url);
  });

  it('provider lain atau id tidak valid → null', async () => {
    await expect(thumbs('all').url({ isPreview: true, videoAsset: { provider: 'BUNNY', ref: '1/abc' } })).resolves.toBeNull();
    await expect(thumbs('all').url({ isPreview: true, videoAsset: { provider: 'YOUTUBE', ref: 'bukan id"><script>' } })).resolves.toBeNull();
    await expect(thumbs('all').url({ isPreview: true })).resolves.toBeNull();
  });
});
