import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';

/** Bawaan semua respons API: jangan disimpan browser, proxy, maupun CDN. */
export const NO_STORE = 'private, no-store';

/**
 * Untuk data publik yang sama bagi semua orang (katalog): CDN & browser boleh menyimpan 60 detik,
 * lalu boleh memakai salinan lama hingga 5 menit sambil memuat ulang di latar belakang.
 * Perubahan oleh admin terlihat paling lambat ±1 menit.
 */
export const PUBLIC_SHORT = 'public, max-age=60, stale-while-revalidate=300';

const CACHE_CONTROL_KEY = 'cacheControl';
/** Izinkan caching untuk satu endpoint / controller. Tanpa dekorator ini: NO_STORE. */
export const CacheControl = (value: string) => SetMetadata(CACHE_CONTROL_KEY, value);

/**
 * Middleware paling depan: semua respons default `private, no-store`, supaya respons yang memuat data
 * pribadi atau berbayar (signed URL video, isi lesson, data pembeli) tidak pernah tersimpan di proxy/CDN.
 * Dipasang sebelum guard/pipe, jadi respons yang ditolak lebih awal (401, 415, 429, 404) juga tercakup,
 * dan endpoint baru yang lupa diatur otomatis aman.
 */
export function noStoreByDefault(_req: unknown, res: Response, next: () => void) {
  res.setHeader('Cache-Control', NO_STORE);
  next();
}

/**
 * Menimpa bawaan untuk endpoint yang diberi @CacheControl(...). Validasi ulang tetap memakai
 * ETag bawaan Express (If-None-Match → 304).
 */
@Injectable()
export class CacheControlInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler) {
    const value = this.reflector.getAllAndOverride<string | undefined>(CACHE_CONTROL_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (value && ctx.getType() === 'http') ctx.switchToHttp().getResponse<Response>().setHeader('Cache-Control', value);
    return next.handle();
  }
}
