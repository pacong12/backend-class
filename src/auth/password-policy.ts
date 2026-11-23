import { BadRequestException } from '@nestjs/common';
import { registerDecorator, type ValidationOptions } from 'class-validator';

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;

/** Kata dasar yang paling sering dipakai sebagai password (dicek setelah angka & simbol dibuang). */
export const COMMON_WORDS = [
  'password', 'passw', 'pass', 'qwerty', 'qwertyuiop', 'asdf', 'asdfgh', 'zxcvbn', 'abc', 'abcd', 'abcdef', 'abcdefg',
  'admin', 'administrator', 'root', 'user', 'login', 'welcome', 'letmein', 'iloveyou', 'monkey', 'dragon', 'master',
  'sunshine', 'princess', 'football', 'baseball', 'superman', 'batman', 'trustno', 'secret', 'changeme', 'default',
  'sayang', 'sayangku', 'cinta', 'cintaku', 'bismillah', 'indonesia', 'jakarta', 'rahasia', 'katasandi', 'sandi',
  'kelas', 'kelasonline', 'belajar', 'merdeka', 'garuda', 'persija', 'persib', 'anjing', 'kucing', 'test', 'tes',
];
const COMMON = new Set(COMMON_WORDS);

/**
 * Aturan password (berlaku saat daftar, ganti password, dan atur password lewat link email):
 * 10–200 karakter; ada huruf besar, huruf kecil, angka, dan simbol; tanpa spasi di awal/akhir;
 * tidak ada karakter sama 4× berturut-turut; bukan kata umum + angka (mis. "Password123!").
 * Password lama yang sudah tersimpan tetap bisa dipakai login.
 */
export function passwordProblems(pw: string): string[] {
  const p: string[] = [];
  if (pw.length < PASSWORD_MIN) p.push(`minimal ${PASSWORD_MIN} karakter`);
  if (pw.length > PASSWORD_MAX) p.push(`maksimal ${PASSWORD_MAX} karakter`);
  if (!/\p{Lu}/u.test(pw)) p.push('mengandung huruf besar');
  if (!/\p{Ll}/u.test(pw)) p.push('mengandung huruf kecil');
  if (!/\d/.test(pw)) p.push('mengandung angka');
  if (!/[^\p{L}\d\s]/u.test(pw)) p.push('mengandung simbol (mis. ! @ # ? -)');
  if (pw !== pw.trim()) p.push('tanpa spasi di awal atau akhir');
  if (/(.)\1{3}/u.test(pw)) p.push('tanpa karakter yang sama 4 kali berturut-turut');
  const letters = pw.toLowerCase().replace(/[^\p{L}]/gu, '');
  if (pw.length >= PASSWORD_MIN && (COMMON.has(letters) || letters.length < 3)) p.push('bukan kata umum yang hanya ditambah angka/simbol');
  return p;
}

/** Password tidak boleh memuat nama depan atau bagian depan email pemilik akun (≥ 4 huruf). */
export function assertNotPersonal(pw: string, user: { email: string; name?: string | null }) {
  const lower = pw.toLowerCase();
  const parts = [user.email.split('@')[0], ...(user.name ?? '').split(/\s+/)]
    .flatMap((s) => s.toLowerCase().split(/[^\p{L}\d]+/u))
    .filter((s) => s.length >= 4);
  if (parts.some((s) => lower.includes(s))) {
    throw new BadRequestException('Password tidak boleh memuat nama atau email Anda.');
  }
}

/** Validasi DTO: pesan menyebut semua syarat yang belum terpenuhi sekaligus. */
export function IsStrongPassword(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isStrongPassword',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (v: unknown) => typeof v === 'string' && passwordProblems(v).length === 0,
        defaultMessage: (a) => `Password harus ${typeof a?.value === 'string' ? passwordProblems(a.value).join(', ') : 'berupa teks'}.`,
      },
    });
}
