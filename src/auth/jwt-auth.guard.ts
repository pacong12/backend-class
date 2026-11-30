import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC_KEY } from '../common/decorators.js';
import { setRequestUser } from '../common/request-context.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) {
      // Rute publik tetap boleh tahu siapa yang login (mis. kelas di bundel yang sudah dimiliki), tapi tidak pernah menolak
      if (req.headers?.authorization) await this.authenticate(req).catch(() => undefined);
      return true;
    }
    await this.authenticate(req);
    return true;
  }

  private async authenticate(req: { headers: { authorization?: string }; user?: unknown }) {
    const [type, token] = (req.headers.authorization ?? '').split(' ');
    if (type !== 'Bearer' || !token) throw new UnauthorizedException();

    let payload: { sub: string; iat?: number; iatMs?: number };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw new UnauthorizedException();
    }
    // Role dan status dibaca dari DB supaya akun yang dinonaktifkan langsung tertolak
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, role: true, isActive: true, credentialsChangedAt: true, emailVerifiedAt: true },
    });
    if (!user || !user.isActive) throw new UnauthorizedException();
    // Token yang terbit sebelum password diganti / sesi dicabut paksa tidak berlaku lagi (tanpa menunggu
    // 15 menit masa berlakunya). Dibandingkan dalam milidetik (iatMs); token lama tanpa iatMs memakai iat.
    const issuedAtMs = payload.iatMs ?? (payload.iat ?? 0) * 1000;
    if (user.credentialsChangedAt && issuedAtMs < user.credentialsChangedAt.getTime()) {
      throw new UnauthorizedException();
    }
    req.user = { id: user.id, email: user.email, role: user.role, emailVerified: !!user.emailVerifiedAt };
    setRequestUser(user.id);
  }
}
