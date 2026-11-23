import type { ConfigService } from '@nestjs/config';
import type { JwtModuleOptions } from '@nestjs/jwt';

/**
 * Algoritma dikunci ke HS256 saat menandatangani maupun memverifikasi: token dengan header `alg` lain
 * (mis. "none" atau algoritma yang tidak kita pakai) langsung ditolak, bukan dipercaya dari header token.
 */
export function jwtOptions(c: ConfigService): JwtModuleOptions {
  return {
    secret: c.getOrThrow<string>('JWT_ACCESS_SECRET'),
    signOptions: { algorithm: 'HS256', expiresIn: c.get('JWT_ACCESS_TTL') ?? '15m' },
    verifyOptions: { algorithms: ['HS256'] },
  };
}
