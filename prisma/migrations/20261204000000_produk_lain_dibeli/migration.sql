-- CreateEnum
CREATE TYPE "OtherProductKind" AS ENUM ('LINK', 'DOWNLOAD', 'SERVICE');

-- CreateEnum
CREATE TYPE "ServiceFulfillment" AS ENUM ('NEW', 'IN_PROGRESS', 'DONE');

-- CreateEnum
CREATE TYPE "PurchaseStatus" AS ENUM ('ACTIVE', 'REVOKED');

-- AlterTable
ALTER TABLE "OtherProduct" ADD COLUMN     "coverUrl" TEXT,
ADD COLUMN     "kind" "OtherProductKind" NOT NULL DEFAULT 'LINK',
ADD COLUMN     "longDescription" TEXT,
ADD COLUMN     "slug" TEXT;

-- AlterTable
ALTER TABLE "BundleItem" ADD COLUMN     "otherProductId" TEXT,
ALTER COLUMN "planId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "brief" TEXT,
ADD COLUMN     "deliveryNote" TEXT,
ADD COLUMN     "fulfillment" "ServiceFulfillment",
ADD COLUMN     "otherProductId" TEXT,
ALTER COLUMN "productId" DROP NOT NULL,
ALTER COLUMN "planId" DROP NOT NULL,
ALTER COLUMN "planCode" DROP NOT NULL,
ALTER COLUMN "tier" DROP NOT NULL;

-- CreateTable
CREATE TABLE "OtherProductFile" (
    "id" TEXT NOT NULL,
    "otherProductId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "OtherProductFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductPurchase" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "otherProductId" TEXT NOT NULL,
    "orderId" TEXT,
    "status" "PurchaseStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductPurchase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OtherProductFile_otherProductId_idx" ON "OtherProductFile"("otherProductId");

-- CreateIndex
CREATE UNIQUE INDEX "OtherProductFile_otherProductId_assetId_key" ON "OtherProductFile"("otherProductId", "assetId");

-- CreateIndex
CREATE INDEX "ProductPurchase_orderId_idx" ON "ProductPurchase"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductPurchase_userId_otherProductId_key" ON "ProductPurchase"("userId", "otherProductId");

-- CreateIndex
CREATE UNIQUE INDEX "OtherProduct_slug_key" ON "OtherProduct"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "BundleItem_bundleId_otherProductId_key" ON "BundleItem"("bundleId", "otherProductId");

-- AddForeignKey
ALTER TABLE "OtherProductFile" ADD CONSTRAINT "OtherProductFile_otherProductId_fkey" FOREIGN KEY ("otherProductId") REFERENCES "OtherProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtherProductFile" ADD CONSTRAINT "OtherProductFile_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPurchase" ADD CONSTRAINT "ProductPurchase_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPurchase" ADD CONSTRAINT "ProductPurchase_otherProductId_fkey" FOREIGN KEY ("otherProductId") REFERENCES "OtherProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPurchase" ADD CONSTRAINT "ProductPurchase_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BundleItem" ADD CONSTRAINT "BundleItem_otherProductId_fkey" FOREIGN KEY ("otherProductId") REFERENCES "OtherProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_otherProductId_fkey" FOREIGN KEY ("otherProductId") REFERENCES "OtherProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Item bundel: tepat satu dari kelas atau produk lain
ALTER TABLE "BundleItem" ADD CONSTRAINT "BundleItem_one_target_check" CHECK (("planId" IS NULL) <> ("otherProductId" IS NULL));
-- Item order: item kelas (productId + planId + planCode + tier) atau item produk lain (otherProductId)
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_one_target_check" CHECK (
  ("otherProductId" IS NOT NULL AND "productId" IS NULL AND "planId" IS NULL)
  OR ("otherProductId" IS NULL AND "productId" IS NOT NULL AND "planId" IS NOT NULL AND "planCode" IS NOT NULL AND "tier" IS NOT NULL)
);
