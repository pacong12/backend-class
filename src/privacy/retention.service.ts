import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY = 86_400_000;

/**
 * Masa simpan data pribadi (UU No. 27/2022: data disimpan hanya selama tujuannya masih berlaku).
 * Order lunas/refund tidak disentuh: dibutuhkan untuk pembukuan & pajak.
 */
export const RETENTION = {
  /** Order yang tidak pernah dibayar (EXPIRED/FAILED): identitas pembeli dianonimkan */
  unpaidOrderDays: 30,
  /** Sesi yang dicabut masih disimpan sebentar untuk penelusuran (sama dengan pembersihan saat login) */
  revokedSessionDays: 7,
  /** Tautan email yang sudah dipakai */
  usedTokenDays: 1,
  /** Isi notifikasi DOKU (nama, email, HP pembeli) dihapus; nomor invoice tetap untuk idempotensi */
  webhookPayloadDays: 180,
  /** Detail audit log (meta) dihapus; catatan siapa-melakukan-apa tetap ada */
  auditMetaDays: 365,
} as const;

/** Nama & email pengganti untuk order tak dibayar yang melewati masa simpan */
export const EXPIRED_BUYER_NAME = 'Data dihapus (masa simpan habis)';
export const expiredBuyerEmail = (orderId: string) => `expired+${orderId}@deleted.invalid`;

const BATCH = 500;

@Injectable()
export class RetentionService {
  constructor(private readonly prisma: PrismaService) {}

  /** Jalankan semua aturan masa simpan; mengembalikan jumlah per jenis data. */
  async run(now = new Date()) {
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    return {
      unpaidOrders: await this.anonymizeUnpaidOrders(ago(RETENTION.unpaidOrderDays)),
      sessions: (await this.prisma.session.deleteMany({
        where: { OR: [{ expiresAt: { lt: now } }, { revokedAt: { lt: ago(RETENTION.revokedSessionDays) } }] },
      })).count,
      tokens: (await this.prisma.userToken.deleteMany({
        where: { OR: [{ expiresAt: { lt: now } }, { usedAt: { lt: ago(RETENTION.usedTokenDays) } }] },
      })).count,
      webhookPayloads: await this.prisma.$executeRaw`
        UPDATE "PaymentWebhookEvent"
        SET "payload" = jsonb_build_object('redacted', true, 'invoice_number', "payload"->'order'->>'invoice_number')
        WHERE "createdAt" < ${ago(RETENTION.webhookPayloadDays)} AND NOT ("payload" ? 'redacted')`,
      auditMeta: (await this.prisma.auditLog.updateMany({
        where: { createdAt: { lt: ago(RETENTION.auditMetaDays) }, NOT: { meta: { equals: Prisma.AnyNull } } },
        data: { meta: Prisma.DbNull },
      })).count,
    };
  }

  /** Identitas pembeli di order yang tidak pernah dibayar; nominal & nomor order tetap ada. */
  private async anonymizeUnpaidOrders(before: Date) {
    let total = 0;
    for (;;) {
      const orders = await this.prisma.order.findMany({
        where: { status: { in: ['EXPIRED', 'FAILED'] }, createdAt: { lt: before }, NOT: { buyerEmail: { endsWith: '@deleted.invalid' } } },
        select: { id: true, payments: { select: { invoiceNo: true } } },
        take: BATCH,
      });
      if (!orders.length) return total;
      const ids = orders.map((o) => o.id);
      // Setiap percobaan bayar punya nomor invoice DOKU sendiri (<orderNo>, <orderNo>M1, …)
      const invoices = orders.flatMap((o) => o.payments.map((p) => p.invoiceNo));
      await this.prisma.$transaction(async (tx) => {
        for (const o of orders) {
          await tx.order.update({ where: { id: o.id }, data: { buyerEmail: expiredBuyerEmail(o.id), buyerName: EXPIRED_BUYER_NAME, buyerPhone: null } });
        }
        await tx.payment.updateMany({ where: { orderId: { in: ids } }, data: { rawResponse: Prisma.DbNull, payUrl: null } });
        await tx.$executeRaw`
          UPDATE "PaymentWebhookEvent"
          SET "payload" = jsonb_build_object('redacted', true, 'invoice_number', "payload"->'order'->>'invoice_number')
          WHERE "payload"->'order'->>'invoice_number' = ANY(${invoices})`;
      });
      total += orders.length;
    }
  }
}
