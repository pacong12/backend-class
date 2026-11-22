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
| `npm run test:e2e` | Tes e2e terhadap aplikasi lengkap (butuh PostgreSQL; lihat di bawah) |
| `npm run typecheck` | Cek tipe TypeScript |
| `npm run build` | Build ke `dist/` |
| `npm run migrate:deploy` | Terapkan migrasi di produksi |

**Tes e2e** (`test/`) menjalankan aplikasi dengan konfigurasi yang sama dengan produksi
(`configureApp`) terhadap database sungguhan. Email, R2, dan DOKU **tidak pernah dihubungi** walau `.env`
berisi kredensial asli: email ditangkap, checkout DOKU dipalsukan, notifikasi DOKU ditandatangani dengan
secret uji. Data uji bertanda acak per run dan dihapus di akhir.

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

## Login dari frontend

Refresh token disimpan di cookie `httpOnly` (tidak bisa dibaca JavaScript), access token di memori:

```ts
// login & refresh: kirim cookie → credentials: 'include'
const { accessToken, expiresIn } = await fetch(`${API}/api/auth/login`, {
  method: 'POST', credentials: 'include',
  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
}).then((r) => r.json());

// panggilan lain: Authorization: Bearer <accessToken>
// sebelum expiresIn habis (atau saat 401): POST /api/auth/refresh dengan credentials: 'include' (body kosong)
// logout: POST /api/auth/logout dengan credentials: 'include'
```

- Jangan simpan `accessToken` di `localStorage`; simpan di memori (state aplikasi).
- Cookie: `HttpOnly; Secure (produksi); SameSite=Strict; Path=/api/auth`. Frontend dan API harus satu
  situs (mis. `kelas.domain.com` & `api.domain.com`), dan origin frontend terdaftar di `FRONTEND_URL`.
- Klien non-browser (mis. aplikasi mobile) boleh mengirim `refreshToken` di body `/auth/refresh` & `/auth/logout`.

## Respons & error

Mengikuti RFC 9110 (status HTTP) dan RFC 9457 (format error). Semua error berbentuk
`application/problem+json`:

```json
{ "type": "about:blank", "title": "Bad Request", "status": 400,
  "detail": "Data yang dikirim tidak valid.", "instance": "/api/admin/products",
  "errors": ["slug must match ..."] }
```

Setiap respons membawa header `X-Request-Id` (juga `requestId` di body error). Minta pembeli/frontend
menyertakan ID ini saat melapor masalah; cari ID yang sama di log server untuk melihat seluruh jejaknya.

| Status | Arti |
|---|---|
| 200 / 201 / 204 | Berhasil / data baru dibuat / berhasil tanpa isi |
| 400 | Isi request salah (`errors` berisi detail per field) |
| 401 | Belum login atau token tidak valid (disertai `WWW-Authenticate: Bearer`) |
| 403 | Sudah login tapi tidak berhak (bukan admin, belum membeli, tier kurang) |
| 404 / 405 | Data/rute tidak ada / metode salah (disertai header `Allow`) |
| 409 | Bentrok dengan kondisi data (slug ganda, sudah punya akses, order belum lunas) |
| 413 / 415 | Body terlalu besar / body bukan JSON |
| 429 | Terlalu banyak percobaan (lihat header `Retry-After`) |
| 502 / 503 / 504 | DOKU gagal / layanan (database, penyimpanan) tidak tersedia / DOKU timeout |

**Cache:** respons `/api/catalog*` boleh di-cache 60 detik (`Cache-Control: public`); semua lainnya
`private, no-store`. Endpoint baru otomatis `no-store`; izinkan caching hanya dengan `@CacheControl(...)`
untuk data publik yang sama bagi semua orang.

## Data pribadi (UU PDP)

- `GET /api/auth/me/data` — salinan seluruh data pribadi pembeli (JSON)
- `POST /api/auth/me/delete` `{ password }` — pembeli menghapus akunnya sendiri
- `POST /api/admin/users/:id/anonymize` — admin menghapus atas permintaan pembeli

Penghapusan = anonimisasi: email, nama, HP, sesi, progres, akses, dan data pembeli di catatan DOKU
dihapus; catatan transaksi (nomor order, nominal, metode, tanggal) tetap ada tanpa identitas untuk
pembukuan. Lama penyimpanan catatan transaksi sebaiknya dikonsultasikan dengan ahli hukum/akuntan.

## Role

- **USER** — pembeli/member: hanya kelas yang dibeli, sesuai tier paket.
- **SUPERADMIN** — semua endpoint `/api/admin/*`, melihat draf. Dibuat lewat `npm run seed`, tidak ada registrasi publik.

## Deploy

Lihat [DEPLOY.md](DEPLOY.md) (Docker Compose, konfigurasi DOKU/Resend/R2, backup, checklist go-live).
