-- Token halaman bayar (hash SHA-256). Order lama tidak punya token: halaman bayarnya tidak bisa dibuka
-- lewat token, pembeli tetap bisa memakai link DOKU dari riwayat pembelian.
ALTER TABLE "Order" ADD COLUMN "viewTokenHash" TEXT;
CREATE UNIQUE INDEX "Order_viewTokenHash_key" ON "Order"("viewTokenHash");
