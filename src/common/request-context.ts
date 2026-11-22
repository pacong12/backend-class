import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export interface RequestStore {
  requestId: string;
  userId?: string;
}

/** Konteks per request; tersedia di seluruh pemanggilan async selama request diproses (log, error). */
export const requestContext = new AsyncLocalStorage<RequestStore>();
export const currentRequestId = () => requestContext.getStore()?.requestId;

/** Dipanggil setelah user diketahui (JwtAuthGuard), supaya log berikutnya memuat userId. */
export function setRequestUser(userId: string) {
  const store = requestContext.getStore();
  if (store) store.userId = userId;
}

const VALID_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const log = new Logger('HTTP');

/**
 * ID request untuk menelusuri laporan ("sudah bayar tapi tidak dapat akses"): dipakai dari header
 * X-Request-Id bila dikirim (mis. oleh proxy/frontend) dan valid, atau dibuat baru. Dikirim balik di
 * header respons, dan satu baris log ditulis per request (metode, path, status, durasi).
 */
export function requestIdMiddleware(req: Request, res: Response, next: NextFunction) {
  const incoming = req.headers['x-request-id'];
  const store: RequestStore = { requestId: typeof incoming === 'string' && VALID_ID.test(incoming) ? incoming : randomUUID() };
  res.setHeader('X-Request-Id', store.requestId);
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    if (req.path === '/api/health') return; // healthcheck tiap 30 dtk tidak perlu dicatat
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const line = `${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${ms.toFixed(0)}ms`;
    requestContext.run(store, () => (res.statusCode >= 500 ? log.error(line) : res.statusCode >= 400 ? log.warn(line) : log.log(line)));
  });
  requestContext.run(store, next);
}
