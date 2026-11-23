import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { jwtOptions } from './jwt-options.js';

const secret = randomBytes(32).toString('hex');
const config = { getOrThrow: () => secret, get: () => undefined } as unknown as ConfigService;
const jwt = new JwtService(jwtOptions(config));
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

describe('jwtOptions', () => {
  it('token buatan sendiri (HS256) diterima', async () => {
    const token = await jwt.signAsync({ sub: 'u1' });
    expect(JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString())).toMatchObject({ alg: 'HS256' });
    await expect(jwt.verifyAsync(token)).resolves.toMatchObject({ sub: 'u1' });
  });

  it('menolak token dengan algoritma lain walau kuncinya sama', async () => {
    const hs512 = await new JwtService({ secret }).signAsync({ sub: 'u1' }, { algorithm: 'HS512' });
    await expect(jwt.verifyAsync(hs512)).rejects.toThrow();
  });

  it('menolak token tanpa tanda tangan (alg: none)', async () => {
    const unsigned = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 'u1', exp: Math.floor(Date.now() / 1000) + 60 })}.`;
    await expect(jwt.verifyAsync(unsigned)).rejects.toThrow();
  });
});
