-- Komisi afiliasi dicatat per order saat lunas (tidak berubah walau persen kupon diubah), dan pembayaran komisi
ALTER TABLE "Order" ADD COLUMN "affiliateUserId" TEXT;
ALTER TABLE "Order" ADD COLUMN "affiliatePercent" INTEGER;
ALTER TABLE "Order" ADD COLUMN "affiliateCommission" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Order" ADD CONSTRAINT "Order_affiliateUserId_fkey" FOREIGN KEY ("affiliateUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Order_affiliateUserId_status_idx" ON "Order"("affiliateUserId", "status");

CREATE TABLE "AffiliatePayout" (
    "id" TEXT NOT NULL,
    "affiliateUserId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AffiliatePayout_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AffiliatePayout_affiliateUserId_paidAt_idx" ON "AffiliatePayout"("affiliateUserId", "paidAt");
ALTER TABLE "AffiliatePayout" ADD CONSTRAINT "AffiliatePayout_affiliateUserId_fkey" FOREIGN KEY ("affiliateUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AffiliatePayout" ADD CONSTRAINT "AffiliatePayout_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Isi order lama yang memakai kupon afiliasi dengan afiliasi & persen kupon saat migrasi
UPDATE "Order" o
SET "affiliateUserId" = c."affiliateUserId",
    "affiliatePercent" = c."commissionPercent",
    "affiliateCommission" = CASE
      WHEN o."status" = 'PAID' THEN FLOOR(o."total" * c."commissionPercent" / 100.0)
      WHEN o."status" = 'REFUNDED' THEN FLOOR(GREATEST(o."total" - COALESCE((SELECT r."amount" FROM "Refund" r WHERE r."orderId" = o."id"), o."total"), 0) * c."commissionPercent" / 100.0)
      ELSE 0
    END
FROM "Coupon" c
WHERE o."couponId" = c."id" AND c."affiliateUserId" IS NOT NULL;
