import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  log(actorId: string | null, action: string, targetType: string, targetId?: string | null, meta?: object) {
    return this.prisma.auditLog.create({ data: { actorId, action, targetType, targetId, meta: meta as never } });
  }
}
