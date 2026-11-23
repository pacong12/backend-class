/**
 * Durasi lesson: untuk lesson video diambil dari videonya (satu sumber, tidak bisa berbeda dengan video);
 * Lesson.durationSec dipakai untuk lesson teks (perkiraan waktu baca) atau bila durasi video belum diketahui.
 */
export const LESSON_DURATION_SELECT = { durationSec: true, videoAsset: { select: { durationSec: true } } } as const;

export function lessonDuration(l: { durationSec: number | null; videoAsset?: { durationSec: number | null } | null }) {
  return l.videoAsset?.durationSec ?? l.durationSec ?? null;
}
