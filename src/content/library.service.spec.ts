import { parseStyleRecipe } from '../../prisma/style-recipes.js';
import { defaultRevisionPrompt } from './library.service.js';

describe('resep gaya', () => {
  const md = [
    '# Gaya edit: Brand Pop', '', '## 1. Cara memakai', '', '- aturan', '',
    '## 2. Rasa gaya ini', '', 'Contoh rasa, sangat **singkat**: rincian contoh di sini.', '',
    'Kesan yang harus sampai ke penonton: "kesan contoh".', '', '## 3. Warna', '',
  ].join('\n');

  it('nama, tagline (dipotong di titik dua), deskripsi, kesan, dan grup dari nama file', () => {
    expect(parseStyleRecipe('brand-pop', md)).toMatchObject({
      name: 'Brand Pop', tagline: 'Contoh rasa, sangat singkat.', description: 'Rincian contoh di sini.',
      suitedFor: 'kesan contoh', group: 'Berani', tags: ['berani'], fileContent: md,
    });
  });

  it('bukan file resep (tanpa judul "Gaya edit:") dilewati', () => {
    expect(parseStyleRecipe('catatan', '# Catatan\n\nbebas')).toBeNull();
  });

  it('prompt revisi bawaan menyebut nama file gaya', () => {
    expect(defaultRevisionPrompt('Clean Pastel')).toBe('Revisi video ini pakai gaya Clean Pastel. Baca file clean-pastel.md sampai habis, lalu ikuti semua aturannya.');
  });
});
