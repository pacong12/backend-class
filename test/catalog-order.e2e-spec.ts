import { cleanup, createCourse, createTestApp, createUser, email, login, slug, type TestApp } from './support/app.js';

let t: TestApp;
beforeAll(async () => (t = await createTestApp()));
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

describe('Urutan kelas di katalog', () => {
  it('urutan yang diatur admin terlihat di katalog publik', async () => {
    await createCourse(t, 'pertama');
    await createCourse(t, 'kedua');
    await createUser(t, 'admin-urut', 'SUPERADMIN');
    const auth = { Authorization: `Bearer ${(await login(t, email('admin-urut'))).token}` };
    const mine = (list: { slug: string }[]) => list.map((c) => c.slug).filter((s) => s === slug('pertama') || s === slug('kedua'));

    expect(mine((await t.http().get('/api/catalog').expect(200)).body)).toEqual([slug('pertama'), slug('kedua')]);

    const all: { id: string; slug: string }[] = (await t.http().get('/api/admin/products').set(auth).expect(200)).body;
    const ids = all.map((p) => p.id);
    const swapped = [...ids].sort((a, b) => {
      const rank = (id: string) => (all.find((p) => p.id === id)!.slug === slug('kedua') ? 0 : 1);
      return rank(a) - rank(b);
    });
    await t.http().put('/api/admin/products/order').set(auth).send({ ids: swapped }).expect(200);
    expect(mine((await t.http().get('/api/catalog').expect(200)).body)).toEqual([slug('kedua'), slug('pertama')]);

    await t.http().put('/api/admin/products/order').set(auth).send({ ids: ids.slice(1) }).expect(400); // daftar tidak lengkap
  });
});
