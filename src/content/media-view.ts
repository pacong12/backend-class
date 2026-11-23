import { isSignable, type StorageService } from '../storage/storage.service.js';

export type MediaRow = { kind: string; provider: string; ref: string; durationSec?: number | null };

/**
 * Bentuk media untuk member. File di R2 → signed URL (key asli tidak pernah dikirim).
 * Provider lain (YouTube/Bunny/Vimeo/Cloudflare Stream) memakai id embed yang memang untuk pemutar.
 */
export async function mediaView(storage: StorageService, asset: MediaRow | null, ttlSec: number) {
  if (!asset) return null;
  const base = { kind: asset.kind, provider: asset.provider, durationSec: asset.durationSec ?? null };
  if (!isSignable(asset.provider)) return { ...base, ref: asset.ref };
  const signed = await storage.readUrl(asset.ref, ttlSec);
  return { ...base, url: signed.url, expiresAt: signed.expiresAt };
}
