import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule, ObserveInstrument } from './app.module.js';
import { configureApp } from './app.setup.js';
import { AppLogger, jsonLogs } from './common/app-logger.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
    logger: new AppLogger({ json: jsonLogs() }),
    rawBody: true, // dibutuhkan untuk verifikasi signature webhook DOKU
  });
  configureApp(app);
  // Dokumentasi API di /api/docs (JSON: /api/docs-json). Mati di produksi kecuali SWAGGER_ENABLED=true.
  if (process.env.NODE_ENV !== 'production' || process.env.SWAGGER_ENABLED === 'true') {
    const doc = new DocumentBuilder()
      .setTitle('framix API')
      .setDescription(
        'Backend framix (kelas online). Login lewat POST /api/auth/login, lalu klik **Authorize** dan tempel `accessToken`. ' +
          'Endpoint /api/admin/* hanya untuk SUPERADMIN.',
      )
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, doc), { jsonDocumentUrl: 'api/docs-json' });
  }
  // SIGTERM (docker stop / rilis baru): berhenti menerima request baru, selesaikan yang sedang
  // berjalan (mis. checkout yang menunggu DOKU), lalu tutup koneksi database dan job terjadwal.
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
