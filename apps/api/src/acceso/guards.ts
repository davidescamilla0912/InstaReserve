import { BadRequestException, CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolEmpresa } from '@prisma/client';
import { isUUID } from 'class-validator';
import { RequestConContexto, ROLES_EVENTO } from '../common/contexto';
import { AccesoService } from './acceso.service';

/** Solo super-admin (portal interno). */
@Injectable()
export class SuperadminGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<RequestConContexto>();
    if (!req.usuario?.esSuperadmin) throw new ForbiddenException('Solo para super-admin');
    return true;
  }
}

/**
 * Rutas /eventos/:eventoId/*: valida que el usuario vea ese evento y, si la ruta
 * lo pide con @RolesEvento(...), que tenga el rol. Deja el acceso en req.acceso
 * (empresaId incluido) para que el servicio abra la transacción enEmpresa().
 */
@Injectable()
export class EventoAccesoGuard implements CanActivate {
  constructor(
    private readonly acceso: AccesoService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<RequestConContexto>();
    const eventoId = req.params.eventoId;
    if (typeof eventoId !== 'string' || !isUUID(eventoId)) throw new BadRequestException('eventoId inválido');
    const acceso = await this.acceso.resolverEvento(req.usuario!, eventoId);

    const roles = this.reflector.getAllAndOverride<RolEmpresa[] | undefined>(ROLES_EVENTO, [ctx.getHandler(), ctx.getClass()]);
    if (roles?.length && acceso.rol !== 'superadmin' && !roles.includes(acceso.rol)) {
      throw new ForbiddenException('Tu rol no permite esta acción');
    }
    req.acceso = acceso;
    return true;
  }
}
