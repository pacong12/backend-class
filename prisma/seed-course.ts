import 'dotenv/config';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { r2Configured, uploadToR2 } from './seed-r2.js';

const directory = process.argv[2];
if (!directory) throw new Error('Pemakaian: npm run seed:course -- <folder-data>');
const read = async (name: string) => JSON.parse(await readFile(resolve(directory, `${name}.json`), 'utf8'));
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

try {
  const curriculum = await read('kurikulum');
  const prompts = await read('prompt');
  const checklist = await read('checklist');
  const glossary = await read('kamus');
  const styles = await read('gaya');
  const downloads = await read('unduhan');
  const productData = curriculum.product;
  const existing = await db.product.findUnique({ where: { slug: productData.slug }, select: { id: true, isPublished: true } });
  const published = existing?.isPublished ?? productData.isPublished;
  if (existing) {
    const [enrollments, orders] = await Promise.all([
      db.enrollment.count({ where: { productId: existing.id } }),
      db.orderItem.count({ where: { productId: existing.id } }),
    ]);
    if (enrollments || orders) {
      throw new Error('Kelas sudah punya member atau riwayat pesanan. Kurikulum lama tidak boleh dihapus otomatis.');
    }
  }
  if (downloads.length && !r2Configured()) throw new Error('R2_BUCKET belum dikonfigurasi. Unduhan memerlukan file di R2.');
  const uploaded = new Map<string, { key: string; size: number; mime: string }>();
  for (const group of downloads) {
    for (const item of group.downloads) {
      const body = await readFile(resolve(directory, '../unduhan', item.file));
      const key = `${productData.slug}/${item.file}`;
      await uploadToR2(key, item.mime, body);
      uploaded.set(item.file, { key, size: body.length, mime: item.mime });
    }
  }

  // Thumbnail gaya edit (../thumbnail/<file>, dibuat oleh data/thumbnail.mjs) → R2
  const previews = new Map<string, { key: string; size: number }>();
  // Video hasil gaya (../video-gaya/<file>, dibuat di luar repo); yang belum ada dilewati
  const videos = new Map<string, { key: string; size: number }>();
  for (const sheet of styles) {
    for (const entry of sheet.entries) {
      if (!entry.video || videos.has(entry.video)) continue;
      const path = resolve(directory, '../video-gaya', entry.video);
      if (!existsSync(path)) {
        console.warn(`Video gaya dilewati (belum ada): ${entry.video}`);
        continue;
      }
      const body = await readFile(path);
      const key = `${productData.slug}/video-gaya/${entry.video}`;
      await uploadToR2(key, 'video/mp4', body);
      videos.set(entry.video, { key, size: body.length });
    }
  }
  for (const sheet of styles) {
    for (const entry of sheet.entries) {
      if (!entry.preview || previews.has(entry.preview)) continue;
      const body = await readFile(resolve(directory, '../thumbnail', entry.preview));
      const key = `${productData.slug}/thumbnail/${entry.preview}`;
      await uploadToR2(key, 'image/png', body);
      previews.set(entry.preview, { key, size: body.length });
    }
  }

  await db.$transaction(async (tx) => {
    const product = await tx.product.upsert({
      where: { slug: productData.slug },
      create: { slug: productData.slug, title: productData.title, description: productData.description, compareAtPrice: productData.compareAtPrice, brandProfileEnabled: productData.brandProfileEnabled, isPublished: published },
      update: { title: productData.title, description: productData.description, compareAtPrice: productData.compareAtPrice, brandProfileEnabled: productData.brandProfileEnabled, isPublished: published },
    });
    const [enrollmentCount, orderCount] = await Promise.all([
      tx.enrollment.count({ where: { productId: product.id } }),
      tx.orderItem.count({ where: { productId: product.id } }),
    ]);
    if (enrollmentCount || orderCount) {
      throw new Error('Kelas sudah punya member atau riwayat pesanan. Kurikulum lama tidak boleh dihapus otomatis.');
    }
    for (const plan of productData.plans) {
      await tx.productPlan.upsert({ where: { productId_code: { productId: product.id, code: plan.code } }, create: { ...plan, productId: product.id }, update: { name: plan.name, tier: plan.tier, price: plan.price } });
    }
    const lessonIds = new Map<string, string>();
    for (const moduleData of curriculum.modules) {
      const module = await tx.module.upsert({
        where: { productId_position: { productId: product.id, position: moduleData.position } },
        create: { productId: product.id, position: moduleData.position, title: moduleData.title, summary: moduleData.summary, minTier: moduleData.minTier, isPublished: moduleData.isPublished },
        update: { title: moduleData.title, summary: moduleData.summary, minTier: moduleData.minTier, isPublished: moduleData.isPublished },
      });
      // Kosongkan posisi lama dahulu agar pertukaran urutan tidak melanggar
      // unique(moduleId, position). ID dan progres pelajaran tetap terjaga.
      const oldLessons = await tx.lesson.findMany({
        where: { moduleId: module.id },
        select: { id: true, slug: true, position: true },
        orderBy: { position: 'asc' },
      });
      const lowestPosition = Math.min(0, ...oldLessons.map((item) => item.position));
      for (const [index, oldLesson] of oldLessons.entries()) {
        await tx.lesson.update({
          where: { id: oldLesson.id },
          data: { position: lowestPosition - oldLessons.length + index },
        });
      }
      for (const lessonData of moduleData.lessons) {
        const lesson = await tx.lesson.upsert({
          where: { moduleId_slug: { moduleId: module.id, slug: lessonData.slug } },
          create: { moduleId: module.id, slug: lessonData.slug, position: lessonData.position, title: lessonData.title, summary: lessonData.summary, type: lessonData.type, durationSec: lessonData.durationSec, minTier: lessonData.minTier, isPreview: lessonData.isPreview, isPublished: lessonData.isPublished },
          update: { position: lessonData.position, title: lessonData.title, summary: lessonData.summary, type: lessonData.type, durationSec: lessonData.durationSec, minTier: lessonData.minTier, isPreview: lessonData.isPreview, isPublished: lessonData.isPublished },
        });
        lessonIds.set(lessonData.slug, lesson.id);
        await tx.lessonBlock.deleteMany({ where: { lessonId: lesson.id } });
        await tx.lessonBlock.createMany({ data: lessonData.blocks.map((block: any) => ({ lessonId: lesson.id, position: block.position, type: block.type, content: block.content })) });
        await tx.lessonResource.deleteMany({ where: { lessonId: lesson.id } });
        if (lessonData.resources.length) await tx.lessonResource.createMany({ data: lessonData.resources.map((resource: any) => ({ lessonId: lesson.id, position: resource.position, title: resource.title, url: resource.url, type: resource.type })) });
      }
      const currentSlugs = moduleData.lessons.map((item: { slug: string }) => item.slug);
      await tx.lesson.deleteMany({
        where: { moduleId: module.id, slug: { notIn: currentSlugs } },
      });
    }
    await tx.module.deleteMany({
      where: { productId: product.id, position: { gt: curriculum.modules.length } },
    });
    for (const categoryData of prompts) {
      const category = await tx.promptCategory.upsert({ where: { productId_position: { productId: product.id, position: categoryData.position } }, create: { productId: product.id, position: categoryData.position, name: categoryData.name }, update: { name: categoryData.name } });
      const oldPrompts = await tx.prompt.findMany({ where: { categoryId: category.id }, orderBy: { position: 'asc' } });
      for (const item of categoryData.prompts) {
        const data = { categoryId: category.id, position: item.position, title: item.title, content: item.content, tags: item.tags, minTier: item.minTier, isPublished: item.isPublished, lessonId: item.lesson ? lessonIds.get(item.lesson) : null };
        const old = oldPrompts.find((row) => row.position === item.position);
        if (old) await tx.prompt.update({ where: { id: old.id }, data });
        else await tx.prompt.create({ data });
      }
      await tx.prompt.deleteMany({
        where: { categoryId: category.id, position: { gt: categoryData.prompts.length } },
      });
    }
    await tx.promptCategory.deleteMany({
      where: { productId: product.id, position: { gt: prompts.length } },
    });
    const oldChecklist = await tx.checklistItem.findMany({ where: { productId: product.id } });
    for (const item of checklist) {
      const data = { productId: product.id, position: item.position, label: item.label, lessonId: lessonIds.get(item.lesson) ?? null };
      const old = oldChecklist.find((row) => row.position === item.position);
      if (old) await tx.checklistItem.update({ where: { id: old.id }, data });
      else await tx.checklistItem.create({ data });
    }
    await tx.checklistItem.deleteMany({
      where: { productId: product.id, position: { gt: checklist.length } },
    });
    for (const item of glossary) {
      const data = { category: item.category, definition: item.definition, example: item.example, lessonIds: item.lessons.map((slug: string) => lessonIds.get(slug)).filter(Boolean), position: item.position, minTier: item.minTier, isPublished: item.isPublished };
      await tx.glossaryTerm.upsert({ where: { productId_term: { productId: product.id, term: item.term } }, create: { ...data, productId: product.id, term: item.term }, update: data });
    }
    await tx.glossaryTerm.deleteMany({
      where: { productId: product.id, term: { notIn: glossary.map((item: { term: string }) => item.term) } },
    });
    for (const sheetData of styles) {
      const sheet = await tx.styleSheet.upsert({
        where: { productId_position: { productId: product.id, position: sheetData.position } },
        create: { productId: product.id, position: sheetData.position, title: sheetData.title, description: sheetData.description, isPublished: sheetData.isPublished },
        update: { title: sheetData.title, description: sheetData.description, isPublished: sheetData.isPublished },
      });
      const oldEntries = await tx.styleEntry.findMany({ where: { sheetId: sheet.id } });
      for (const item of sheetData.entries) {
        const preview = item.preview ? previews.get(item.preview)! : null;
        let previewAsset = preview ? await tx.mediaAsset.findFirst({ where: { provider: 'R2', ref: preview.key } }) : null;
        if (preview && !previewAsset) {
          previewAsset = await tx.mediaAsset.create({ data: { kind: 'IMAGE', provider: 'R2', ref: preview.key, filename: item.preview, mimeType: 'image/png', sizeBytes: BigInt(preview.size) } });
        }
        const video = item.video ? videos.get(item.video) : undefined;
        let videoAsset = video ? await tx.mediaAsset.findFirst({ where: { provider: 'R2', ref: video.key } }) : null;
        if (video && !videoAsset) {
          videoAsset = await tx.mediaAsset.create({ data: { kind: 'VIDEO', provider: 'R2', ref: video.key, filename: item.video, mimeType: 'video/mp4', sizeBytes: BigInt(video.size) } });
        }
        const data = { sheetId: sheet.id, position: item.position, name: item.name, tagline: item.tagline, description: item.description, suitedFor: item.suitedFor, group: item.group, promptText: item.promptText, revisionPrompt: item.revisionPrompt, fileContent: item.fileContent, tags: item.tags, minTier: item.minTier, settings: item.settings, previewAssetId: previewAsset?.id ?? null, videoAssetId: videoAsset?.id ?? null };
        const old = oldEntries.find((entry) => entry.position === item.position);
        if (old) await tx.styleEntry.update({ where: { id: old.id }, data });
        else await tx.styleEntry.create({ data });
      }
      await tx.styleEntry.deleteMany({ where: { sheetId: sheet.id, position: { gt: sheetData.entries.length } } });
    }
    await tx.styleSheet.deleteMany({ where: { productId: product.id, position: { gt: styles.length } } });
    for (const groupData of downloads) {
      const group = await tx.downloadGroup.upsert({
        where: { productId_position: { productId: product.id, position: groupData.position } },
        create: { productId: product.id, position: groupData.position, name: groupData.name },
        update: { name: groupData.name },
      });
      const oldDownloads = await tx.download.findMany({ where: { groupId: group.id } });
      for (const item of groupData.downloads) {
        const file = uploaded.get(item.file)!;
        let asset = await tx.mediaAsset.findFirst({ where: { provider: 'R2', ref: file.key } });
        if (!asset) asset = await tx.mediaAsset.create({ data: { kind: 'FILE', provider: 'R2', ref: file.key, filename: item.file, mimeType: file.mime, sizeBytes: BigInt(file.size) } });
        const data = { groupId: group.id, assetId: asset.id, position: item.position, title: item.title, description: item.description, minTier: item.minTier, isPublished: item.isPublished };
        const old = oldDownloads.find((download) => download.position === item.position);
        if (old) await tx.download.update({ where: { id: old.id }, data });
        else await tx.download.create({ data });
      }
      await tx.download.deleteMany({ where: { groupId: group.id, position: { gt: groupData.downloads.length } } });
    }
    await tx.downloadGroup.deleteMany({ where: { productId: product.id, position: { gt: downloads.length } } });
    const [moduleCount, lessonCount] = await Promise.all([
      tx.module.count({ where: { productId: product.id } }),
      tx.lesson.count({ where: { module: { productId: product.id } } }),
    ]);
    console.log(`Kelas ${product.slug} (${product.isPublished ? 'terbit' : 'draf'}): ${moduleCount} modul, ${lessonCount} pelajaran di database.`);
  }, { timeout: 120000 });
} finally {
  await db.$disconnect();
}
