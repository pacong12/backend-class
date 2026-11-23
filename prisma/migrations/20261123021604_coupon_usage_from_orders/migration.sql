-- Pemakaian kupon kini dihitung dari order (lunas + menunggu bayar), bukan disimpan sebagai angka:
-- angka tersimpan tidak berkurang saat order di-refund sehingga kuota terkunci keliru.
ALTER TABLE "Coupon" DROP COLUMN "usedCount";
