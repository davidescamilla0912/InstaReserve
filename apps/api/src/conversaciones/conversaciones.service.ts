import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Mensaje, Prisma } from '@prisma/client';
import { isUUID } from 'class-validator';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { AccesoEvento, UsuarioActual } from '../common/contexto';
import { MetaEnvioService } from '../meta/meta-envio.service';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { TiempoRealGateway } from '../tiempo-real/tiempo-real.gateway';
import { ActualizarConversacionDto, ListarConversacionesQuery, ListarMensajesQuery } from './conversaciones.dto';
import { MAX_CARACTERES, mensajeSistema, tomarControl, ventanaMeta } from './reglas';

/** Cursor opaco "fecha|id" en base64url: paginación estable aunque lleguen mensajes nuevos. */
const cursor = {
  crear: (fecha: Date, id: string) => Buffer.from(`${fecha.toISOString()}|${id}`).toString('base64url'),
  leer: (c: string): { fecha: Date; id: string } => {
    const [iso, id] = Buffer.from(c, 'base64url').toString().split('|');
    const fecha = new Date(iso);
    if (!id || !isUUID(id) || Number.isNaN(fecha.getTime())) throw new BadRequestException('Cursor inválido');
    return { fecha, id };
  },
};

const incluirListado = {
  contacto: { select: { id: true, nombre: true, username: true, suprimidoAt: true } },
  canal: { select: { id: true, tipo: true, nombre: true } },
  etiquetas: { select: { etiqueta: { select: { id: true, nombre: true, color: true } } } },
  mensajes: { where: { autor: { not: 'sistema' as const } }, orderBy: { createdAt: 'desc' as const }, take: 1, select: { texto: true, autor: true, createdAt: true } },
} satisfies Prisma.ConversacionInclude;

type ConvListado = Prisma.ConversacionGetPayload<{ include: typeof incluirListado }>;

