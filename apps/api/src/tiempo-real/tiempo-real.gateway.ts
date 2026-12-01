import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { isUUID } from 'class-validator';
import type { Server, Socket } from 'socket.io';
import { AccesoService } from '../acceso/acceso.service';
import type { PayloadAccess } from '../auth/auth.service';
import type { UsuarioActual } from '../common/contexto';
import { PrismaService } from '../prisma/prisma.service';

export type EventoTiempoReal =
  | { tipo: 'mensaje.nuevo'; conversacionId: string; mensajeId: string }
  | { tipo: 'mensaje.actualizado'; conversacionId: string; mensajeId: string }
  | { tipo: 'conversacion.actualizada'; conversacionId: string }
  | { tipo: 'bot.escribiendo'; conversacionId: string; activo: boolean }
  | { tipo: 'alerta.nueva'; conversacionId: string; alertaId: string; alertaTipo: string }
  | { tipo: 'alertas.actualizadas' }
  | { tipo: 'kb.publicada'; version: number };

/** Se lee en cada conexión (no al importar el módulo, antes de que cargue el .env). */
const origenPermitido = (origen: string | undefined, cb: (err: Error | null, ok?: boolean) => void) => {
  const lista = (process.env.CORS_ORIGINS ?? 'http://localhost:3001').split(',').map((s) => s.trim()).filter(Boolean);
  cb(null, !origen || lista.includes(origen));
};

const REVALIDAR_MS = 60_000;

/**
 * Tiempo real con Socket.IO. Cada evento es una sala ("evento:<id>"):
 * el cliente se autentica con su access token y pide unirse; el permiso se
 * valida con las mismas reglas que la API REST. Los mensajes llevan solo ids:
 * el cliente vuelve a pedir los datos por REST (así la RLS sigue aplicando).
 *  - Al vencer el access token, el socket se desconecta (el cliente se reconecta con uno nuevo).
 *  - Cada minuto se revalida el acceso: si a alguien le quitan el evento, deja de recibir.
 * Con varias instancias se añade el adaptador de Redis (@socket.io/redis-adapter).
 */
@WebSocketGateway({ namespace: '/tiempo-real', cors: { origin: origenPermitido, credentials: true } })
@Injectable()
export class TiempoRealGateway implements OnGatewayConnection, OnGatewayInit, OnModuleDestroy {
  private readonly logger = new Logger('TiempoReal');
  private revalidador?: NodeJS.Timeout;
  @WebSocketServer() server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoService,
  ) {}

  afterInit(): void {
    this.revalidador = setInterval(() => void this.revalidar().catch((e) => this.logger.error(e)), REVALIDAR_MS);
    this.revalidador.unref();
  }

  onModuleDestroy(): void {
    if (this.revalidador) clearInterval(this.revalidador);
  }

  handleConnection(socket: Socket): void {
    // La validación es asíncrona: "unirse" espera a que termine (el cliente puede pedir la sala de inmediato)
    socket.data.autenticando = this.autenticar(socket);
  }

  private async autenticar(socket: Socket): Promise<void> {
    try {
      const token = String(socket.handshake.auth?.token ?? '');
      const p = await this.jwt.verifyAsync<PayloadAccess & { exp?: number }>(token);
      const u = await this.prisma.usuario.findUnique({ where: { id: p.sub }, select: { id: true, email: true, nombre: true, esSuperadmin: true, activo: true } });
      if (!u?.activo) throw new Error('inactivo');
      socket.data.usuario = { id: u.id, email: u.email, nombre: u.nombre, esSuperadmin: u.esSuperadmin } satisfies UsuarioActual;
      if (p.exp) {
        // Al vencer el token se pide reconectar: el cliente renueva la sesión y vuelve con uno nuevo
        const ms = p.exp * 1000 - Date.now();
        const t = setTimeout(() => {
          socket.emit('error_auth', { message: 'Sesión vencida' });
          socket.disconnect(true);
        }, Math.max(ms, 0));
        socket.once('disconnect', () => clearTimeout(t));
      }
    } catch {
      socket.emit('error_auth', { message: 'Sesión inválida' });
      socket.disconnect(true);
    }
  }

  @SubscribeMessage('unirse')
  async unirse(socket: Socket, body: { eventoId?: string }) {
    await socket.data.autenticando;
    const eventoId = body?.eventoId;
    if (!socket.data.usuario || typeof eventoId !== 'string' || !isUUID(eventoId)) return { ok: false };
    try {
      await this.acceso.resolverEvento(socket.data.usuario, eventoId);
      for (const sala of socket.rooms) if (sala.startsWith('evento:')) await socket.leave(sala);
      await socket.join(`evento:${eventoId}`);
      socket.data.eventoId = eventoId;
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  /** Saca de su sala a quien ya no tenga acceso (le quitaron el evento, lo desactivaron, empresa suspendida…). */
  private async revalidar(): Promise<void> {
    if (!this.server) return;
    const sockets = await this.server.fetchSockets();
    for (const s of sockets) {
      const usuario = s.data.usuario as UsuarioActual | undefined;
      const eventoId = s.data.eventoId as string | undefined;
      if (!usuario || !eventoId) continue;
      const u = await this.prisma.usuario.findUnique({ where: { id: usuario.id }, select: { activo: true } });
      const sigue = u?.activo && (await this.acceso.resolverEvento(usuario, eventoId).then(() => true).catch(() => false));
      if (!sigue) {
        s.emit('acceso_revocado', { eventoId });
        s.disconnect(true);
      }
    }
  }

  emitir(eventoId: string, e: EventoTiempoReal): void {
    this.server?.to(`evento:${eventoId}`).emit('evento', e);
  }
}
