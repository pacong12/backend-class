# Kelas API

Backend jualan kelas online: katalog, checkout DOKU, akses kelas per paket, video & unduhan lewat Cloudflare R2, email akses lewat Resend, dan panel admin.

**Stack:** NestJS 12 (ESM) · Prisma 7 · PostgreSQL 16 · Vitest

## Menjalankan di komputer sendiri

```bash
npm install
cp .env.example .env        # isi DATABASE_URL & JWT_ACCESS_SECRET (openssl rand -hex 32)
createdb kelas_api
npx prisma migrate dev
npm run seed                # superadmin dari SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD
npm run start:dev
```

- API: `http://localhost:3000/api`
- Dokumentasi API (Swagger): `http://localhost:3000/api/docs`
- Tanpa `RESEND_API_KEY`, email hanya ditulis ke log server (tautan atur password terlihat di sana).

## Perintah

| Perintah | Fungsi |
|---|---|
| `npm test` | Unit test |
| `npm run test:e2e` | Tes e2e (butuh PostgreSQL) |
| `npm run typecheck` | Cek tipe TypeScript |
| `npm run build` | Build ke `dist/` |
| `npm run migrate:deploy` | Terapkan migrasi di produksi |

## Struktur

| Folder | Isi |
|---|---|
| `src/auth` | Login, refresh token, lupa/atur password, profil & riwayat pembelian |
| `src/catalog` | Katalog publik (halaman jualan) |
| `src/content` | Kelas member: lesson, video, prompt, unduhan, lembar gaya, checklist, progres |
| `src/payments` | Cek harga, checkout & notifikasi DOKU, penutupan order kedaluwarsa |
| `src/admin` | CRUD konten, user, enrollment, order, kupon, audit log, statistik |
| `src/storage` | Cloudflare R2 (signed URL) |
| `src/mail` | Resend + template email |
| `src/config` | Validasi `.env` saat start |

## Role

- **USER** — pembeli/member: hanya kelas yang dibeli, sesuai tier paket.
- **SUPERADMIN** — semua endpoint `/api/admin/*`, melihat draf. Dibuat lewat `npm run seed`, tidak ada registrasi publik.

## Deploy

Lihat [DEPLOY.md](DEPLOY.md) (Docker Compose, konfigurasi DOKU/Resend/R2, backup, checklist go-live).
