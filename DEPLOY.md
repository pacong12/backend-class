# Panduan Deploy

Backend framix (kelas online): NestJS + PostgreSQL, pembayaran DOKU Checkout, email Resend, file & video Cloudflare R2.

## 1. Yang disiapkan

| Layanan | Yang dibutuhkan |
|---|---|
| Server (VPS) | Docker + Docker Compose, domain untuk API (mis. `api.domain-anda.com`) dengan HTTPS |
| DOKU | Akun **produksi**, Client ID & Secret Key (Back Office → Integration → API Keys) |
| Resend | API key + domain pengirim yang sudah **diverifikasi** (Resend → Domains) |
| Cloudflare R2 | Bucket **privat** + API token *Object Read & Write* untuk bucket itu |

## 2. Isi `.env`

```bash
cp .env.example .env
openssl rand -hex 32      # untuk JWT_ACCESS_SECRET
openssl rand -base64 32   # untuk DATA_ENCRYPTION_KEY
```

Wajib di produksi (server menolak start bila kurang, dengan pesan yang menyebut variabelnya):

| Variabel | Isi |
|---|---|
| `NODE_ENV` | `production` |
| `APP_URL` | URL publik API, **https** (dipakai untuk URL notifikasi DOKU) |
| `FRONTEND_URL` | URL frontend; boleh beberapa, dipisah koma. Yang pertama dipakai untuk tautan di email |
| `POSTGRES_PASSWORD` | Password database (dipakai docker-compose) |
| `JWT_ACCESS_SECRET` | Minimal 32 karakter acak |
| `DATA_ENCRYPTION_KEY` | Kunci enkripsi data pribadi (32 byte). **Simpan cadangannya di password manager** — tanpa kunci ini data terenkripsi tidak bisa dibaca, termasuk dari backup |
| `DOKU_BASE_URL` | `https://api.doku.com` |
| `DOKU_CLIENT_ID`, `DOKU_SECRET_KEY` | Kredensial **produksi** |
| `RESEND_API_KEY`, `MAIL_FROM` | Mis. `framix <kelas@domain-anda.com>` (domain harus milik Anda & terverifikasi di Resend) |
| `MAIL_LOGO_URL` (opsional) | Logo PNG email. Kosong = `https://<FRONTEND_URL>/brand/framix-logo.png` (disajikan frontend). Harus https publik & awet — bukan signed URL R2 |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | Dari Cloudflare R2 |
| `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD` | Akun admin pertama (dipakai sekali oleh seed; password mengikuti aturan password) |

Bila server di belakang reverse proxy (Nginx/Caddy/Cloudflare), isi `TRUST_PROXY=1` agar rate limit login memakai IP asli pengunjung.

## 3. Jalankan

```bash
docker compose up -d --build                       # db → migrate (otomatis) → api
docker compose run --rm --no-deps migrate npm run seed   # sekali: buat superadmin
docker compose run --rm --no-deps migrate npm run data:encrypt   # sekali bila database sudah berisi data sebelum enkripsi
curl https://api.domain-anda/api/health            # {"status":"ok"}
```

Rilis berikutnya cukup:

```bash
git pull && docker compose up -d --build
```

Migrasi database baru dijalankan otomatis oleh service `migrate` sebelum API start.

## 4. HTTPS & reverse proxy

Contoh Caddy (sertifikat HTTPS otomatis, kompresi zstd/gzip):

```
api.domain-anda.com {
    encode zstd gzip
    reverse_proxy localhost:3000
}
```

Nginx: aktifkan `gzip on; gzip_types application/json application/problem+json;` di blok server.

**Cache.** API sudah mengirim header `Cache-Control` sendiri; jangan ditimpa di proxy/CDN:
- `/api/catalog*` → `public, max-age=60, stale-while-revalidate=300` (boleh di-cache CDN; perubahan admin
  terlihat paling lambat ±1 menit)
- semua endpoint lain dan semua respons error → `private, no-store` (berisi data pribadi / link video berbayar)
- validasi ulang memakai ETag (`If-None-Match` → `304`)

Bila memakai Cloudflare di depan API: jangan buat aturan "Cache Everything" untuk `/api/*`.

## 5. Konfigurasi di dashboard pihak ketiga

