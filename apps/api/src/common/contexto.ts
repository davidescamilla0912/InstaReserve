import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { RolEmpresa } from '@prisma/client';
import type { Request } from 'express';

/** Usuario autenticado (lo coloca JwtAuthGuard en cada petición). */
export interface UsuarioActual {
  id: string;
  email: string;
  nombre: string;
  esSuperadmin: boolean;
}

export type RolEfectivo = RolEmpresa | 'superadmin';

/** Acceso resuelto a un evento (lo coloca EventoAccesoGuard). */
export interface AccesoEvento {
  empresaId: string;
  eventoId: string;
  rol: RolEfectivo;
}

export interface RequestConContexto extends Request {
  usuario?: UsuarioActual;
  acceso?: AccesoEvento;
}

export const ES_PUBLICA = 'es_publica';
/** Ruta sin autenticación (login, refresh, health). */
export const Publica = () => SetMetadata(ES_PUBLICA, true);

export const ROLES_EVENTO = 'roles_evento';
/** Roles de empresa permitidos en una ruta de evento. El super-admin siempre pasa. */
export const RolesEvento = (...roles: RolEmpresa[]) => SetMetadata(ROLES_EVENTO, roles);

export const Usuario = createParamDecorator((_: unknown, ctx: ExecutionContext): UsuarioActual => {
  const req = ctx.switchToHttp().getRequest<RequestConContexto>();
  if (!req.usuario) throw new Error('Usuario no resuelto: falta JwtAuthGuard');
  return req.usuario;
});

export const Acceso = createParamDecorator((_: unknown, ctx: ExecutionContext): AccesoEvento => {
  const req = ctx.switchToHttp().getRequest<RequestConContexto>();
  if (!req.acceso) throw new Error('Acceso no resuelto: falta EventoAccesoGuard');
  return req.acceso;
});

export const ClienteIp = createParamDecorator((_: unknown, ctx: ExecutionContext): string | null => {
  const req = ctx.switchToHttp().getRequest<Request>();
  return req.ip ?? null;
});
