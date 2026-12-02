-- Kupon upgrade: berlaku hanya untuk upgrade paket, opsional khusus pemilik kelas dari bundel tertentu
CREATE TYPE "CouponScope" AS ENUM ('ANY', 'UPGRADE');
ALTER TABLE "Coupon" ADD COLUMN "appliesTo" "CouponScope" NOT NULL DEFAULT 'ANY';
ALTER TABLE "Coupon" ADD COLUMN "requiresBundleId" TEXT;
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_requiresBundleId_fkey" FOREIGN KEY ("requiresBundleId") REFERENCES "Bundle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
