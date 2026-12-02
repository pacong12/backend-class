/** Item order untuk tampilan: kelas atau produk lain, dengan judul yang sudah dipilih. */
export const itemView = <T extends { otherProductId?: string | null; product?: { title: string } | null; otherProduct?: { title: string } | null }>(i: T) => ({
  ...i,
  kind: (i.otherProductId || i.otherProduct ? 'OTHER' : 'COURSE') as 'COURSE' | 'OTHER',
  title: i.otherProduct?.title ?? i.product?.title ?? null,
});

/** sizeBytes dari aset (BigInt) menjadi angka biasa untuk JSON */
export const fileSize = (asset: { sizeBytes: bigint | null }) => (asset.sizeBytes == null ? null : Number(asset.sizeBytes));
