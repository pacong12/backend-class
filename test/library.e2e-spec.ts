import { cleanup, createCourse, createTestApp, createUser, email, enroll, login, slug, type TestApp } from './support/app.js';

let t: TestApp;
let course: Awaited<ReturnType<typeof createCourse>>;
let admin: Record<string, string>;
let member: Record<string, string>;
let memberId: string;
const RECIPE = '# Gaya edit: Uji Bersih\n\n## 2. Rasa gaya ini\n\nBersih dan terang.\n';

beforeAll(async () => {
  t = await createTestApp();
  course = await createCourse(t, 'perpustakaan');
  await createUser(t, 'admin-perpus', 'SUPERADMIN');
  admin = { Authorization: `Bearer ${(await login(t, email('admin-perpus'))).token}` };
  const u = await createUser(t, 'member-perpus');
  memberId = u.id;
  await enroll(t, u.id, course.product.id, 'dasar', 1);
  member = { Authorization: `Bearer ${(await login(t, email('member-perpus'))).token}` };

  // Admin mengisi perpustakaan lewat API
  const sheet = (await t.http().post(`/api/admin/products/${course.product.id}/style-sheets`).set(admin).send({ title: 'Gaya', isPublished: true }).expect(201)).body;
  await t.http().post(`/api/admin/style-sheets/${sheet.id}/entries`).set(admin).send({ name: 'Uji Bersih', tagline: 'Bersih dan terang.', group: 'Terang', suitedFor: 'tutorial', fileContent: RECIPE }).expect(201);
  await t.http().post(`/api/admin/style-sheets/${sheet.id}/entries`).set(admin).send({ name: 'Uji Pro', group: 'Gelap', minTier: 2, fileContent: '# Pro' }).expect(201);
  await t.http().post(`/api/admin/style-sheets/${sheet.id}/entries`).set(admin).send({ name: 'Tanpa File', revisionPrompt: 'Prompt khusus admin' }).expect(201);
  await t.http().post(`/api/admin/products/${course.product.id}/glossary`).set(admin)
    .send({ term: 'Cut', category: 'Dasar', definition: 'Potong langsung.', example: 'Pakai cut biasa.', lessonIds: [course.lessons.dasar.id], isPublished: true }).expect(201);
  await t.http().post(`/api/admin/products/${course.product.id}/glossary`).set(admin).send({ term: 'Ken Burns', category: 'Gerak', definition: 'Zoom pelan.', minTier: 2, isPublished: true }).expect(201);
  await t.http().post(`/api/admin/products/${course.product.id}/glossary`).set(admin).send({ term: 'Draf', category: 'Dasar', definition: 'Belum terbit.' }).expect(201);
  const cat = (await t.http().post(`/api/admin/products/${course.product.id}/prompt-categories`).set(admin).send({ name: 'Ide' }).expect(201)).body;
  await t.http().post(`/api/admin/prompt-categories/${cat.id}/prompts`).set(admin).send({ title: 'Ide 30 detik', content: 'Buat ide {topik}', isPublished: true }).expect(201);
});
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

