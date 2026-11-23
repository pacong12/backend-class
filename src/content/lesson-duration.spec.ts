import { lessonDuration } from './lesson-duration.js';

describe('lessonDuration', () => {
  it.each([
    ['lesson video: durasi dari videonya (isian lesson diabaikan)', { durationSec: 100, videoAsset: { durationSec: 540 } }, 540],
    ['video belum diketahui durasinya: pakai isian lesson', { durationSec: 300, videoAsset: { durationSec: null } }, 300],
    ['lesson teks: isian lesson (waktu baca)', { durationSec: 240, videoAsset: null }, 240],
    ['tidak ada keduanya', { durationSec: null }, null],
  ])('%s', (_, lesson, expected) => {
    expect(lessonDuration(lesson)).toBe(expected);
  });
});
