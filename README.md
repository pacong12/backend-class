# Kelas API

Backend **framix**, jualan kelas online: katalog, checkout DOKU, akses kelas per paket, video & unduhan lewat Cloudflare R2, email akses lewat Resend, dan panel admin.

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

## Data dummy (untuk frontend)

`npm run seed:dummy` mengisi **setiap tabel** dengan contoh yang mencakup variasinya: order semua status (termasuk
ganti metode dan refund sebagian), kupon persen/tetap/kedaluwarsa/nonaktif/100%, kelas terbit & draf, modul khusus
Pro, lesson preview/prasyarat/teks/draf, semua jenis blok, perpustakaan, progres belajar, sesi aktif/dicabut/
dirotasi/kedaluwarsa, token email, notifikasi DOKU, audit log, dan akun terkunci.

- Akun (semua `@dummy.local`, password = `DUMMY_PASSWORD` di `.env`, atau acak dan dicetak):
  `admin` (SUPERADMIN), `budi` (Pro + Fotografi, progres), `siti` (Dasar dengan kupon), `andi` (belum verifikasi),
  `rina` (nonaktif & terkunci), `dewi` (akses kedaluwarsa), `eko` (refund, akses dicabut).
- Dua link halaman bayar (tamu & setelah ganti metode) dicetak di akhir.
- Aman dijalankan ulang: hanya data berpenanda dummy yang dihapus & dibuat ulang. Menolak berjalan di produksi.

## Akun member

| Endpoint | Fungsi |
|---|---|
| `POST /api/auth/register` | Daftar `{ name, email, password }` → **202**. Respons sama walau email sudah terdaftar. Lanjutkan dengan login. |
| `POST /api/auth/verify-email` | `{ token }` dari tautan email `/verifikasi-email?token=…` (24 jam, sekali pakai) |
| `POST /api/auth/resend-verification` | Kirim ulang (login; jeda 1 menit; 409 bila sudah terverifikasi) |
| `POST /api/auth/forgot-password` | Email tautan `/atur-password?token=…` (2 jam) |
| `POST /api/auth/set-password` | `{ token, newPassword }` — juga menandai email terverifikasi |

- Member **boleh login sebelum verifikasi**; tampilkan pengingat bila `emailVerified` di `GET /api/auth/me` bernilai `false`.
- Pembelian ke akun yang belum terverifikasi memperlakukannya seperti akun baru (password diganti, tautan
  atur password ke email) supaya akses tidak jatuh ke orang yang mendaftar memakai email orang lain.
- Akun daftar-sendiri yang tidak diverifikasi 7 hari dan tanpa transaksi dihapus otomatis.
- Halaman frontend yang dirujuk email: `/masuk`, `/lupa-password`, `/atur-password`, `/verifikasi-email`.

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
- Sesi login berlaku `REFRESH_TTL_DAYS` (30 hari) dan diperpanjang setiap refresh; access token 15 menit.
  Refresh token dirotasi setiap dipakai, tetapi token yang baru dirotasi masih diterima selama
  `REFRESH_REUSE_GRACE_SEC` (30 detik): refresh bersamaan dari beberapa tab, atau respons yang tidak
  sampai ke browser, tidak membuat pengguna ter-logout. Token yang dicabut karena logout, ganti
  password, atau dinonaktifkan admin tidak mendapat masa tenggang.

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


Pesan validasi (`errors` pada 400) berbahasa Indonesia dengan nama field yang mudah dibaca, mis. "Email harus alamat
email yang valid.", "Nama minimal 1 karakter.", "Field \"x\" tidak dikenal." — bisa langsung ditampilkan ke pengguna.

## Thumbnail lesson

`thumbnail: { kind: 'IMAGE' | 'VIDEO', url, mimeType } | null` dan `thumbnailUrl` (URL gambar saja; null bila
thumbnail berupa video) ada di setiap lesson pada silabus publik (`GET /api/catalog/:slug`) dan kurikulum
member (`GET /api/courses/:slug`). Urutannya:
1. Media dari admin: `PATCH /api/admin/lessons/:id { thumbnailAssetId }` — gambar (JPG/PNG/SVG, GIF/WebP animasi)
   atau video teaser pendek (MP4/WebM di R2 atau URL https, ≤ 60 detik, ≤ 30 MB, **bukan video lesson itu sendiri**).
   R2 → signed URL 24 jam. **Pakai ini untuk lesson berbayar saat kelas dirilis.**
2. Thumbnail YouTube dari video lesson. URL-nya memuat id video, jadi untuk video berbayar (unlisted) id itu cukup
   untuk menontonnya. Diatur `CATALOG_VIDEO_THUMBNAILS`: `preview` (bawaan, **pakai di produksi**) = hanya lesson
   preview di silabus publik, dan lesson yang boleh ditonton di kurikulum member; `all` = semua lesson (hanya untuk
   video dummy/publik).
3. Selain itu `null`.

## Invoice

