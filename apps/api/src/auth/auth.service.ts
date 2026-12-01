import { BadRequestException, ForbiddenException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AccesoService } from '../acceso/acceso.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { UsuarioActual } from '../common/contexto';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { dummyHash, hashPassword, verifyPassword } from './password';

export interface ParTokens {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
}

export interface PayloadAccess {
  sub: string;
  sa: boolean;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
/** Vida máxima de una sesión desde el login, aunque se renueve. */
const SESION_MAX_DIAS = 90;
/** "mariana@academianova.test" → "ma***@academianova.test" */
export const enmascarar = (email: string) => {
  const [u, d] = String(email).split('@');
  return `${(u ?? '').slice(0, 2)}***@${(d ?? '').slice(0, 60)}`;
};
const CREDENCIALES_INVALIDAS = 'Correo o contraseña incorrectos';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly acceso: AccesoService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async login(email: string, password: string, ip: string | null, userAgent?: string) {
    const usuario = await this.prisma.usuario.findUnique({ where: { email: email.trim().toLowerCase() } });
    // Siempre se calcula un hash, exista o no el usuario: el tiempo de respuesta no revela qué correos existen.
    const ok = await verifyPassword(password, usuario?.passwordHash ?? (await dummyHash()));
    if (!usuario || !ok || !usuario.activo) {
      // El correo va enmascarado: los logs no deben guardar datos personales completos
      this.logger.warn(`Login fallido para ${enmascarar(email)} desde ${ip ?? '?'}`);
      throw new UnauthorizedException(CREDENCIALES_INVALIDAS);
    }
    // Solo después de validar la contraseña: a quien no la sabe no se le revela nada de la cuenta
    const motivo = await this.motivoSinAcceso(usuario.id, usuario.esSuperadmin);
    if (motivo) throw new ForbiddenException(motivo);

    const tokens = await this.prisma.sistema(async (tx) => {
      await tx.usuario.update({ where: { id: usuario.id }, data: { ultimoLoginAt: new Date() } });
      await this.auditoria.registrar(tx, { actorId: usuario.id, accion: 'login', entidad: 'usuario', entidadId: usuario.id, ip });
      return this.emitir(usuario.id, usuario.esSuperadmin, randomUUID(), ip, userAgent, tx);
    });
    const { sesionId: _s, ...publico } = tokens;
    void _s;
    return { ...publico, usuario: await this.perfil(this.aActual(usuario)) };
  }

  /** Cambia la propia contraseña y cierra todas las sesiones abiertas (en otros equipos también). */
  async cambiarClave(usuario: UsuarioActual, actual: string, nueva: string, ip: string | null, userAgent?: string): Promise<ParTokens> {
    const u = await this.prisma.usuario.findUniqueOrThrow({ where: { id: usuario.id } });
    if (!(await verifyPassword(actual, u.passwordHash))) throw new UnauthorizedException('La contraseña actual no es correcta');
    if (actual === nueva) throw new BadRequestException('La nueva contraseña debe ser distinta');
    const hash = await hashPassword(nueva);
    return this.prisma.sistema(async (tx) => {
      await tx.usuario.update({ where: { id: u.id }, data: { passwordHash: hash } });
      await tx.sesion.updateMany({ where: { usuarioId: u.id, revocadaAt: null }, data: { revocadaAt: new Date() } });
      await this.auditoria.registrar(tx, { actorId: u.id, accion: 'cambiar_clave', entidad: 'usuario', entidadId: u.id, ip });
      const { sesionId: _s, ...t } = await this.emitir(u.id, u.esSuperadmin, randomUUID(), ip, userAgent, tx);
      void _s;
      return t;
    });
  }

