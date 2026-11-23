import { randomBytes } from 'node:crypto';

/** Password/hash palsu untuk tes, dibuat acak per run — tidak ada nilai mirip rahasia yang tertulis di repo. */
export const testPassword = (label = 'pw') => `${label}-${randomBytes(9).toString('base64url')}`;
