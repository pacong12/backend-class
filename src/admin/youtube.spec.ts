import { youtubeId } from './youtube.js';

const id = 'dQw4w9WgXcQ';

describe('youtubeId', () => {
  it.each([
    id,
    `https://www.youtube.com/watch?v=${id}`,
    `https://youtube.com/watch?feature=share&v=${id}&t=42s`,
    `youtube.com/watch?v=${id}`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}?t=10`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube.com/live/${id}?si=x`,
    `https://www.youtube-nocookie.com/embed/${id}`,
    `  ${id}  `,
  ])('%s → id', (input) => {
    expect(youtubeId(input)).toBe(id);
  });

  it.each([
    'bukan-id',
    `https://evil.example/watch?v=${id}`,
    `https://youtube.com.evil.example/watch?v=${id}`,
    'https://www.youtube.com/watch?v=pendek',
    'https://www.youtube.com/channel/UCxyz',
    `javascript:alert(1)//${id}`,
  ])('%s → null', (input) => {
    expect(youtubeId(input)).toBeNull();
  });
});
