import type { NextFunction, Request, Response } from 'express';
import { sendProblem, statusTitle } from './problem-details.filter.js';

/**
 * API ini hanya menerima body JSON. Body dengan Content-Type lain dijawab 415 Unsupported Media Type
 * (RFC 9110 §15.5.16) — sebelumnya diam-diam diabaikan lalu gagal validasi sebagai 400.
 */
export function requireJson(req: Request, res: Response, next: NextFunction) {
  if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return next();
  const hasBody = Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding'] !== undefined;
  if (!hasBody) return next();
  const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (type === 'application/json' || /^application\/[\w.+-]+\+json$/.test(type)) return next();
  res.setHeader('Accept', 'application/json');
  sendProblem(res, {
    type: 'about:blank',
    title: statusTitle(415),
    status: 415,
    detail: `Content-Type ${type || '(kosong)'} tidak didukung. Kirim body sebagai application/json.`,
    instance: req.originalUrl.split('?')[0],
  });
}
