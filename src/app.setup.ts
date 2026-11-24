import './common/bigint-json.js';
import { ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { noStoreByDefault } from './common/cache-control.js';
import { ProblemDetailsFilter } from './common/problem-details.filter.js';
import { requestIdMiddleware } from './common/request-context.js';
import { requireJson } from './common/require-json.middleware.js';
import { validationExceptionFactory } from './common/validation-messages.js';
import { corsOrigins, parseTrustProxy } from './config/env.validation.js';

/**
 * Konfigurasi HTTP aplikasi (middleware, CORS, prefix, filter error, validasi). Dipakai main.ts dan
 * tes e2e, sehingga tes menguji pipeline yang persis sama dengan produksi.
 */
export function configureApp(app: NestExpressApplication) {
  // Di belakang Nginx/Cloudflare: tanpa ini semua request terlihat dari IP proxy,
  // sehingga rate limit login berlaku untuk semua orang sekaligus.
  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
  if (trustProxy !== undefined) app.set('trust proxy', trustProxy);
  app.use(requestIdMiddleware);
  app.use(noStoreByDefault);
  app.use(helmet());
  app.use(requireJson);
  app.use(cookieParser());
  // credentials: browser boleh mengirim cookie refresh ke API (hanya dari origin di FRONTEND_URL)
  app.enableCors({
    origin: corsOrigins(process.env.FRONTEND_URL, process.env.NODE_ENV),
    credentials: true,
    exposedHeaders: ['X-Request-Id', 'Retry-After'], // bisa dibaca JavaScript frontend
  });
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new ProblemDetailsFilter(app.get(HttpAdapterHost)));
  // Pesan validasi berbahasa Indonesia (tampil ke pengguna lewat `errors`)
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, exceptionFactory: validationExceptionFactory }));
  return app;
}
