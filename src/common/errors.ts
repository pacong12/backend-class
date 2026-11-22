/** Pesan error yang aman untuk log, apa pun tipe yang dilempar (Error, string, objek lain). */
export function describeError(e: unknown): string {
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  return typeof e === 'string' ? e : JSON.stringify(e);
}
