import { BadRequestException } from '@nestjs/common';
import type { ValidationError } from 'class-validator';

/** Nama field yang tampil di pesan (yang tidak terdaftar memakai nama aslinya). */
const LABELS: Record<string, string> = {
  email: 'Email', buyerEmail: 'Email pembeli', name: 'Nama', buyerName: 'Nama pembeli', phone: 'Nomor HP', buyerPhone: 'Nomor HP',
  password: 'Password', currentPassword: 'Password lama', newPassword: 'Password baru', token: 'Token',
  productSlug: 'Kelas', planCode: 'Paket', couponCode: 'Kode kupon', paymentMethod: 'Metode bayar',
  reason: 'Alasan', amount: 'Nominal', title: 'Judul', slug: 'Slug', description: 'Deskripsi', summary: 'Ringkasan',
  code: 'Kode', value: 'Nilai', type: 'Jenis', price: 'Harga', tier: 'Tier', minTier: 'Tier minimum', position: 'Posisi',
  label: 'Label', content: 'Isi', ids: 'Daftar id', role: 'Role', isActive: 'Status aktif', isPublished: 'Status terbit',
  lastPositionSec: 'Posisi video', completed: 'Status selesai', term: 'Istilah', category: 'Kategori', definition: 'Definisi',
  from: 'Tanggal mulai', to: 'Tanggal akhir', page: 'Halaman', pageSize: 'Jumlah per halaman', search: 'Pencarian',
  brandName: 'Nama brand', sells: 'Produk/jasa', audience: 'Target penonton', impressions: 'Kesan', captionFont: 'Font caption',
  captionStyle: 'Gaya caption', transitions: 'Transisi', sfx: 'SFX', music: 'Musik', closingCta: 'Ajakan penutup', avoid: 'Hal yang dihindari',
  caption: 'Warna caption', accent: 'Warna aksen', box: 'Warna kotak', filename: 'Nama file', mimeType: 'Jenis file', sizeBytes: 'Ukuran file',
};

const num = (m: string) => /(-?\d+(?:\.\d+)?)/.exec(m)?.[1] ?? '';
const list = (m: string) => m.split(': ').slice(1).join(': ');

/** Terjemahan pesan bawaan class-validator per jenis aturan. */
const RULES: Record<string, (f: string, m: string) => string> = {
  isNotEmpty: (f) => `${f} wajib diisi.`,
  isDefined: (f) => `${f} wajib diisi.`,
  isString: (f) => `${f} harus berupa teks.`,
  isEmail: (f) => `${f} harus alamat email yang valid.`,
  isUrl: (f) => `${f} harus URL yang valid.`,
  isUUID: (f) => `${f} harus id yang valid.`,
  isInt: (f) => `${f} harus bilangan bulat.`,
  isNumber: (f) => `${f} harus angka.`,
  isBoolean: (f) => `${f} harus true atau false.`,
  isArray: (f) => `${f} harus berupa daftar.`,
  isObject: (f) => `${f} harus berupa objek.`,
  isDate: (f) => `${f} harus tanggal yang valid.`,
  isDateString: (f) => `${f} harus tanggal yang valid (format ISO 8601).`,
  isISO8601: (f) => `${f} harus tanggal yang valid (format ISO 8601).`,
  minLength: (f, m) => `${f} minimal ${num(m)} karakter.`,
  maxLength: (f, m) => `${f} maksimal ${num(m)} karakter.`,
  min: (f, m) => `${f} tidak boleh kurang dari ${num(m)}.`,
  max: (f, m) => `${f} tidak boleh lebih dari ${num(m)}.`,
  arrayMinSize: (f, m) => `${f} minimal berisi ${num(m)} item.`,
  arrayMaxSize: (f, m) => `${f} maksimal berisi ${num(m)} item.`,
  isEnum: (f, m) => `${f} harus salah satu dari: ${list(m)}.`,
  isIn: (f, m) => `${f} harus salah satu dari: ${list(m)}.`,
  matches: (f) => `Format ${f} tidak valid.`,
  whitelistValidation: (f) => `Field "${f}" tidak dikenal.`,
  nestedValidation: (f) => `${f} harus berupa objek atau daftar.`,
};

/** Pesan bawaan class-validator (bahasa Inggris); pesan khusus dari DTO (sudah bahasa Indonesia) dibiarkan. */
const isDefaultEnglish = (m: string) => /\b(must|should not|should be)\b/.test(m);

function walk(errors: ValidationError[], parent: string, out: string[]) {
  for (const e of errors) {
    const path = parent ? `${parent}.${e.property}` : e.property;
    const field = LABELS[e.property] ?? path;
    for (const [rule, message] of Object.entries(e.constraints ?? {})) {
      const t = RULES[rule];
      out.push(isDefaultEnglish(message) ? (t ? t(rule === 'whitelistValidation' ? path : field, message) : `${field} tidak valid.`) : message);
    }
    if (e.children?.length) walk(e.children, /^\d+$/.test(e.property) ? parent : path, out);
  }
  return out;
}

export const validationMessages = (errors: ValidationError[]) => walk(errors, '', []);

/** Untuk ValidationPipe: 400 dengan daftar pesan berbahasa Indonesia (dikirim di `errors` problem+json). */
export const validationExceptionFactory = (errors: ValidationError[]) => new BadRequestException(validationMessages(errors));
