import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { Request, Response } from 'express';
import { STATUS_CODES } from 'node:http';
import { NO_STORE } from './cache-control.js';
import { currentRequestId } from './request-context.js';
import { TooManyAttemptsException } from './too-many-attempts.exception.js';

/** Nama status sesuai RFC 9110 (beberapa teks bawaan Node masih memakai nama lama). */
const TITLES: Record<number, string> = {
  413: 'Content Too Large',
  422: 'Unprocessable Content',
};
export const statusTitle = (status: number) => TITLES[status] ?? STATUS_CODES[status] ?? 'Error';

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  /** Ekstensi: daftar pesan validasi per field */
  errors?: string[];
  /** Ekstensi: ID request untuk dilaporkan ke CS / dicari di log */
  requestId?: string;
}

/**
 * Respons error dalam format RFC 9457 (application/problem+json).
 * Error tidak pernah di-cache, termasuk dari endpoint publik: 404 kelas yang baru diterbitkan
 * atau 500 sesaat tidak boleh tersimpan di CDN dan ditampilkan ke pengunjung lain.
 */
export function sendProblem(res: Response, problem: ProblemDetails) {
  const requestId = problem.requestId ?? currentRequestId();
  res.setHeader('Cache-Control', NO_STORE);
  res.status(problem.status).type('application/problem+json').send(JSON.stringify(requestId ? { ...problem, requestId } : problem));
}

/**
 * Semua error API dikirim sebagai Problem Details (RFC 9457) dengan status & header sesuai RFC 9110:
 * - 401 selalu disertai WWW-Authenticate (RFC 9110 §15.5.2, RFC 6750 untuk Bearer)
 * - rute ada tetapi metodenya salah → 405 + Allow (RFC 9110 §15.5.6), bukan 404
 * - error tak terduga → 500 tanpa membocorkan detail internal
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly log = new Logger('HTTP');

  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const instance = req.originalUrl?.split('?')[0];

    if (!(exception instanceof HttpException)) {
      this.log.error(`${req.method} ${instance}: ${exception instanceof Error ? exception.stack : String(exception)}`);
      return sendProblem(res, { type: 'about:blank', title: statusTitle(500), status: 500, detail: 'Terjadi kesalahan di server.', instance });
    }

    let status = exception.getStatus();
    const body = exception.getResponse();
    const message = typeof body === 'string' ? body : (body as { message?: unknown }).message;
    let detail = Array.isArray(message) ? 'Data yang dikirim tidak valid.' : typeof message === 'string' ? message : exception.message;
    const errors = Array.isArray(message) ? message.map(String) : undefined;

    // Tidak ada rute yang cocok, tapi path-nya terdaftar untuk metode lain → 405
    if (status === HttpStatus.NOT_FOUND && !matchedRealRoute(req)) {
      const allowed = this.allowedMethods(instance);
      if (allowed.length) {
        status = HttpStatus.METHOD_NOT_ALLOWED;
        detail = `Metode ${req.method} tidak didukung untuk ${instance}.`;
        res.setHeader('Allow', allowed.join(', '));
      } else {
        detail = `Rute ${req.method} ${instance} tidak ditemukan.`;
      }
    }

    if (status === HttpStatus.UNAUTHORIZED) {
      // RFC 6750 §3: token dikirim tapi tidak valid → error="invalid_token"
      const sentToken = /^Bearer\s+\S+/i.test(req.headers.authorization ?? '');
      res.setHeader('WWW-Authenticate', sentToken ? 'Bearer realm="api", error="invalid_token"' : 'Bearer realm="api"');
    }

    if (exception instanceof TooManyAttemptsException) res.setHeader('Retry-After', String(exception.retryAfterSeconds));

    if (status >= 500) this.log.error(`${req.method} ${instance} → ${status}: ${detail}`);
    sendProblem(res, { type: 'about:blank', title: statusTitle(status), status, detail, instance, ...(errors ? { errors } : {}) });
  }

  /** Metode yang terdaftar untuk path ini di router Express (untuk header Allow). */
  private allowedMethods(path: string | undefined): string[] {
    if (!path) return [];
    const app = this.adapterHost.httpAdapter?.getInstance?.() as { router?: { stack?: RouterLayer[] } } | undefined;
    const methods = new Set<string>();
    for (const layer of app?.router?.stack ?? []) {
      if (!layer.route || !layer.match?.(path)) continue;
      for (const [m, on] of Object.entries(layer.route.methods)) if (on && m !== '_all') methods.add(m.toUpperCase());
    }
    if (methods.has('GET')) methods.add('HEAD');
    if (methods.size) methods.add('OPTIONS');
    return [...methods].sort();
  }
}

/**
 * Apakah request cocok dengan rute aplikasi. Handler 404 bawaan Nest juga terdaftar sebagai rute
 * (catch-all `*path` untuk semua metode), jadi itu tidak dihitung sebagai rute yang cocok.
 */
function matchedRealRoute(req: Request) {
  const route = (req as Request & { route?: { path?: string; methods?: Record<string, boolean> } }).route;
  return !!route && !route.methods?._all && !String(route.path ?? '').startsWith('*');
}

interface RouterLayer {
  route?: { methods: Record<string, boolean> };
  match?: (path: string) => boolean;
}
