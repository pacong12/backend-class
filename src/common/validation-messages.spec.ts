import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { RegisterDto } from '../auth/auth.dto.js';
import { BrandProfileDto } from '../content/brand.dto.js';
import { CheckoutDto } from '../payments/payments.dto.js';
import { testPassword } from '../test-utils/passwords.js';
import { validationMessages } from './validation-messages.js';

const check = <T extends object>(cls: new () => T, body: object) =>
  validationMessages(validateSync(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true }));

describe('pesan validasi berbahasa Indonesia', () => {
  it('pendaftaran: email, nama kosong, field tak dikenal; aturan password khusus dibiarkan', () => {
    const m = check(RegisterDto, { name: '', email: 'a@b', password: 'abc', hack: 1 });
    expect(m).toContain('Email harus alamat email yang valid.');
    expect(m).toContain('Nama minimal 1 karakter.');
    expect(m).toContain('Field "hack" tidak dikenal.');
    expect(m.find((x) => x.startsWith('Password harus'))).toMatch(/minimal 10 karakter/);
    expect(m.join(' ')).not.toMatch(/\b(must|should)\b/);
  });

  it('checkout: format & panjang', () => {
    const m = check(CheckoutDto, { productSlug: 'Bukan Slug!', planCode: 'dasar', buyerEmail: 'x@y.com', buyerName: 'x'.repeat(121), paymentMethod: 'qris' });
    expect(m).toEqual(expect.arrayContaining(['Format Kelas tidak valid.', 'Nama pembeli maksimal 120 karakter.', 'Format Metode bayar tidak valid.']));
  });

  it('objek bersarang & daftar: pesan khusus warna tetap, batas jumlah item diterjemahkan', () => {
    const m = check(BrandProfileDto, { colors: { accent: 'merah' }, impressions: ['a', 'b', 'c', 'd'], captionFont: 5 });
    expect(m).toEqual(expect.arrayContaining(['Warna aksen harus #RRGGBB.', 'Kesan maksimal berisi 3 item.', 'Font caption harus berupa teks.']));
  });

  it('data valid → tidak ada pesan', () => {
    expect(check(RegisterDto, { name: 'Budi', email: 'budi@contoh.com', password: testPassword() })).toEqual([]);
  });
});
