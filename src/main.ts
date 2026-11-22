import './common/bigint-json.js';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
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
  // Dokumentasi API di /api/docs (JSON: /api/docs-json). Mati di produksi kecuali SWAGGER_ENABLED=true.
  if (process.env.NODE_ENV !== 'production' || process.env.SWAGGER_ENABLED === 'true') {
    const doc = new DocumentBuilder()
      .setTitle('Kelas API')
      .setDescription(
        'Backend kelas online. Login lewat POST /api/auth/login, lalu klik **Authorize** dan tempel `accessToken`. ' +
          'Endpoint /api/admin/* hanya untuk SUPERADMIN.',
      )
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, doc), { jsonDocumentUrl: 'api/docs-json' });
  }
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
