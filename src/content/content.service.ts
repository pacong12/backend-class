import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AccessService } from './access.service.js';

@Injectable()
export class ContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  // ───────── Kelas ─────────
  async listCourses(user: AuthUser) {
    const admin = user.role === 'SUPERADMIN';
    const products = await this.prisma.product.findMany({
      where: admin
        ? {}
        : {
            isPublished: true,
            enrollments: { some: { userId: user.id, status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } },
          },
      select: {
        id: true, slug: true, title: true, description: true, coverUrl: true,
        enrollments: { where: { userId: user.id }, select: { tier: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return Promise.all(
      products.map(async ({ enrollments, ...p }) => {
        // Persentase hanya dari lesson yang bisa dibuka dengan paket member (superadmin: semua)
        const tierFilter = admin ? {} : { minTier: { lte: enrollments[0]?.tier ?? 0 } };
        const lessonWhere = { isPublished: true, ...tierFilter, module: { productId: p.id, isPublished: true, ...tierFilter } };
        const [total, done] = await Promise.all([
          this.prisma.lesson.count({ where: lessonWhere }),
          this.prisma.lessonProgress.count({ where: { userId: user.id, completedAt: { not: null }, lesson: lessonWhere } }),
        ]);
        return { ...p, lessonCount: total, completedCount: done, progressPercent: total ? Math.round((done / total) * 100) : 0 };
      }),
    );
  }

  async getCourse(user: AuthUser, slug: string) {
    const { product, access } = await this.access.requireProduct(user, slug);
    const pub = access.isAdmin ? {} : { isPublished: true };
    const [modules, progress] = await Promise.all([
      this.prisma.module.findMany({
        where: { productId: product.id, ...pub },
        orderBy: { position: 'asc' },
        select: {
          id: true, title: true, summary: true, position: true, minTier: true,
          lessons: {
            where: pub,
            orderBy: { position: 'asc' },
            select: { id: true, slug: true, title: true, summary: true, position: true, type: true, durationSec: true, minTier: true, isPreview: true, unlockAfterLessonId: true },
          },
        },
      }),
      this.prisma.lessonProgress.findMany({
        where: { userId: user.id, lesson: { module: { productId: product.id } } },
        select: { lessonId: true, completedAt: true, lastPositionSec: true },
      }),
    ]);
    const prog = new Map(progress.map((p) => [p.lessonId, p]));
    return {
      id: product.id, slug: product.slug, title: product.title, description: product.description, coverUrl: product.coverUrl,
      tier: access.isAdmin ? null : access.tier,
      modules: modules.map((m) => ({
        ...m,
        lessons: m.lessons.map((l) => {
          const p = prog.get(l.id);
          const unlockedByOrder = !l.unlockAfterLessonId || access.isAdmin || !!prog.get(l.unlockAfterLessonId)?.completedAt;
          return {
            ...l,
            locked: access.tier < Math.max(m.minTier, l.minTier) || !unlockedByOrder,
            completed: !!p?.completedAt,
            lastPositionSec: p?.lastPositionSec ?? 0,
          };
        }),
      })),
    };
  }

  // ───────── Lesson ─────────
  /** Memuat lesson + memastikan user boleh membukanya. Dipakai juga oleh progres. */
  private async loadLessonForUser(user: AuthUser, lessonId: string) {
    const lesson = await this.prisma.lesson.findUnique({
      where: { id: lessonId },
      include: { module: { include: { product: true } } },
    });
    const admin = user.role === 'SUPERADMIN';
    if (!lesson || (!admin && (!lesson.isPublished || !lesson.module.isPublished || !lesson.module.product.isPublished))) {
      throw new NotFoundException('Pelajaran tidak ditemukan.');
    }
    if (!(lesson.isPreview && !admin)) {
      const access = await this.access.resolve(user, lesson.module.productId);
      if (!access) throw new ForbiddenException('Kamu belum punya akses ke kelas ini.');
      if (access.tier < Math.max(lesson.module.minTier, lesson.minTier)) {
        throw new ForbiddenException('Pelajaran ini tersedia di paket yang lebih tinggi.');
      }
      if (lesson.unlockAfterLessonId && !access.isAdmin) {
        const prev = await this.prisma.lessonProgress.findUnique({
          where: { userId_lessonId: { userId: user.id, lessonId: lesson.unlockAfterLessonId } },
        });
        if (!prev?.completedAt) throw new ForbiddenException('Selesaikan pelajaran sebelumnya dulu.');
      }
    }
    return lesson;
  }

  async getLesson(user: AuthUser, lessonId: string) {
    const base = await this.loadLessonForUser(user, lessonId);
    const lesson = await this.prisma.lesson.findUniqueOrThrow({
      where: { id: base.id },
      include: {
        videoAsset: { select: { kind: true, provider: true, ref: true, durationSec: true } },
        blocks: { orderBy: { position: 'asc' }, select: { type: true, content: true, position: true } },
        resources: { orderBy: { position: 'asc' }, select: { id: true, title: true, url: true, type: true } },
        prompts: { where: { isPublished: true }, orderBy: { position: 'asc' }, select: { id: true, title: true, description: true, content: true, tags: true } },
        checklist: { orderBy: { position: 'asc' }, select: { id: true, label: true, progress: { where: { userId: user.id }, select: { id: true } } } },
        progress: { where: { userId: user.id }, select: { completedAt: true, lastPositionSec: true } },
      },
    });
    const { progress, checklist, moduleId: _m, videoAssetId: _v, unlockAfterLessonId: _u, ...rest } = lesson;
    return {
      ...rest,
      checklist: checklist.map((c) => ({ id: c.id, label: c.label, done: c.progress.length > 0 })),
      completed: !!progress[0]?.completedAt,
      lastPositionSec: progress[0]?.lastPositionSec ?? 0,
    };
  }

  async setProgress(user: AuthUser, lessonId: string, dto: { lastPositionSec?: number; completed?: boolean }) {
    await this.loadLessonForUser(user, lessonId);
    const data: { lastPositionSec?: number; completedAt?: Date | null } = {};
    if (dto.lastPositionSec !== undefined) data.lastPositionSec = dto.lastPositionSec;
    if (dto.completed !== undefined) data.completedAt = dto.completed ? new Date() : null;
    const p = await this.prisma.lessonProgress.upsert({
      where: { userId_lessonId: { userId: user.id, lessonId } },
      update: data,
      create: { userId: user.id, lessonId, ...data },
    });
    return { completed: !!p.completedAt, lastPositionSec: p.lastPositionSec };
  }

  // ───────── Prompt, unduhan, lembar gaya, checklist ─────────
  async listPrompts(user: AuthUser, slug: string) {
    const { product, access } = await this.access.requireProduct(user, slug);
    return this.prisma.promptCategory.findMany({
      where: { productId: product.id },
      orderBy: { position: 'asc' },
      select: {
        id: true, name: true,
        prompts: {
          where: { minTier: { lte: Math.min(access.tier, 2_147_483_647) }, ...(access.isAdmin ? {} : { isPublished: true }) },
          orderBy: { position: 'asc' },
          select: { id: true, title: true, description: true, content: true, tags: true, lessonId: true },
        },
      },
    });
  }

  async listDownloads(user: AuthUser, slug: string) {
    const { product, access } = await this.access.requireProduct(user, slug);
    return this.prisma.downloadGroup.findMany({
      where: { productId: product.id },
      orderBy: { position: 'asc' },
      select: {
        id: true, name: true,
        downloads: {
          where: { minTier: { lte: Math.min(access.tier, 2_147_483_647) }, ...(access.isAdmin ? {} : { isPublished: true }) },
          orderBy: { position: 'asc' },
          select: { id: true, title: true, description: true, asset: { select: { filename: true, mimeType: true, sizeBytes: true } } },
        },
      },
    }).then((groups) => JSON.parse(JSON.stringify(groups, (_, v) => (typeof v === 'bigint' ? Number(v) : v))));
  }

  async listStyleSheets(user: AuthUser, slug: string) {
    const { product, access } = await this.access.requireProduct(user, slug);
    return this.prisma.styleSheet.findMany({
      where: { productId: product.id, ...(access.isAdmin ? {} : { isPublished: true }) },
      orderBy: { position: 'asc' },
      select: {
        id: true, title: true, description: true,
        entries: { orderBy: { position: 'asc' }, select: { id: true, name: true, promptText: true, settings: true, tags: true, previewAsset: { select: { provider: true, ref: true } } } },
      },
    });
  }

  async listChecklist(user: AuthUser, slug: string) {
    const { product } = await this.access.requireProduct(user, slug);
    const items = await this.prisma.checklistItem.findMany({
      where: { productId: product.id },
      orderBy: { position: 'asc' },
      select: { id: true, label: true, lessonId: true, progress: { where: { userId: user.id }, select: { id: true } } },
    });
    return items.map((i) => ({ id: i.id, label: i.label, lessonId: i.lessonId, done: i.progress.length > 0 }));
  }

  async toggleChecklist(user: AuthUser, itemId: string) {
    const item = await this.prisma.checklistItem.findUnique({ where: { id: itemId } });
    if (!item) throw new NotFoundException();
    const access = await this.access.resolve(user, item.productId);
    if (!access) throw new ForbiddenException();
    const key = { userId_itemId: { userId: user.id, itemId } };
    const existing = await this.prisma.checklistProgress.findUnique({ where: key });
    if (existing) {
      await this.prisma.checklistProgress.delete({ where: key });
      return { done: false };
    }
    await this.prisma.checklistProgress.create({ data: { userId: user.id, itemId } });
    return { done: true };
  }
}
