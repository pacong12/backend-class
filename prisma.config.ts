import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Bukan env('DATABASE_URL'): itu gagal bila variabel kosong, padahal `prisma generate`
  // (dijalankan saat npm install / build Docker) tidak butuh database.
  // Perintah yang butuh database (migrate) tetap gagal dengan pesan jelas bila URL kosong.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
