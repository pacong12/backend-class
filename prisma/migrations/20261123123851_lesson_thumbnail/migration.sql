-- Thumbnail lesson (gambar dari admin) untuk silabus & kurikulum.
-- AlterTable
ALTER TABLE "Lesson" ADD COLUMN     "thumbnailAssetId" TEXT;

-- AddForeignKey
ALTER TABLE "Lesson" ADD CONSTRAINT "Lesson_thumbnailAssetId_fkey" FOREIGN KEY ("thumbnailAssetId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

