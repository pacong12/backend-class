const ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be']);

/**
 * Id video YouTube (11 karakter) dari id langsung atau link: watch?v=, youtu.be/, /shorts/, /live/, /embed/.
 * Yang disimpan hanya id-nya — bukan URL bebas yang nanti di-embed frontend. Tidak dikenali → null.
 */
export function youtubeId(input: string): string | null {
  const v = input.trim();
  if (ID.test(v)) return v;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  if (!HOSTS.has(u.hostname.toLowerCase())) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  const id = u.hostname.endsWith('youtu.be')
    ? parts[0]
    : parts[0] === 'watch'
      ? u.searchParams.get('v')
      : ['shorts', 'live', 'embed', 'v'].includes(parts[0])
        ? parts[1]
        : null;
  return id && ID.test(id) ? id : null;
}
