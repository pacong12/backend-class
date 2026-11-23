-- Order yang sudah di-refund sebelum ada tabel Refund: buat catatannya (refund penuh) supaya statistik
-- omzet bersih tetap benar. Alasan menandai bahwa catatan dibuat otomatis.
INSERT INTO "Refund" ("id", "orderId", "amount", "reason", "actorId", "createdAt")
SELECT gen_random_uuid()::text, o."id", o."total", 'Refund sebelum fitur catatan refund (dibuat otomatis)', NULL, o."updatedAt"
FROM "Order" o
WHERE o."status" = 'REFUNDED' AND NOT EXISTS (SELECT 1 FROM "Refund" r WHERE r."orderId" = o."id");
