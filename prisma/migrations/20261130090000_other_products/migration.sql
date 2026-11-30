-- CreateTable
CREATE TABLE "OtherProduct" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "compareAtPrice" INTEGER,
    "startsFrom" BOOLEAN NOT NULL DEFAULT false,
    "icon" TEXT NOT NULL DEFAULT 'package',
    "href" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OtherProduct_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OtherProduct_position_idx" ON "OtherProduct"("position");

-- Produk yang sebelumnya ditulis langsung di frontend, supaya tetap tampil setelah deploy
INSERT INTO "OtherProduct" ("id", "title", "description", "price", "startsFrom", "icon", "isActive", "position", "updatedAt") VALUES
    (gen_random_uuid()::text, 'Paket SFX Ngedit', '1.824 SFX + 32 musik latar', 99000, false, 'sfx', true, 1, CURRENT_TIMESTAMP),
    (gen_random_uuid()::text, 'Paket Template Ngedit', 'Template CapCut siap pakai', 99000, false, 'template', true, 2, CURRENT_TIMESTAMP),
    (gen_random_uuid()::text, 'Jasa Edit', 'Kirim RAW, jadi maksimal 8 jam', 99000, true, 'service', true, 3, CURRENT_TIMESTAMP),
    (gen_random_uuid()::text, 'Kelas UI Motion Graphic', 'Screenshot jadi video promo lewat chat', 249000, false, 'motion', true, 4, CURRENT_TIMESTAMP);
