import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { testPassword } from '../test-utils/passwords.js';
import { RegisterDto } from './auth.dto.js';
import { assertNotPersonal, COMMON_WORDS, passwordProblems } from './password-policy.js';

// Nilai uji dirakit dari potongan acak (tidak ada password tertulis di repo)
const strong = testPassword();
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

describe('passwordProblems', () => {
  it('password acak yang lengkap lolos', () => {
    expect(passwordProblems(strong)).toEqual([]);
  });

  it.each([
    ['huruf besar', () => strong.toLowerCase()],
    ['huruf kecil', () => strong.toUpperCase()],
    ['angka', () => strong.replace(/\d/g, 'k')],
    ['simbol', () => strong.replace(/[^\p{L}\d]/gu, 'z')],
    ['minimal 10', () => strong.slice(-6)],
    ['spasi di awal', () => ` ${strong}`],
    ['4 kali berturut-turut', () => `${strong}zzzz`],
  ])('menolak tanpa %s', (msg, make) => {
    expect(passwordProblems(make()).join(', ')).toContain(msg);
  });

  it('menolak kata umum yang hanya ditambah angka/simbol, termasuk huruf besar di depan', () => {
    for (const w of COMMON_WORDS.filter((x) => x.length >= 6)) {
      expect(passwordProblems(`${cap(w)}${'2026'}!`)).toContain('bukan kata umum yang hanya ditambah angka/simbol');
    }
  });

  it('menolak yang hampir semuanya angka/simbol', () => {
    expect(passwordProblems(`Ab-${'90817263'}`)).toContain('bukan kata umum yang hanya ditambah angka/simbol');
  });

  it('huruf non-Latin dihitung sebagai huruf', () => {
    expect(passwordProblems(`Ölçü${strong.slice(0, 8)}-9`)).toEqual([]);
  });
});

describe('assertNotPersonal', () => {
  const user = { email: 'budi.santoso@contoh.com', name: 'Budi Santoso' };
  it('menolak yang memuat nama atau bagian email', () => {
    expect(() => assertNotPersonal(`${cap('santoso')}-${strong}`, user)).toThrow(BadRequestException);
    expect(() => assertNotPersonal(`${strong}BUDI`, user)).toThrow(BadRequestException);
  });
  it('potongan pendek (< 4 huruf) tidak dihitung', () => {
    expect(() => assertNotPersonal(strong, { email: 'al@contoh.com', name: 'Al' })).not.toThrow();
  });
});

describe('IsStrongPassword (DTO)', () => {
  it('pesan menyebut semua syarat yang belum terpenuhi', () => {
    const dto = plainToInstance(RegisterDto, { name: 'A', email: 'a@contoh.com', password: strong.toLowerCase().replace(/[^\p{L}\d]/gu, 'z') });
    const msg = validateSync(dto).flatMap((e) => Object.values(e.constraints ?? {})).join(' ');
    expect(msg).toContain('mengandung huruf besar');
    expect(msg).toContain('mengandung simbol');
  });
});
