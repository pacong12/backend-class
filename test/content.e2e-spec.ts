import { cleanup, createCourse, createTestApp, createUser, email, enroll, login, slug, TAG, type TestApp } from './support/app.js';

let t: TestApp;
let course: Awaited<ReturnType<typeof createCourse>>;
let member: string; // token member paket dasar
let outsider: string; // token user yang belum membeli
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  t = await createTestApp();
  course = await createCourse(t, 'akses');
  const m = await createUser(t, 'member');
  await enroll(t, m.id, course.product.id, 'dasar', 1);
  await createUser(t, 'luar');
  member = (await login(t, email('member'))).token;
  outsider = (await login(t, email('luar'))).token;
});
afterAll(async () => {
  await cleanup(t);
  await t.close();
});

describe('Akses kelas member', () => {
  it('belum membeli: kelas 403, semua lesson 403 termasuk preview (trailer lewat katalog publik)', async () => {
    await t.http().get(`/api/courses/${slug('akses')}`).set(auth(outsider)).expect(403);
    await t.http().get(`/api/lessons/${course.lessons.dasar.id}`).set(auth(outsider)).expect(403);
    await t.http().get(`/api/lessons/${course.lessons.preview.id}`).set(auth(outsider)).expect(403);
  });

  it('paket dasar: draf tidak terlihat, lesson paket Pro & lesson berprasyarat terkunci', async () => {
    const res = await t.http().get(`/api/courses/${slug('akses')}`).set(auth(member)).expect(200);
    const lessons = Object.fromEntries(res.body.modules.flatMap((m: any) => m.lessons.map((l: any) => [l.slug, l.locked])));
    expect(lessons).toEqual({ preview: false, dasar: false, lanjut: true, pro: true });
    await t.http().get(`/api/lessons/${course.lessons.draf.id}`).set(auth(member)).expect(404);
    await t.http().get(`/api/lessons/${course.lessons.pro.id}`).set(auth(member)).expect(403);
  });

  it('lesson berprasyarat terbuka setelah prasyaratnya selesai', async () => {
    await t.http().get(`/api/lessons/${course.lessons.lanjut.id}`).set(auth(member)).expect(403);
    await t.http().put(`/api/lessons/${course.lessons.dasar.id}/progress`).set(auth(member)).send({ completed: true, lastPositionSec: 30 }).expect(200);
    await t.http().get(`/api/lessons/${course.lessons.lanjut.id}`).set(auth(member)).expect(200);
  });

  it('progres tidak bisa dicatat untuk lesson di luar tier', async () => {
    await t.http().put(`/api/lessons/${course.lessons.pro.id}/progress`).set(auth(member)).send({ completed: true }).expect(403);
  });

  it('daftar kelas member hanya berisi kelas yang dibeli', async () => {
    const mine = await t.http().get('/api/courses').set(auth(member)).expect(200);
    expect(mine.body.map((c: any) => c.slug)).toContain(slug('akses'));
    const theirs = await t.http().get('/api/courses').set(auth(outsider)).expect(200);
    expect(theirs.body.map((c: any) => c.slug)).not.toContain(slug('akses'));
  });

  it('respons berisi data pribadi/berbayar tidak boleh di-cache', async () => {
    const res = await t.http().get(`/api/lessons/${course.lessons.dasar.id}`).set(auth(member)).expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });
});

describe('Katalog publik', () => {
  it('tanpa login; isi materi tidak bocor; id lesson hanya untuk preview', async () => {
    const res = await t.http().get(`/api/catalog/${slug('akses')}`).expect(200);
    expect(JSON.stringify(res.body)).not.toContain(`RAHASIA-${TAG}`);
    expect(JSON.stringify(res.body)).not.toContain(course.product.id);
    const lessons = res.body.curriculum.flatMap((m: any) => m.lessons);
    expect(lessons.map((l: any) => l.title)).not.toContain('draf');
    expect(lessons.filter((l: any) => l.previewLessonId).map((l: any) => l.previewLessonId)).toEqual([course.lessons.preview.id]);
  });

  it('boleh di-cache publik 60 detik; error tidak di-cache; ETag → 304', async () => {
    const ok = await t.http().get(`/api/catalog/${slug('akses')}`).expect(200);
    expect(ok.headers['cache-control']).toBe('public, max-age=60, stale-while-revalidate=300');
    await t.http().get(`/api/catalog/${slug('akses')}`).set('If-None-Match', ok.headers.etag).expect(304);
    const missing = await t.http().get(`/api/catalog/${slug('tidak-ada')}`).expect(404);
    expect(missing.headers['cache-control']).toBe('private, no-store');
  });

  it('cek harga dengan kupon, tanpa membuat order', async () => {
    await t.prisma.coupon.create({ data: { code: `${TAG.toUpperCase()}25`, type: 'PERCENT', value: 25, productId: course.product.id } });
    const q = await t.http().post('/api/checkout/quote').send({ productSlug: slug('akses'), planCode: 'pro', couponCode: `${TAG}25` }).expect(200);
    expect(q.body).toMatchObject({ subtotal: 250_000, discount: 62_500, total: 187_500 });
    expect(await t.prisma.order.count({ where: { items: { some: { productId: course.product.id } } } })).toBe(0);
  });
});