**DOKU (Back Office produksi)**
- Nama merchant & logo di halaman bayar DOKU (mis. "framix") diatur di Back Office: Setting → Checkout Page.
- Notification URL tiap metode bayar (Settings → Payment Settings) dan Expired Notification URL
  (Settings → Checkout Appearance → Expired Settings): `https://<APP_URL>/api/payments/doku/notify`
- API ini juga mengirim URL tersebut per transaksi (`override_notification_url`) bila `APP_URL` https.
- Status `FAILED` sengaja diabaikan (pembeli bisa mencoba metode lain); akses hanya diberikan dari
  notifikasi `SUCCESS` yang signature-nya valid. Bila ada pembayaran yang notifikasinya tidak sampai,
  admin bisa menjalankan `POST /api/admin/orders/:id/reconcile`.
- **Metode bayar:** API mengirim daftar semua metode kecuali PayLater (`src/payments/doku-methods.ts`).
  Yang tampil di halaman bayar hanya metode yang **aktif** untuk merchant: aktifkan QRIS, VA, e-wallet,
  kartu, gerai retail, dan direct debit di Back Office (sandbox dan produksi masing-masing). Metode yang
  belum aktif tidak membuat transaksi gagal, hanya tidak muncul.

**Resend**: verifikasi domain pengirim (DNS SPF/DKIM). Tanpa itu Resend menolak email dan pembeli
tidak menerima tautan atur password (admin tetap bisa mengirim ulang lewat
`POST /api/admin/users/:id/password-reset`).

**Cloudflare R2**: biarkan bucket **privat** (jangan aktifkan public access). Semua akses lewat signed
URL berumur pendek (video 4 jam, unduhan 10 menit). Pasang CORS di bucket (R2 → bucket → Settings →
CORS policy) agar admin bisa upload dari browser dan member bisa memutar video:

```json
[
  {
    "AllowedOrigins": ["https://kelas.domain-anda.com"],
    "AllowedMethods": ["GET", "HEAD", "PUT"],
    "AllowedHeaders": ["content-type", "range"],
    "ExposeHeaders": ["Content-Length", "Content-Range", "Accept-Ranges", "ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

Satu upload maksimal 5 GiB (batas satu PUT di R2).

## 6. Backup database

```bash
# harian, simpan di luar server
docker compose exec -T db pg_dump -U kelas -Fc kelas_api > backup-$(date +%F).dump
# pulihkan
docker compose exec -T db pg_restore -U kelas -d kelas_api --clean < backup-YYYY-MM-DD.dump
```

Backup berisi data pribadi dalam bentuk terenkripsi; simpan `DATA_ENCRYPTION_KEY` **terpisah** dari
file backup (mis. di password manager), supaya backup yang bocor tidak bisa dibaca.

### Rotasi kunci enkripsi

1. Buat kunci baru (`openssl rand -base64 32`), isi ke `DATA_ENCRYPTION_KEY`; pindahkan kunci lama ke
   `DATA_ENCRYPTION_KEYS_OLD`. Restart server (data lama tetap terbaca).
2. `docker compose run --rm --no-deps migrate npm run data:encrypt` — mengenkripsi ulang semua data dengan kunci baru.
3. Bila `npm run data:encrypt -- --dry` melaporkan 0, hapus kunci lama dari `DATA_ENCRYPTION_KEYS_OLD`.

## 7. Checklist sebelum go-live

- [ ] `NODE_ENV=production` dan server start tanpa error konfigurasi
- [ ] `DOKU_BASE_URL=https://api.doku.com` dengan kredensial produksi; notification URL terdaftar
- [ ] Metode bayar yang diinginkan (termasuk QRIS) aktif di Back Office produksi dan tampil di halaman bayar
- [ ] Satu transaksi uji nominal kecil: bayar → email akses masuk → bisa login & membuka kelas
- [ ] Domain Resend terverifikasi; email masuk inbox (bukan spam)
- [ ] Bucket R2 privat + CORS terpasang; upload & putar video dari frontend berhasil
- [ ] `SUPERADMIN_PASSWORD` kuat; setelah seed, nilainya boleh dihapus dari `.env`
- [ ] `DATA_ENCRYPTION_KEY` terisi & cadangannya tersimpan di luar server
- [ ] Backup database terjadwal
- [ ] `/api/docs` tidak terbuka di produksi (kecuali sengaja `SWAGGER_ENABLED=true`)
