import type { CookieOptions, Request, Response } from 'express';

/**
 * Refresh token disimpan di cookie httpOnly — JavaScript frontend tidak bisa membacanya, jadi tidak
 * bisa dicuri lewat XSS. Frontend & API berada di situs yang sama (mis. kelas.domain.com & api.domain.com):
 * - SameSite=Strict: cookie tidak ikut pada request dari situs lain (perlindungan CSRF; body juga wajib JSON)
 * - Path=/api/auth: hanya terkirim ke endpoint auth, tidak ke endpoint lain
 * - Secure di produksi (HTTPS); di development localhost boleh HTTP
 */
export const REFRESH_COOKIE = 'refresh_token';
const PATH = '/api/auth';

function options(): CookieOptions {
  return { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: PATH };
}

export function setRefreshCookie(res: Response, token: string, ttlDays: number) {
  res.cookie(REFRESH_COOKIE, token, { ...options(), maxAge: ttlDays * 86_400_000 });
}

export function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE, options());
}

/** Dari cookie (browser); `fallback` dari body untuk klien non-browser (mis. aplikasi mobile). */
export function readRefreshToken(req: Request, fallback?: string): string | undefined {
  const fromCookie = (req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE];
  return fromCookie || fallback || undefined;
}