`GET /api/auth/me/orders/:orderNo/invoice` (pembeli; aturan kepemilikan sama dengan riwayat pembelian) dan
`GET /api/admin/orders/:id/invoice` (SUPERADMIN). Hanya pesanan PAID/REFUNDED (selain itu 409). Frontend merender
halaman siap cetak; tidak ada PDF di server. Nomor invoice = nomor order. Penjual dari `INVOICE_SELLER_NAME`,
`_ADDRESS`, `_EMAIL`, `_PHONE`, `_TAX_ID` (nama bawaan: `APP_NAME`). Alasan refund hanya untuk admin; pembeli yang
sudah menghapus akun tampil "Akun dihapus".

## Perpustakaan per kelas (member)

Semua fitur milik satu kelas; kelas tanpa isi tidak punya fitur itu. `GET /api/courses/:slug` memuat
`features: { promptCount, styleCount, glossaryCount, downloadCount, checklistCount, hasBrand }` (sesuai tier member).

| Endpoint | Fungsi |
|---|---|
| `GET /api/courses/:slug/style-sheets` | Resep gaya: `name, tagline, description, suitedFor, group, tags, revisionPrompt, hasFile, video, preview` |
| `GET /api/style-entries/:id/file` | Unduh resep gaya (`text/markdown`, attachment `<nama>.md`); dicek akses & tier |
| `GET /api/courses/:slug/glossary` | Kamus istilah (terbit & sesuai tier), urut kategori, dengan `lessons` rujukan |
| `GET` / `PUT /api/courses/:slug/brand` | Profil brand member untuk kelas ini (`brandProfileEnabled`); maks 8 KB |
| `POST` / `PUT` / `DELETE /api/prompts/:id/favorite` | Toggle / tandai / hapus favorit; `favorite` ada di daftar prompt |
| `POST /api/courses/:slug/progress/reset` | Hapus progres lesson & checklist kelas ini (profil brand & favorit tetap) |

Admin (daftar termasuk draf & semua tier, urut posisi): `GET /api/admin/products/:id/{prompt-categories, style-sheets,
download-groups, checklist, glossary}`; isi resep gaya untuk editor: `GET /api/admin/style-entries/:id/file`; urutan
(kirim semua id): `PUT /api/admin/products/:id/{prompt-categories, style-sheets, download-groups, checklist}/order`,
`PUT /api/admin/prompt-categories/:id/prompts/order`, `…/style-sheets/:id/entries/order`, `…/download-groups/:id/downloads/order`.
Admin: `GET/POST /api/admin/products/:id/glossary`, `PATCH/DELETE /api/admin/glossary/:id`; field resep gaya baru di
`POST /api/admin/style-sheets/:id/entries` (`tagline, description, suitedFor, group, videoAssetId, revisionPrompt,
fileContent, minTier`); `brandProfileEnabled` di produk. Profil brand ikut ekspor data & dihapus saat hapus akun.

**Kelas contoh lengkap:** `npm run seed:remotion` membuat kelas *Remotion dari Nol* (7 modul, 29 lesson teks dengan
potongan kode, 2 modul pertama preview, Lambda & proyek akhir khusus Pro, prompt, 18 istilah kamus, checklist, kupon
`REMOTION20`). Aman dijalankan ulang selama kelas belum punya order. Blok `CODE` boleh punya `title` (nama file).

**Seed:** `npm run seed:library` mengisi kelas-demo dengan resep gaya dari file `.md` milik pemilik (folder
`STYLE_SEED_DIR`, bawaan folder di atas `kelas-api`; tidak disimpan di repo) dan contoh kamus istilah, tanpa
menyentuh order/akses/progres. Seed ini juga membuat unduhan **Sampel SFX**: folder
`seed-assets/sampel-sfx-ngedit` (lokal saja, tidak di-commit; `SEED_ASSETS_DIR`) di-zip dan diunggah ke R2 bila R2 diatur.

## Pembayaran (pilih metode di situs)

1. `GET /api/payment-methods` → `[{ code, group: VA|QRIS|EWALLET|RETAIL|CARD, name }]` untuk pilihan metode.
   Atur lewat `DOKU_PAYMENT_METHODS` (kode dipisah koma; kosong = semua kecuali QRIS).
2. `POST /api/checkout` `{ productSlug, planCode, buyerEmail, buyerName, buyerPhone?, couponCode?, paymentMethod? }`
   → `{ orderNo, status, total, expiresAt, viewToken, payUrl, payment }`.
   `payment = { type: 'REDIRECT', method, url, expiresAt }`: arahkan pembeli ke `url`; halaman DOKU langsung
   membuka metode yang dipilih (nomor VA, kode bayar, dll.). Tanpa `paymentMethod`, pembeli memilih di DOKU.
   Metode yang belum aktif di DOKU → 422.
3. `GET /api/orders/:orderNo/payment?token=<viewToken>` → status & instruksi terkini (untuk membuka ulang
   halaman bayar). Tanpa token yang benar → 404: nomor order saja tidak membuka apa pun.