describe('Perpustakaan per kelas', () => {
  it('detail kelas memuat jumlah fitur sesuai tier (tab kosong bisa disembunyikan)', async () => {
    const res = await t.http().get(`/api/courses/${slug('perpustakaan')}`).set(member).expect(200);
    expect(res.body.features).toEqual({ promptCount: 1, styleCount: 2, glossaryCount: 1, downloadCount: 0, checklistCount: 0, hasBrand: false });
  });

  it('gaya: field kartu, prompt revisi bawaan, tanpa isi file; unduh .md sesuai tier', async () => {
    const [sheet] = (await t.http().get(`/api/courses/${slug('perpustakaan')}/style-sheets`).set(member).expect(200)).body;
    expect(sheet.entries.map((e: { name: string }) => e.name)).toEqual(['Uji Bersih', 'Tanpa File']); // Uji Pro (tier 2) tersembunyi
    const [bersih, tanpa] = sheet.entries;
    expect(bersih).toMatchObject({ tagline: 'Bersih dan terang.', group: 'Terang', suitedFor: 'tutorial', hasFile: true, revisionPrompt: expect.stringContaining('uji-bersih.md') });
    expect(bersih).not.toHaveProperty('fileContent');
    expect(tanpa).toMatchObject({ hasFile: false, revisionPrompt: 'Prompt khusus admin' });

    const file = await t.http().get(`/api/style-entries/${bersih.id}/file`).set(member).expect(200);
    expect(file.headers['content-type']).toMatch(/^text\/markdown/);
    expect(file.headers['content-disposition']).toBe('attachment; filename="uji-bersih.md"');
    expect(file.text).toBe(RECIPE);
    await t.http().get(`/api/style-entries/${tanpa.id}/file`).set(member).expect(404);
    const pro = await t.prisma.styleEntry.findFirstOrThrow({ where: { name: 'Uji Pro' } });
    await t.http().get(`/api/style-entries/${pro.id}/file`).set(member).expect(403);
  });

  it('kamus: terbit & sesuai tier, dengan lesson rujukan; admin tidak bisa merujuk lesson kelas lain', async () => {
    const terms = (await t.http().get(`/api/courses/${slug('perpustakaan')}/glossary`).set(member).expect(200)).body;
    expect(terms).toEqual([
      expect.objectContaining({ term: 'Cut', category: 'Dasar', example: 'Pakai cut biasa.', lessons: [expect.objectContaining({ slug: 'dasar', module: { position: 1 }, position: 2 })] }),
    ]);
    const other = await createCourse(t, 'perpustakaan-lain');
    await t.http().post(`/api/admin/products/${course.product.id}/glossary`).set(admin)
      .send({ term: 'Salah', category: 'Dasar', definition: 'x', lessonIds: [other.lessons.dasar.id] }).expect(400);
  });

  it('prompt favorit: toggle, set & hapus idempoten, tampil di daftar prompt', async () => {
    const list = async () => (await t.http().get(`/api/courses/${slug('perpustakaan')}/prompts`).set(member).expect(200)).body[0].prompts[0];
    const p = await list();
    expect(p.favorite).toBe(false);
    expect((await t.http().post(`/api/prompts/${p.id}/favorite`).set(member).expect(200)).body).toEqual({ favorite: true });
    expect((await list()).favorite).toBe(true);
    expect((await t.http().put(`/api/prompts/${p.id}/favorite`).set(member).expect(200)).body).toEqual({ favorite: true });
    expect((await t.http().delete(`/api/prompts/${p.id}/favorite`).set(member).expect(200)).body).toEqual({ favorite: false });
    expect((await t.http().delete(`/api/prompts/${p.id}/favorite`).set(member).expect(200)).body).toEqual({ favorite: false });
  });

  it('profil brand: 404 bila kelas tidak punya form; simpan, rapikan, validasi; masuk ekspor data', async () => {
    const path = `/api/courses/${slug('perpustakaan')}/brand`;
    await t.http().get(path).set(member).expect(404);
    await t.http().patch(`/api/admin/products/${course.product.id}`).set(admin).send({ brandProfileEnabled: true }).expect(200);
    expect((await t.http().get(path).set(member).expect(200)).body).toEqual({ data: null, updatedAt: null });

    const body = { brandName: '  Kopi Senja ', sells: 'kopi susu', impressions: ['hangat', ' ', 'santai'], colors: { caption: '#ffffff', accent: '#F0609A' },
      transitions: ['Whip', 'Whip', 'Zoom potong'], sfx: ['Pop'], music: 'Pelan (lo-fi)', closingCta: 'Cek link di bio', avoid: '' };
    const saved = (await t.http().put(path).set(member).send(body).expect(200)).body;
    expect(saved.data).toEqual({ brandName: 'Kopi Senja', sells: 'kopi susu', impressions: ['hangat', 'santai'], colors: { caption: '#FFFFFF', accent: '#F0609A' },
      transitions: ['Whip', 'Zoom potong'], sfx: ['Pop'], music: 'Pelan (lo-fi)', closingCta: 'Cek link di bio' });

    await t.http().put(path).set(member).send({ colors: { accent: 'merah' } }).expect(400);
    await t.http().put(path).set(member).send({ impressions: ['a', 'b', 'c', 'd'] }).expect(400);
    await t.http().put(path).set(member).send({ hack: true }).expect(400); // field di luar skema ditolak

    const exp = (await t.http().get('/api/auth/me/data').set(member).expect(200)).body;
    expect(exp.brandProfiles).toEqual([expect.objectContaining({ product: { slug: slug('perpustakaan'), title: 'Kelas perpustakaan' }, data: saved.data })]);
    const features = (await t.http().get(`/api/courses/${slug('perpustakaan')}`).set(member).expect(200)).body.features;
    expect(features.hasBrand).toBe(true);
  });

  it('reset progres: lesson & checklist kelas ini dihapus; profil brand & favorit tetap', async () => {
    const item = await t.prisma.checklistItem.create({ data: { productId: course.product.id, label: 'Coba', position: 1 } });
    await t.http().put(`/api/lessons/${course.lessons.preview.id}/progress`).set(member).send({ completed: true }).expect(200);
    await t.http().post(`/api/checklist/${item.id}/toggle`).set(member).expect(200);
    await t.http().post(`/api/courses/${slug('perpustakaan')}/progress/reset`).set(member).expect(204);
    expect(await t.prisma.lessonProgress.count({ where: { userId: memberId } })).toBe(0);
    expect(await t.prisma.checklistProgress.count({ where: { userId: memberId } })).toBe(0);
    expect(await t.prisma.brandProfile.count({ where: { userId: memberId } })).toBe(1);
  });

  it('tanpa akses kelas → 403', async () => {
    await createUser(t, 'bukan-member-perpus');
    const h = { Authorization: `Bearer ${(await login(t, email('bukan-member-perpus'))).token}` };
    await t.http().get(`/api/courses/${slug('perpustakaan')}/glossary`).set(h).expect(403);
    await t.http().put(`/api/courses/${slug('perpustakaan')}/brand`).set(h).send({ brandName: 'x' }).expect(403);
  });
});