  /**
   * Rotación de refresh tokens: cada uso entrega uno nuevo y revoca el anterior.
   * Si llega un token ya rotado, alguien lo copió: se revoca toda la familia.
   */
  async refresh(refreshToken: string, ip: string | null, userAgent?: string): Promise<ParTokens> {
    const sesion = await this.prisma.sesion.findUnique({ where: { tokenHash: sha256(refreshToken) }, include: { usuario: true } });
    if (!sesion) throw new UnauthorizedException('Sesión inválida');

    if (sesion.revocadaAt) {
      await this.prisma.sesion.updateMany({ where: { familia: sesion.familia, revocadaAt: null }, data: { revocadaAt: new Date() } });
      this.logger.warn(`Reutilización de refresh token detectada (usuario ${sesion.usuarioId}); familia revocada`);
      throw new UnauthorizedException('Sesión inválida');
    }
    if (sesion.expiraAt < new Date() || !sesion.usuario.activo) throw new UnauthorizedException('Sesión expirada');
    // Vida máxima de una sesión, aunque se renueve todos los días: luego hay que volver a escribir la contraseña
    const inicio = await this.prisma.sesion.findFirst({ where: { familia: sesion.familia }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
    if (inicio && Date.now() - inicio.createdAt.getTime() > SESION_MAX_DIAS * 86_400_000) {
      await this.prisma.sesion.updateMany({ where: { familia: sesion.familia, revocadaAt: null }, data: { revocadaAt: new Date() } });
      throw new UnauthorizedException('Sesión expirada');
    }
    const motivo = await this.motivoSinAcceso(sesion.usuarioId, sesion.usuario.esSuperadmin);
    if (motivo) {
      await this.prisma.sesion.update({ where: { id: sesion.id }, data: { revocadaAt: new Date() } });
      throw new ForbiddenException(motivo);
    }

    return this.prisma.$transaction(async (tx) => {
      // updateMany con revocadaAt: null evita que dos refresh simultáneos con el mismo token ganen ambos
      const { count } = await tx.sesion.updateMany({ where: { id: sesion.id, revocadaAt: null }, data: { revocadaAt: new Date() } });
      if (count === 0) {
        // Dos usos simultáneos del mismo token: uno de ellos no es el usuario legítimo → se cierra toda la familia
        await tx.sesion.updateMany({ where: { familia: sesion.familia, revocadaAt: null }, data: { revocadaAt: new Date() } });
        this.logger.warn(`Uso simultáneo de un refresh token (usuario ${sesion.usuarioId}); familia revocada`);
        return null;
      }
      const nuevo = await this.emitir(sesion.usuarioId, sesion.usuario.esSuperadmin, sesion.familia, ip, userAgent, tx);
      await tx.sesion.update({ where: { id: sesion.id }, data: { reemplazadaPor: nuevo.sesionId } });
      return { accessToken: nuevo.accessToken, expiresIn: nuevo.expiresIn, refreshToken: nuevo.refreshToken };
    }).then((r) => {
      if (!r) throw new UnauthorizedException('Sesión inválida');
      return r;
    });
  }

  async logout(refreshToken: string): Promise<void> {
    await this.prisma.sesion.updateMany({ where: { tokenHash: sha256(refreshToken), revocadaAt: null }, data: { revocadaAt: new Date() } });
  }

  /** Perfil + empresas + eventos visibles (lo que el front necesita para armar el menú). */
  async perfil(usuario: UsuarioActual) {
    const [membresias, eventos] = await Promise.all([this.acceso.membresias(usuario.id), this.acceso.eventosVisibles(usuario)]);
    return {
      id: usuario.id,
      email: usuario.email,
      nombre: usuario.nombre,
      esSuperadmin: usuario.esSuperadmin,
      empresas: membresias.map((m) => ({ id: m.empresaId, nombre: m.empresaNombre, rol: m.rol })),
      eventos,
    };
  }

  /**
   * Por qué un usuario no puede entrar aunque su contraseña sea correcta.
   * null = puede entrar. El super-admin siempre puede.
   */
  private async motivoSinAcceso(usuarioId: string, esSuperadmin: boolean): Promise<string | null> {
    if (esSuperadmin) return null;
    const ms = await this.prisma.sistema((tx) =>
      tx.membresia.findMany({ where: { usuarioId }, select: { empresa: { select: { estado: true, eliminadaAt: true } } } }),
    );
    if (!ms.length) return 'Tu usuario no tiene acceso a ninguna empresa. Contacta a tu administrador.';
    if (!ms.some((m) => m.empresa.estado === 'activa' && !m.empresa.eliminadaAt)) {
      return 'Tu empresa está suspendida. Contacta al administrador de InstaReserve.';
    }
    return null;
  }

  private aActual(u: { id: string; email: string; nombre: string; esSuperadmin: boolean }): UsuarioActual {
    return { id: u.id, email: u.email, nombre: u.nombre, esSuperadmin: u.esSuperadmin };
  }

  private async emitir(
    usuarioId: string,
    esSuperadmin: boolean,
    familia: string,
    ip: string | null,
    userAgent: string | undefined,
    tx: Pick<PrismaService, 'sesion'> = this.prisma,
  ) {
    const ttl = this.config.get('JWT_ACCESS_TTL_SECONDS', { infer: true });
    const payload: PayloadAccess = { sub: usuarioId, sa: esSuperadmin };
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: ttl });
    const refreshToken = randomBytes(48).toString('base64url');
    const dias = this.config.get('REFRESH_TTL_DAYS', { infer: true });
    const sesion = await tx.sesion.create({
      data: {
        usuarioId,
        familia,
        tokenHash: sha256(refreshToken),
        expiraAt: new Date(Date.now() + dias * 86_400_000),
        ip,
        userAgent: userAgent?.slice(0, 300),
      },
    });
    return { accessToken, expiresIn: ttl, refreshToken, sesionId: sesion.id };
  }
}
