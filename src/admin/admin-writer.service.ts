import { BadRequestException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../common/decorators.js';
import { mapPrismaErrors } from '../common/prisma-errors.js';
import { AuditService } from './audit.service.js';

/**
 * Semua penulisan admin melewati sini: error Prisma diubah jadi respons HTTP yang jelas
 * (409/404) dan setiap perubahan yang berhasil dicatat di audit log. Penulisan yang gagal tidak dicatat.
 */
@Injectable()
export class AdminWriter {
  constructor(private readonly audit: AuditService) {}

  /** Buat/ubah satu baris lalu catat dengan id baris tersebut. */
  async save<T extends { id: string }>(actor: AuthUser, action: string, targetType: string, op: () => Promise<T>, meta?: object) {
    const row = await mapPrismaErrors(op);
    await this.audit.log(actor.id, action, targetType, row.id, meta);
    return row;
  }

  /** Hapus atau ubah banyak baris sekaligus, lalu catat dengan id target. */
  async run(actor: AuthUser, action: string, targetType: string, targetId: string, op: () => Promise<unknown>, meta?: object) {
    await mapPrismaErrors(op);
    await this.audit.log(actor.id, action, targetType, targetId, meta);
  }
}

/** Posisi untuk item baru: setelah item terakhir di induk yang sama (mulai dari 1). */
export async function nextPosition(max: Promise<{ _max: { position: number | null } }>) {
  return ((await max)._max.position ?? 0) + 1;
}

/**
 * Urutan baru dalam dua tahap: semua ke posisi negatif dulu, lalu ke posisi final.
 * Satu tahap akan bentrok dengan constraint unik (induk, posisi) di tengah jalan.
 */
export function twoPhaseReorder<T>(ids: string[], setPosition: (id: string, position: number) => T): T[] {
  return [...ids.map((id, i) => setPosition(id, -(i + 1))), ...ids.map((id, i) => setPosition(id, i + 1))];
}

/** Daftar urutan baru harus memuat persis semua item yang ada (tanpa kurang, tambahan, atau duplikat). */
export function assertSameSet(existing: string[], given: string[]) {
  const a = [...existing].sort();
  const b = [...given].sort();
  if (a.length !== b.length || a.some((v, i) => v !== b[i])) {
    throw new BadRequestException('Daftar id harus memuat semua item yang ada, tanpa tambahan atau duplikat.');
  }
}