4. `POST /api/orders/:orderNo/payment` `{ token, paymentMethod }` → ganti metode untuk order yang belum
   dibayar (halaman DOKU baru untuk sisa waktu order). Percobaan lama tetap sah sampai kedaluwarsa; order
   hanya dipenuhi sekali, percobaan lain ditutup.
5. Pembeli yang login (mis. "Lanjut bayar" di riwayat pembelian): `GET` / `POST /api/auth/me/orders/:orderNo/payment`
   (`{ paymentMethod }`), bentuk respons sama, tanpa token. Order tamu dengan email akun hanya terlihat bila
   email akun sudah terverifikasi.
6. `GET /api/orders/:orderNo/status` untuk polling setelah kembali dari DOKU.

## Media video

`POST /api/admin/media` `{ kind: 'VIDEO', provider, ref, durationSec }`. Format `ref`:
- `YOUTUBE`: id video atau link YouTube apa pun (watch, youtu.be, shorts, live, embed) — disimpan
  sebagai id 11 karakter. Isi `durationSec` sendiri (durasi tidak bisa dibaca tanpa API key).
- `BUNNY`: `libraryId/videoId` (embed: `https://iframe.mediadelivery.net/embed/{libraryId}/{videoId}`).
- `R2`: lewat `POST /api/admin/media/upload-url` `{ kind, filename, mimeType, sizeBytes }` → URL upload langsung ke
  bucket (PUT file apa adanya; ukurannya harus persis `sizeBytes`).

## Aturan password

Berlaku saat daftar, ganti password, dan atur password lewat link email (password lama tetap bisa
dipakai login): 10–200 karakter; ada huruf besar, huruf kecil, angka, dan simbol; tanpa spasi di
awal/akhir; tidak ada karakter sama 4× berturut-turut; bukan kata umum yang hanya ditambah
angka/simbol; tidak memuat nama atau bagian depan email; password baru harus berbeda dari yang lama.
Pelanggaran → 400 dengan pesan yang menyebut semua syarat yang belum terpenuhi.

## Admin: urutan kelas & refund

- `PUT /api/admin/products/order` `{ ids }` — urutan kelas di katalog (kirim semua id produk).
- `POST /api/admin/orders/:id/refund` `{ reason, amount? }` — catat refund (alasan wajib; nominal default
  penuh, boleh sebagian). Akses kembali ke paket lunas sebelumnya bila ada, selain itu dicabut. Dana
  dikembalikan lewat dashboard DOKU.

## Data pribadi (UU PDP)

- `GET /api/auth/me/data` — salinan seluruh data pribadi pembeli (JSON)
- `POST /api/auth/me/delete` `{ password }` — pembeli menghapus akunnya sendiri
- `POST /api/admin/users/:id/anonymize` — admin menghapus atas permintaan pembeli

Penghapusan = anonimisasi: email, nama, HP, sesi, progres, akses, dan data pembeli di catatan DOKU
dihapus; catatan transaksi (nomor order, nominal, metode, tanggal) tetap ada tanpa identitas untuk
pembukuan. Lama penyimpanan catatan transaksi sebaiknya dikonsultasikan dengan ahli hukum/akuntan.

### Masa simpan

Job harian 02.00 (`src/privacy/retention.service.ts`, angka di `RETENTION`):

| Data | Setelah | Tindakan |
|---|---|---|
| Order tak dibayar (EXPIRED/FAILED) | 30 hari | nama/email/HP pembeli, respons & notifikasi DOKU dihapus; nominal tetap |
| Sesi login | kedaluwarsa / 7 hari setelah dicabut | dihapus |
| Tautan email | kedaluwarsa / 1 hari setelah dipakai | dihapus |
| Isi notifikasi DOKU | 180 hari | dihapus, nomor invoice tetap |
| Detail audit log (`meta`) | 365 hari | dikosongkan, catatan aksinya tetap |

Order lunas & refund tidak disentuh (pembukuan/pajak).

### Enkripsi data

Kolom berikut dienkripsi AES-256-GCM sebelum masuk database (kunci: `DATA_ENCRYPTION_KEY`):
nomor HP akun & pembeli, IP & perangkat sesi login, respons DOKU, dan isi notifikasi DOKU (nomor
invoice tetap terbaca). API mengembalikan nilai aslinya. Data yang diubah langsung di database
ditolak saat dibaca. Email dan nama tidak dienkripsi karena dipakai untuk login, pencarian admin, dan
email; keduanya dilindungi oleh enkripsi disk server/database. Data lama dan rotasi kunci:
`npm run data:encrypt` (lihat DEPLOY.md).

## Role

- **USER** — pembeli/member: hanya kelas yang dibeli, sesuai tier paket.
- **SUPERADMIN** — semua endpoint `/api/admin/*`, melihat draf. Dibuat lewat `npm run seed`, tidak ada registrasi publik.

## Deploy

Lihat [DEPLOY.md](DEPLOY.md) (Docker Compose, konfigurasi DOKU/Resend/R2, backup, checklist go-live).
