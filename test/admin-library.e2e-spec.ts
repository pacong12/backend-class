import { cleanup, createCourse, createTestApp, createUser, email, login, type TestApp } from './support/app.js';

let t: TestApp;
let course: Awaited<ReturnType<typeof createCourse>>;
let admin: Record<string, string>;
/** Media yang dibuat tes ini; dihapus di afterAll walau tes gagal */
const created: string[] = [];
beforeAll(async () => {
  t = await createTestApp();
  course = await createCourse(t, 'admin-perpus');
  await createUser(t, 'admin-lib', 'SUPERADMIN');
  admin = { Authorization: `Bearer ${(await login(t, email('admin-lib'))).token}` };
});
afterAll(async () => {
  await t.prisma.download.deleteMany({ where: { assetId: { in: created } } });
  await t.prisma.mediaAsset.deleteMany({ where: { id: { in: created } } });
  await cleanup(t);
  await t.close();
});

const post = (path: string, body: object) => t.http().post(`/api/admin${path}`).set(admin).send(body).expect(201).then((r) => r.body);

describe('Admin: daftar & urutan perpustakaan kelas', () => {
  it('prompt: draf & tier tinggi ikut; urutan kategori dan prompt bisa diatur', async () => {
    const pid = course.product.id;
    const c1 = await post(`/products/${pid}/prompt-categories`, { name: 'Ide' });
    const c2 = await post(`/products/${pid}/prompt-categories`, { name: 'Edit' });
    const p1 = await post(`/prompt-categories/${c1.id}/prompts`, { title: 'Draf', content: 'x' });
    const p2 = await post(`/prompt-categories/${c1.id}/prompts`, { title: 'Pro', content: 'y', minTier: 2, isPublished: true });
    let list = (await t.http().get(`/api/admin/products/${pid}/prompt-categories`).set(admin).expect(200)).body;
    expect(list.map((c: { name: string }) => c.name)).toEqual(['Ide', 'Edit']);
    expect(list[0].prompts).toEqual([
      expect.objectContaining({ title: 'Draf', isPublished: false, minTier: 1, position: 1 }),
      expect.objectContaining({ title: 'Pro', isPublished: true, minTier: 2, position: 2 }),
    ]);
    await t.http().put(`/api/admin/products/${pid}/prompt-categories/order`).set(admin).send({ ids: [c2.id, c1.id] }).expect(200);
    await t.http().put(`/api/admin/prompt-categories/${c1.id}/prompts/order`).set(admin).send({ ids: [p2.id, p1.id] }).expect(200);
    await t.http().put(`/api/admin/prompt-categories/${c1.id}/prompts/order`).set(admin).send({ ids: [p2.id] }).expect(400); // tidak lengkap
    list = (await t.http().get(`/api/admin/products/${pid}/prompt-categories`).set(admin).expect(200)).body;
    expect(list.map((c: { name: string }) => c.name)).toEqual(['Edit', 'Ide']);
    expect(list[1].prompts.map((p: { title: string }) => p.title)).toEqual(['Pro', 'Draf']);
  });

  it('gaya: entri dengan revisionPrompt mentah & ukuran file tanpa isinya; isi .md lewat endpoint terpisah', async () => {
    const pid = course.product.id;
    const sheet = await post(`/products/${pid}/style-sheets`, { title: 'Gaya' });
    const md = '# Gaya edit: Uji\n\nIsi ✓';
    const e1 = await post(`/style-sheets/${sheet.id}/entries`, { name: 'Uji', fileContent: md });
    const e2 = await post(`/style-sheets/${sheet.id}/entries`, { name: 'Tanpa file', minTier: 2 });
    const [s] = (await t.http().get(`/api/admin/products/${pid}/style-sheets`).set(admin).expect(200)).body;
    expect(s).toMatchObject({ title: 'Gaya', isPublished: false });
    expect(s.entries[0]).toMatchObject({ name: 'Uji', revisionPrompt: null, hasFile: true, fileSize: Buffer.byteLength(md) });
    expect(s.entries[0]).not.toHaveProperty('fileContent');
    expect(s.entries[1]).toMatchObject({ name: 'Tanpa file', hasFile: false, fileSize: null, minTier: 2 });
    const file = await t.http().get(`/api/admin/style-entries/${e1.id}/file`).set(admin).expect(200);
    expect(file.headers['content-type']).toMatch(/^text\/markdown/);
    expect(file.text).toBe(md);
    await t.http().get(`/api/admin/style-entries/${e2.id}/file`).set(admin).expect(404);
    await t.http().put(`/api/admin/style-sheets/${sheet.id}/entries/order`).set(admin).send({ ids: [e2.id, e1.id] }).expect(200);
    const [after] = (await t.http().get(`/api/admin/products/${pid}/style-sheets`).set(admin).expect(200)).body;
    expect(after.entries.map((e: { name: string }) => e.name)).toEqual(['Tanpa file', 'Uji']);
  });

  it('unduhan & checklist: daftar lengkap dan urutan', async () => {
    const pid = course.product.id;
    const asset = await t.prisma.mediaAsset.create({ data: { kind: 'FILE', provider: 'CLOUDFLARE', ref: `https://cdn.test/${pid}.zip`, filename: 'a.zip', sizeBytes: 10n } });
    created.push(asset.id);
    const g = await post(`/products/${pid}/download-groups`, { name: 'Aset' });
    const d1 = await post(`/download-groups/${g.id}/downloads`, { title: 'Satu', assetId: asset.id });
    const d2 = await post(`/download-groups/${g.id}/downloads`, { title: 'Dua', assetId: asset.id, minTier: 2 });
    const [grp] = (await t.http().get(`/api/admin/products/${pid}/download-groups`).set(admin).expect(200)).body;
    expect(grp.downloads[0]).toMatchObject({ title: 'Satu', isPublished: false, asset: { filename: 'a.zip', sizeBytes: 10 } });
    await t.http().put(`/api/admin/download-groups/${g.id}/downloads/order`).set(admin).send({ ids: [d2.id, d1.id] }).expect(200);

    const k1 = await post(`/products/${pid}/checklist`, { label: 'A' });
    const k2 = await post(`/products/${pid}/checklist`, { label: 'B' });
    await t.http().put(`/api/admin/products/${pid}/checklist/order`).set(admin).send({ ids: [k2.id, k1.id] }).expect(200);
    const items = (await t.http().get(`/api/admin/products/${pid}/checklist`).set(admin).expect(200)).body;
    expect(items.map((i: { label: string }) => i.label)).toEqual(['B', 'A']);
  });

  it('hanya SUPERADMIN', async () => {
    await createUser(t, 'bukan-admin-lib');
    const h = { Authorization: `Bearer ${(await login(t, email('bukan-admin-lib'))).token}` };
    await t.http().get(`/api/admin/products/${course.product.id}/prompt-categories`).set(h).expect(403);
  });
});
