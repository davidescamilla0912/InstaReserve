import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ES_PUBLICA, RequestConContexto } from '../common/contexto';
import { PrismaService } from '../prisma/prisma.service';
import type { PayloadAccess } from './auth.service';

/**
 * Guard global: toda ruta exige un access token válido salvo las marcadas con @Publica().
 * Relee el usuario en cada petición para que desactivar a alguien tenga efecto inmediato.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(ES_PUBLICA, [ctx.getHandler(), ctx.getClass()])) return true;

    const req = ctx.switchToHttp().getRequest<RequestConContexto>();
    const [tipo, token] = (req.headers.authorization ?? '').split(' ');
    if (tipo !== 'Bearer' || !token) throw new UnauthorizedException('Falta el token de acceso');

    let payload: PayloadAccess;
    try {
      payload = await this.jwt.verifyAsync<PayloadAccess>(token);
    } catch {
      throw new UnauthorizedException('Token inválido o expirado');
    }

    const u = await this.prisma.usuario.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, nombre: true, esSuperadmin: true, activo: true },
    });
    if (!u || !u.activo) throw new UnauthorizedException('Usuario inactivo');
    req.usuario = { id: u.id, email: u.email, nombre: u.nombre, esSuperadmin: u.esSuperadmin };
    return true;
  }
}
