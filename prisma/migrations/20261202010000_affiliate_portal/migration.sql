ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'AFFILIATE';
ALTER TABLE "Coupon" ADD COLUMN "affiliateUserId" TEXT,
ADD COLUMN "commissionPercent" INTEGER NOT NULL DEFAULT 10;
CREATE INDEX "Coupon_affiliateUserId_idx" ON "Coupon"("affiliateUserId");
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_affiliateUserId_fkey"
FOREIGN KEY ("affiliateUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