@Injectable()
export class ConversacionesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly tiempoReal: TiempoRealGateway,
    private readonly envio: MetaEnvioService,
  ) {}

  private avisar(acceso: AccesoEvento, conversacionId: string) {
    this.tiempoReal.emitir(acceso.eventoId, { tipo: 'conversacion.actualizada', conversacionId });
  }

  /* ------------------------------------------------------------- bandeja */

  listar(acceso: AccesoEvento, usuario: UsuarioActual, f: ListarConversacionesQuery) {
    const limite = f.limite ?? 30;
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      const where: Prisma.ConversacionWhereInput = { eventoId: acceso.eventoId };
      if (f.canalId) where.canalId = f.canalId;
      if (f.etapaId) where.etapaId = f.etapaId;
      if (f.mias) where.asignadoAId = usuario.id;
      if (f.etiquetaId) where.etiquetas = { some: { etiquetaId: f.etiquetaId } };
      const q = f.q?.trim();
      if (q) {
        where.OR = [
          { contacto: { nombre: { contains: q, mode: 'insensitive' } } },
          { contacto: { username: { contains: q, mode: 'insensitive' } } },
          { mensajes: { some: { texto: { contains: q, mode: 'insensitive' } } } },
        ];
      }
      // Los conteos por estado ignoran el filtro de estado (son las pestañas de la bandeja)
      const conteosRaw = await tx.conversacion.groupBy({ by: ['estado'], where, _count: { _all: true } });
      const conteos = { bot: 0, humano: 0, pendiente: 0, cerrada: 0 };
      conteosRaw.forEach((c) => (conteos[c.estado] = c._count._all));

      const filtro: Prisma.ConversacionWhereInput = { ...where, ...(f.estado ? { estado: f.estado } : {}) };
      if (f.cursor) {
        const c = cursor.leer(f.cursor);
        filtro.AND = [{ OR: [{ ultimoMensajeAt: { lt: c.fecha } }, { ultimoMensajeAt: c.fecha, id: { lt: c.id } }] }];
      }
      const filas = await tx.conversacion.findMany({
        where: filtro,
        orderBy: [{ ultimoMensajeAt: 'desc' }, { id: 'desc' }],
        take: limite + 1,
        include: incluirListado,
      });
      const hayMas = filas.length > limite;
      const pagina = filas.slice(0, limite);
      const ultimo = pagina[pagina.length - 1];
      const nombres = await this.nombresUsuarios(tx, pagina.map((c) => c.asignadoAId));
      return {
        items: pagina.map((c) => this.aItem(c, nombres)),
        siguienteCursor: hayMas && ultimo?.ultimoMensajeAt ? cursor.crear(ultimo.ultimoMensajeAt, ultimo.id) : null,
        conteos,
      };
    });
  }

  detalle(acceso: AccesoEvento, id: string) {
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      const c = await this.cargar(tx, acceso, id, {
        ...incluirListado,
        contacto: { select: { id: true, nombre: true, username: true, email: true, telefono: true, externalUserId: true, suprimidoAt: true, createdAt: true } },
        etapa: { select: { id: true, clave: true, nombre: true, esConversion: true } },
        evento: { select: { limiteMsgsConversacion: true } },
        alertas: { orderBy: { createdAt: 'desc' }, take: 20 },
      });
      const nombres = await this.nombresUsuarios(tx, [c.asignadoAId]);
      return {
        ...this.aItem(c as unknown as ConvListado, nombres),
        contacto: { ...c.contacto, suprimido: !!c.contacto.suprimidoAt },
        etapa: c.etapa,
        alertas: c.alertas,
        memoria: c.memoria,
        tomadoAt: c.tomadoAt,
        huboHumano: c.huboHumano,
        limite: { usados: c.msgsBotCount, maximo: c.evento.limiteMsgsConversacion, restantes: Math.max(0, c.evento.limiteMsgsConversacion - c.msgsBotCount) },
        ventana: ventanaMeta(c.ultimoEntranteAt),
      };
    });
  }

  /** Historial de la más reciente hacia atrás; cada página viene en orden cronológico. */
  mensajes(acceso: AccesoEvento, id: string, f: ListarMensajesQuery) {
    const limite = f.limite ?? 50;
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      await this.cargar(tx, acceso, id);
      const where: Prisma.MensajeWhereInput = { conversacionId: id };
      if (f.antesDe) {
        const c = cursor.leer(f.antesDe);
        where.OR = [{ createdAt: { lt: c.fecha } }, { createdAt: c.fecha, id: { lt: c.id } }];
      }
      const filas = await tx.mensaje.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limite + 1 });
      const hayMas = filas.length > limite;
      const pagina = filas.slice(0, limite).reverse();
      const nombres = await this.nombresUsuarios(tx, pagina.map((m) => m.usuarioId));
      return {
        items: pagina.map((m) => this.aMensaje(m, nombres)),
        anteriorCursor: hayMas && pagina[0] ? cursor.crear(pagina[0].createdAt, pagina[0].id) : null,
      };
    });
  }

  marcarLeido(acceso: AccesoEvento, id: string) {
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      await this.cargar(tx, acceso, id);
      await tx.conversacion.update({ where: { id }, data: { noLeidos: 0 } });
    }).then(() => this.avisar(acceso, id));
  }

  /* ------------------------------------------------- acciones del asesor */

  /**
   * Respuesta de una persona. Si el bot (u otro asesor) tenía el chat, escribir
   * toma el control automáticamente: nadie tiene que acordarse de pulsar el botón.
   * El envío real a Meta lo hace la fase (c); aquí queda en estado "pendiente".
   */
  enviarComoAsesor(acceso: AccesoEvento, usuario: UsuarioActual, id: string, texto: string, ip: string | null) {
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM conversaciones WHERE id = ${id}::uuid FOR UPDATE`;
      const conv = await this.cargar(tx, acceso, id, { canal: { select: { tipo: true } }, contacto: { select: { suprimidoAt: true } } });
      if (conv.contacto.suprimidoAt) throw new UnprocessableEntityException('Los datos de este contacto fueron suprimidos: no se le puede escribir');

      const max = MAX_CARACTERES[conv.canal.tipo] ?? 2000;
      if (texto.length > max) throw new BadRequestException(`El mensaje supera los ${max} caracteres que permite ${conv.canal.tipo}`);

      const ventana = ventanaMeta(conv.ultimoEntranteAt);
      if (ventana.estado === 'cerrada') {
        throw new UnprocessableEntityException('Pasaron más de 7 días desde el último mensaje del cliente: Meta no permite escribirle hasta que vuelva a hablar.');
      }

      if (conv.estado !== 'humano' || conv.asignadoAId !== usuario.id) {
        await tomarControl(tx, this.auditoria, conv, usuario, { automatico: true, ip });
      }

      const ahora = new Date();
      const mensaje = await tx.mensaje.create({
        data: {
          empresaId: conv.empresaId, eventoId: conv.eventoId, conversacionId: conv.id,
          direccion: 'saliente', autor: 'asesor', usuarioId: usuario.id, texto, estadoEnvio: 'pendiente',
          // Entre 24 h y 7 días, Meta solo acepta respuestas humanas con esta etiqueta
          meta: ventana.estado === 'human_agent' ? { tag: 'HUMAN_AGENT' } : Prisma.DbNull,
          createdAt: ahora,
        },
      });
      await tx.conversacion.update({ where: { id: conv.id }, data: { ultimoMensajeAt: ahora, pendienteDesde: null, noLeidos: 0 } });
      // Responder atiende las alertas abiertas de la conversación
      await tx.alerta.updateMany({ where: { conversacionId: conv.id, estado: 'abierta' }, data: { estado: 'atendida', atendidaPorId: usuario.id, atendidaAt: ahora } });
      return this.aMensaje(mensaje, new Map([[usuario.id, usuario.nombre]]));
    }).then(async (m) => {
      this.tiempoReal.emitir(acceso.eventoId, { tipo: 'mensaje.nuevo', conversacionId: id, mensajeId: m.id });
      this.avisar(acceso, id);
      this.tiempoReal.emitir(acceso.eventoId, { tipo: 'alertas.actualizadas' });
      await this.envio.enviar(m.id).catch(() => undefined); // el trabajo de reenvío lo reintenta
      return m;
    });
  }

  /* -------------------------------------------- control humano / bot */

  /** Botón "Tomar control": el bot queda en silencio en este chat. */
  tomarControlManual(acceso: AccesoEvento, usuario: UsuarioActual, id: string, ip: string | null) {
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM conversaciones WHERE id = ${id}::uuid FOR UPDATE`;
      const conv = await this.cargar(tx, acceso, id);
      if (conv.estado === 'humano' && conv.asignadoAId === usuario.id) return;
      await tomarControl(tx, this.auditoria, conv, usuario, { automatico: false, ip });
    }).then(() => this.avisar(acceso, id));
  }

  /** "Devolver al bot": el bot vuelve a responder los próximos mensajes. */
  devolverAlBot(acceso: AccesoEvento, usuario: UsuarioActual, id: string, ip: string | null) {
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      const conv = await this.cargar(tx, acceso, id);
      if (conv.estado === 'bot') return;
      await tx.conversacion.update({ where: { id }, data: { estado: 'bot', asignadoAId: null, pendienteDesde: null } });
      await mensajeSistema(tx, conv, `${usuario.nombre} devolvió la conversación al bot`);
      await this.auditoria.registrar(tx, {
        empresaId: acceso.empresaId, eventoId: acceso.eventoId, actorId: usuario.id, ip, accion: 'devolver_bot',
        entidad: 'conversacion', entidadId: id, antes: { estado: conv.estado }, despues: { estado: 'bot' },
      });
    }).then(() => this.avisar(acceso, id));
  }

  cerrar(acceso: AccesoEvento, usuario: UsuarioActual, id: string, ip: string | null) {
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      const conv = await this.cargar(tx, acceso, id);
      if (conv.estado === 'cerrada') return;
      await tx.conversacion.update({ where: { id }, data: { estado: 'cerrada', pendienteDesde: null } });
      await mensajeSistema(tx, conv, `${usuario.nombre} cerró la conversación`);
      await this.auditoria.registrar(tx, {
        empresaId: acceso.empresaId, eventoId: acceso.eventoId, actorId: usuario.id, ip, accion: 'cerrar_conversacion',
        entidad: 'conversacion', entidadId: id, antes: { estado: conv.estado }, despues: { estado: 'cerrada' },
      });
    }).then(() => this.avisar(acceso, id));
  }

  /* ------------------------------------------------------------ alertas */

  listarAlertas(acceso: AccesoEvento, f: { estado?: 'abierta' | 'atendida'; tipo?: string; limite?: number }) {
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      const where: Prisma.AlertaWhereInput = { eventoId: acceso.eventoId };
      if (f.estado) where.estado = f.estado;
      if (f.tipo) where.tipo = f.tipo as Prisma.AlertaWhereInput['tipo'];
      const [items, abiertas] = await Promise.all([
        tx.alerta.findMany({
          where, orderBy: { createdAt: 'desc' }, take: Math.min(f.limite ?? 100, 300),
          include: { conversacion: { select: { id: true, estado: true, contacto: { select: { nombre: true, username: true } }, canal: { select: { tipo: true } } } } },
        }),
        tx.alerta.count({ where: { eventoId: acceso.eventoId, estado: 'abierta' } }),
      ]);
      const nombres = await this.nombresUsuarios(tx, items.map((a) => a.atendidaPorId));
      return {
        abiertas,
        items: items.map((a) => ({ ...a, atendidaPor: a.atendidaPorId ? { id: a.atendidaPorId, nombre: nombres.get(a.atendidaPorId) ?? null } : null })),
      };
    });
  }

  atenderAlerta(acceso: AccesoEvento, usuario: UsuarioActual, alertaId: string, ip: string | null) {
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      const a = await tx.alerta.findFirst({ where: { id: alertaId, eventoId: acceso.eventoId } });
      if (!a) throw new NotFoundException('Alerta no encontrada');
      if (a.estado === 'atendida') return;
      await tx.alerta.update({ where: { id: alertaId }, data: { estado: 'atendida', atendidaPorId: usuario.id, atendidaAt: new Date() } });
      await this.auditoria.registrar(tx, {
        empresaId: acceso.empresaId, eventoId: acceso.eventoId, actorId: usuario.id, ip, accion: 'atender_alerta',
        entidad: 'alerta', entidadId: alertaId, detalle: a.tipo,
      });
    }).then(() => this.tiempoReal.emitir(acceso.eventoId, { tipo: 'alertas.actualizadas' }));
  }

  actualizar(acceso: AccesoEvento, usuario: UsuarioActual, id: string, dto: ActualizarConversacionDto, ip: string | null) {
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      const conv = await this.cargar(tx, acceso, id, { etapa: { select: { nombre: true } } });
      const data: Prisma.ConversacionUncheckedUpdateInput = {};
      const antes: Record<string, unknown> = {};
      const despues: Record<string, unknown> = {};

      if (dto.etapaId !== undefined && dto.etapaId !== conv.etapaId) {
        const etapa = await tx.pipelineEtapa.findFirst({ where: { id: dto.etapaId, eventoId: acceso.eventoId } });
        if (!etapa) throw new BadRequestException('Esa etapa no pertenece a este evento');
        data.etapaId = etapa.id;
        antes.etapa = conv.etapa?.nombre ?? null;
        despues.etapa = etapa.nombre;
      }

      if (dto.asignadoAId !== undefined && dto.asignadoAId !== conv.asignadoAId) {
        const esAdmin = acceso.rol !== 'asesor';
        const propio = dto.asignadoAId === usuario.id || (dto.asignadoAId === null && conv.asignadoAId === usuario.id);
        if (!esAdmin && !propio) throw new ForbiddenException('Un asesor solo puede asignarse o quitarse a sí mismo');
        if (dto.asignadoAId) await this.validarAsignable(tx, acceso, dto.asignadoAId);
        data.asignadoAId = dto.asignadoAId;
        antes.asignadoA = conv.asignadoAId;
        despues.asignadoA = dto.asignadoAId;
      }

      if (!Object.keys(data).length) return;
      await tx.conversacion.update({ where: { id }, data });
      await this.auditoria.registrar(tx, {
        empresaId: acceso.empresaId, eventoId: acceso.eventoId, actorId: usuario.id, ip,
        accion: 'editar_conversacion', entidad: 'conversacion', entidadId: id, antes, despues,
      });
    }).then(() => {
      this.avisar(acceso, id);
      return this.detalle(acceso, id);
    });
  }

  ponerEtiqueta(acceso: AccesoEvento, usuario: UsuarioActual, id: string, etiquetaId: string, ip: string | null) {
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      await this.cargar(tx, acceso, id);
      const etiqueta = await tx.etiqueta.findFirst({ where: { id: etiquetaId, empresaId: acceso.empresaId } });
      if (!etiqueta) throw new BadRequestException('Esa etiqueta no existe en esta empresa');
      await tx.conversacionEtiqueta.upsert({
        where: { conversacionId_etiquetaId: { conversacionId: id, etiquetaId } },
        create: { conversacionId: id, etiquetaId, empresaId: acceso.empresaId },
        update: {},
      });
      await this.auditoria.registrar(tx, {
        empresaId: acceso.empresaId, eventoId: acceso.eventoId, actorId: usuario.id, ip,
        accion: 'poner_etiqueta', entidad: 'conversacion', entidadId: id, detalle: etiqueta.nombre,
      });
    }).then(() => this.avisar(acceso, id));
  }

  quitarEtiqueta(acceso: AccesoEvento, usuario: UsuarioActual, id: string, etiquetaId: string, ip: string | null) {
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      await this.cargar(tx, acceso, id);
      const { count } = await tx.conversacionEtiqueta.deleteMany({ where: { conversacionId: id, etiquetaId } });
      if (count) {
        await this.auditoria.registrar(tx, {
          empresaId: acceso.empresaId, eventoId: acceso.eventoId, actorId: usuario.id, ip,
          accion: 'quitar_etiqueta', entidad: 'conversacion', entidadId: id, detalle: etiquetaId,
        });
      }
    }).then(() => this.avisar(acceso, id));
  }

  /* ------------------------------------------------------------- helpers */

  /** Carga una conversación del evento; 404 si es de otro evento (aunque sea de la misma empresa). */
  private async cargar<I extends Prisma.ConversacionInclude>(tx: Tx, acceso: AccesoEvento, id: string, include?: I) {
    const c = await tx.conversacion.findFirst({ where: { id, eventoId: acceso.eventoId }, include });
    if (!c) throw new NotFoundException('Conversación no encontrada');
    return c as Prisma.ConversacionGetPayload<{ include: I }>;
  }

  /** Solo se asigna a quien puede ver el evento: un admin de la empresa o un asesor asignado a él. */
  private async validarAsignable(tx: Tx, acceso: AccesoEvento, usuarioId: string) {
    const m = await tx.membresia.findUnique({ where: { usuarioId_empresaId: { usuarioId, empresaId: acceso.empresaId } } });
    const ok = m && (m.rol === 'admin_empresa' || (await tx.usuarioEvento.count({ where: { usuarioId, eventoId: acceso.eventoId } })) > 0);
    if (!ok) throw new BadRequestException('Ese usuario no tiene acceso a este evento');
  }

  private async nombresUsuarios(tx: Tx, ids: Array<string | null>): Promise<Map<string, string>> {
    const unicos = [...new Set(ids.filter((x): x is string => !!x))];
    if (!unicos.length) return new Map();
    const us = await tx.usuario.findMany({ where: { id: { in: unicos } }, select: { id: true, nombre: true } });
    return new Map(us.map((u) => [u.id, u.nombre]));
  }

  private aItem(c: ConvListado, nombres: Map<string, string>) {
    const ultimo = c.mensajes[0];
    return {
      id: c.id,
      estado: c.estado,
      etapaId: c.etapaId,
      asignadoA: c.asignadoAId ? { id: c.asignadoAId, nombre: nombres.get(c.asignadoAId) ?? null } : null,
      noLeidos: c.noLeidos,
      msgsBotCount: c.msgsBotCount,
      pendienteDesde: c.pendienteDesde,
      ultimoMensajeAt: c.ultimoMensajeAt,
      createdAt: c.createdAt,
      contacto: { id: c.contacto.id, nombre: c.contacto.nombre, username: c.contacto.username, suprimido: !!c.contacto.suprimidoAt },
      canal: c.canal,
      etiquetas: c.etiquetas.map((e) => e.etiqueta),
      ultimoMensaje: ultimo ? { texto: ultimo.texto, autor: ultimo.autor, createdAt: ultimo.createdAt } : null,
    };
  }

  private aMensaje(m: Mensaje, nombres: Map<string, string>) {
    return {
      id: m.id,
      direccion: m.direccion,
      autor: m.autor,
      usuario: m.usuarioId ? { id: m.usuarioId, nombre: nombres.get(m.usuarioId) ?? null } : null,
      texto: m.texto,
      adjuntos: m.adjuntos,
      meta: m.meta,
      estadoEnvio: m.estadoEnvio,
      createdAt: m.createdAt,
    };
  }
}
