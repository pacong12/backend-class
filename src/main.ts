import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule, ObserveInstrument } from './app.module.js';
import { corsOrigins, parseTrustProxy } from './config/env.validation.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
    rawBody: true, // dibutuhkan untuk verifikasi signature webhook DOKU
  });
  // Di belakang Nginx/Cloudflare: tanpa ini semua request terlihat dari IP proxy,
  // sehingga rate limit login berlaku untuk semua orang sekaligus.
  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
  if (trustProxy !== undefined) app.set('trust proxy', trustProxy);
  app.use(helmet());
  app.enableCors({ origin: corsOrigins(process.env.FRONTEND_URL, process.env.NODE_ENV) });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
