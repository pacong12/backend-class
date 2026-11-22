import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';

/** Ubah error Prisma yang umum menjadi respons HTTP yang jelas. */
export async function mapPrismaErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === 'P2002') throw new ConflictException('Data dengan nilai unik yang sama sudah ada.');
      if (e.code === 'P2025') throw new NotFoundException('Data tidak ditemukan.');
      if (e.code === 'P2003') throw new ConflictException('Data masih dipakai oleh data lain.');
    }
    throw e;
  }
}
