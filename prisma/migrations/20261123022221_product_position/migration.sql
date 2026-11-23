-- Urutan kelas di katalog. Kelas yang sudah ada diberi posisi sesuai urutan lama (tanggal dibuat),
-- jadi tampilan katalog tidak berubah sampai admin mengatur ulang.
ALTER TABLE "Product" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;
UPDATE "Product" p SET "position" = o.rn
FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY "createdAt", id) AS rn FROM "Product") o
WHERE p.id = o.id;
CREATE INDEX "Product_position_idx" ON "Product"("position");
