/**
 * JSON.stringify tidak bisa mengubah BigInt (kolom MediaAsset.sizeBytes) dan melempar error,
 * sehingga respons yang memuat media gagal dengan 500. Ukuran file < 2^53 byte aman sebagai number.
 */
declare global {
  interface BigInt {
    toJSON(): number;
  }
}
BigInt.prototype.toJSON = function (this: bigint) {
  return Number(this);
};
export {};
