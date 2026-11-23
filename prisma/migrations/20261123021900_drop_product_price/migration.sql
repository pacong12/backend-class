-- Product.price tidak pernah ditagihkan (checkout selalu memakai harga ProductPlan) dan hanya tampil
-- sebagai cadangan di katalog, sehingga membingungkan admin. Harga "mulai dari" kini dari paket termurah.
ALTER TABLE "Product" DROP COLUMN "price";
