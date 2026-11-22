import { BadRequestException, ValidationPipe, type Type } from '@nestjs/common';
import * as D from './admin.dto.js';

// Pipe yang sama dengan main.ts
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const validate = (metatype: Type, value: unknown) => pipe.transform(value, { type: 'body', metatype });
const rejects = async (metatype: Type, value: unknown) => {
  await expect(validate(metatype, value)).rejects.toBeInstanceOf(BadRequestException);
};

describe('DTO admin', () => {
  describe('CreateProductDto', () => {
    it('menerima data valid', async () => {
      await expect(validate(D.CreateProductDto, { slug: 'kelas-ngedit-ai', title: 'Kelas', price: 150000 })).resolves.toBeInstanceOf(D.CreateProductDto);
    });

    it.each(['Kelas Ngedit', 'kelas_ngedit', '-kelas', 'kelas-', 'kelas--ai', 'KELAS', ''])('menolak slug "%s"', async (slug) => {
      await rejects(D.CreateProductDto, { slug, title: 'x' });
    });

    it('menolak field yang tidak dikenal (mis. menyelipkan id)', async () => {
      await rejects(D.CreateProductDto, { slug: 'a', title: 'x', id: 'hack' });
    });

    it('menolak harga negatif atau pecahan', async () => {
      await rejects(D.CreateProductDto, { slug: 'a', title: 'x', price: -1 });
      await rejects(D.CreateProductDto, { slug: 'a', title: 'x', price: 1.5 });
    });

    it('UpdateProductDto: semua field opsional, tapi tetap divalidasi', async () => {
      await expect(validate(D.UpdateProductDto, {})).resolves.toBeDefined();
      await rejects(D.UpdateProductDto, { slug: 'Bukan Slug' });
    });
  });

  describe('CreatePlanDto', () => {
    it('tier minimal 1', async () => {
      await rejects(D.CreatePlanDto, { code: 'standar', name: 'Standar', tier: 0, price: 1 });
      await expect(validate(D.CreatePlanDto, { code: 'standar', name: 'Standar', tier: 1, price: 0 })).resolves.toBeDefined();
    });
  });

  describe('CreateLessonDto', () => {
    it('menolak type di luar VIDEO/TEXT', async () => {
      await rejects(D.CreateLessonDto, { slug: 'a', title: 'A', type: 'QUIZ' });
    });

    it('videoAssetId harus UUID', async () => {
      await rejects(D.CreateLessonDto, { slug: 'a', title: 'A', videoAssetId: '123' });
    });
  });

  describe('UpdateLessonDto', () => {
    it('null diizinkan untuk melepas video atau prasyarat', async () => {
      await expect(validate(D.UpdateLessonDto, { videoAssetId: null, unlockAfterLessonId: null })).resolves.toMatchObject({ videoAssetId: null, unlockAfterLessonId: null });
    });

    it('tetap harus UUID bila diisi, dan field lain tetap tervalidasi', async () => {
      await rejects(D.UpdateLessonDto, { unlockAfterLessonId: 'bukan-uuid' });
      await rejects(D.UpdateLessonDto, { slug: 'Bukan Slug' });
    });
  });

  describe('ReorderDto', () => {
    it('hanya menerima array UUID', async () => {
      await rejects(D.ReorderDto, { ids: ['bukan-uuid'] });
      await rejects(D.ReorderDto, { ids: 'a' });
      await expect(validate(D.ReorderDto, { ids: ['3f1c2f7e-8a2b-4c1d-9e0f-1a2b3c4d5e6f'] })).resolves.toBeDefined();
    });
  });

  describe('ReplaceBlocksDto', () => {
    it('memvalidasi tiap blok', async () => {
      await rejects(D.ReplaceBlocksDto, { blocks: [{ type: 'VIDEO', content: {} }] });
      await rejects(D.ReplaceBlocksDto, { blocks: [{ type: 'MARKDOWN' }] });
      await expect(validate(D.ReplaceBlocksDto, { blocks: [{ type: 'MARKDOWN', content: { text: 'hai' } }] })).resolves.toBeDefined();
    });

    it('membatasi jumlah blok (maks 200)', async () => {
      const blocks = Array.from({ length: 201 }, () => ({ type: 'MARKDOWN', content: 'x' }));
      await rejects(D.ReplaceBlocksDto, { blocks });
    });
  });

  describe('ReplaceResourcesDto', () => {
    it('url harus valid', async () => {
      await rejects(D.ReplaceResourcesDto, { resources: [{ title: 'A', url: 'bukan url' }] });
    });
  });

  describe('RequestUploadDto', () => {
    it('ukuran maksimal 5 GiB (batas satu upload R2) dan tipe MIME divalidasi', async () => {
      const ok = { kind: 'VIDEO', filename: 'a.mp4', mimeType: 'video/mp4', sizeBytes: 1000 };
      await expect(validate(D.RequestUploadDto, ok)).resolves.toBeDefined();
      await rejects(D.RequestUploadDto, { ...ok, sizeBytes: 5 * 1024 ** 3 + 1 });
      await rejects(D.RequestUploadDto, { ...ok, sizeBytes: 0 });
      await rejects(D.RequestUploadDto, { ...ok, mimeType: 'video mp4' });
    });
  });

  describe('CreateMediaDto', () => {
    it('provider harus dari daftar yang didukung', async () => {
      await rejects(D.CreateMediaDto, { kind: 'VIDEO', provider: 'YOUTUBE', ref: 'x' });
      await expect(validate(D.CreateMediaDto, { kind: 'VIDEO', provider: 'BUNNY', ref: 'abc' })).resolves.toBeDefined();
    });
  });

  it('enum DTO sama dengan enum Prisma', async () => {
    const E = await import('../generated/prisma/enums.js');
    expect(Object.values(D.LessonTypeDto).sort()).toEqual(Object.values(E.LessonType).sort());
    expect(Object.values(D.BlockTypeDto).sort()).toEqual(Object.values(E.BlockType).sort());
    expect(Object.values(D.MediaKindDto).sort()).toEqual(Object.values(E.MediaKind).sort());
    expect(Object.values(D.MediaProviderDto).sort()).toEqual(Object.values(E.MediaProvider).sort());
  });
});
