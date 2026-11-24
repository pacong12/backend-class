import { cleanup, createCourse, createTestApp, createUser, email, login, slug, type TestApp } from './support/app.js';

let t: TestApp;
let course: Awaited<ReturnType<typeof createCourse>>;
let admin: Record<string, string>;
/** Media yang dibuat tes ini; dihapus di afterAll walau tes gagal */
const created: string[] = [];
beforeAll(async () => {
  t = await createTestApp();
  course = await createCourse(t, 'thumbnail');
  await createUser(t, 'admin-thumb', 'SUPERADMIN');
  admin = { Authorization: `Bearer ${(await login(t, email('admin-thumb'))).token}` };
});
afterAll(async () => {
  await t.prisma.lesson.updateMany({ where: { module: { productId: course.product.id } }, data: { thumbnailAssetId: null, videoAssetId: null } });
  await t.prisma.mediaAsset.deleteMany({ where: { id: { in: created } } });
  await cleanup(t);
  await t.close();
});

const media = async (kind: 'IMAGE' | 'VIDEO' | 'FILE', provider: string, name: string, extra: Record<string, unknown> = {}) => {
  const m = await t.prisma.mediaAsset.create({ data: { kind, provider: provider as never, ref: provider === 'YOUTUBE' ? 'dQw4w9WgXcQ' : `image/thumb-${slug('x')}-${name}`, ...extra } });
  created.push(m.id);
  return m;
};
const patch = (id: string, body: object) => t.http().patch(`/api/admin/lessons/${id}`).set(admin).send(body);

describe('Thumbnail lesson dari admin', () => {
  it('gambar & video teaser pendek diterima; tampil di silabus publik sebagai thumbnail', async () => {
    const img = await media('IMAGE', 'CLOUDFLARE', 'a', { ref: `https://cdn.test/thumb-${slug('x')}-a.gif`, mimeType: 'image/gif' });
    const teaser = await media('VIDEO', 'CLOUDFLARE', 'b', { ref: `https://cdn.test/thumb-${slug('x')}-b.mp4`, mimeType: 'video/mp4', durationSec: 8 });
    await patch(course.lessons.dasar.id, { thumbnailAssetId: img.id }).expect(200);
    await patch(course.lessons.pro.id, { thumbnailAssetId: teaser.id }).expect(200);

    const cat = (await t.http().get(`/api/catalog/${slug('thumbnail')}`).expect(200)).body;
    const lessons = cat.curriculum.flatMap((m: { lessons: object[] }) => m.lessons);
    expect(lessons).toContainEqual(expect.objectContaining({ title: 'dasar', thumbnailUrl: img.ref, thumbnail: { kind: 'IMAGE', url: img.ref, mimeType: 'image/gif' } }));
    expect(lessons).toContainEqual(expect.objectContaining({ title: 'pro', thumbnailUrl: null, thumbnail: { kind: 'VIDEO', url: teaser.ref, mimeType: 'video/mp4' } }));
    await patch(course.lessons.pro.id, { thumbnailAssetId: null }).expect(200);
  });

  it('ditolak: video lesson itu sendiri, embed YouTube, terlalu panjang, bukan gambar/video', async () => {
    const lessonVideo = await media('VIDEO', 'CLOUDFLARE', 'c', { ref: `https://cdn.test/thumb-${slug('x')}-c.mp4` });
    await patch(course.lessons.lanjut.id, { videoAssetId: lessonVideo.id }).expect(200);
    await patch(course.lessons.lanjut.id, { thumbnailAssetId: lessonVideo.id }).expect(400); // video berbayar bocor lewat silabus
    await patch(course.lessons.lanjut.id, { thumbnailAssetId: (await media('VIDEO', 'YOUTUBE', 'd')).id }).expect(400);
    await patch(course.lessons.lanjut.id, { thumbnailAssetId: (await media('VIDEO', 'CLOUDFLARE', 'e', { ref: `https://cdn.test/thumb-${slug('x')}-e.mp4`, durationSec: 120 })).id }).expect(400);
    await patch(course.lessons.lanjut.id, { thumbnailAssetId: (await media('FILE', 'CLOUDFLARE', 'f', { ref: `https://cdn.test/thumb-${slug('x')}-f.zip` })).id }).expect(400);
  });
});
