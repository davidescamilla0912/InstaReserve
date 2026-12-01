import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { inicioDeMes, MAX_CARACTERES, mensajeSistema, pasarAPendiente, ventanaMeta } from './reglas';

export interface MensajeEntrante {
  canalId: string;
  /** PSID / IGSID del cliente en Meta */
  externalUserId: string;
  nombre?: string | null;
  username?: string | null;
  /** id del mensaje en Meta (mid): con él, un reenvío de Meta no se duplica */
  externalMessageId?: string | null;
  texto: string;
  adjuntos?: unknown[];
  recibidoAt?: Date;
}

export type MotivoSinBot = 'estado_humano' | 'estado_pendiente' | 'limite_conversacion' | 'cuota_mensual' | 'evento_inactivo';

export interface ResultadoEntrante {
  duplicado: boolean;
  empresaId: string;
  eventoId: string;
  conversacionId: string;
  mensajeId: string;
  /** true → el backend debe pasar el mensaje a N8N */
  debeResponderBot: boolean;
  motivoSinBot?: MotivoSinBot;
}

export interface RespuestaBot {
  texto: string;
  quickReplies?: string[];
  meta?: Record<string, unknown>;
  claveIdempotencia?: string;
  enRespuestaA?: string;
}

export type MotivoRechazo =
  | 'estado_humano' | 'estado_pendiente' | 'estado_cerrada'
  | 'limite_alcanzado' | 'cuota_agotada' | 'fuera_de_ventana' | 'texto_muy_largo';

export type ResultadoRespuestaBot =
  | { enviado: true; mensajeId: string; duplicado: boolean }
  | { enviado: false; motivo: MotivoRechazo };

/**
 * Solo estos datos de N8N se guardan en el mensaje. Claves internas (tag HUMAN_AGENT,
 * errorEnvio…) nunca pueden venir del bot: un flujo mal configurado no debe poder
 * enviar mensajes automáticos con la etiqueta reservada a personas.
 */
export function metaSegura(meta: Record<string, unknown> | undefined) {
  const m = meta ?? {};
  const out: Record<string, unknown> = {};
  if (typeof m.intencion === 'string') out.intencion = m.intencion.slice(0, 60);
  if (typeof m.confianza === 'number' && m.confianza >= 0 && m.confianza <= 1) out.confianza = m.confianza;
  if (Array.isArray(m.productos)) out.productos = m.productos.filter((x) => typeof x === 'string').slice(0, 20).map((x) => (x as string).slice(0, 60));
  if (typeof m.kbVersion === 'number') out.kbVersion = m.kbVersion;
  return out;
}

/** Botones rápidos válidos para Meta: texto no vacío, máximo 13. */
export const quickRepliesSeguras = (q: unknown) =>
  (Array.isArray(q) ? q : []).filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim()).slice(0, 13);

/** Respuestas del bot de los canales reales del evento en el mes (los simulados no consumen cuota). */
export function consumoMes(tx: Tx, eventoId: string) {
  return tx.mensaje.count({
    where: { eventoId, autor: 'bot', createdAt: { gte: inicioDeMes() }, conversacion: { canal: { simulado: false } } },
  });
}

/**
 * Registro central de mensajes. Lo usan el webhook de Meta (entrantes) y N8N
 * (respuestas del bot). Aquí viven las reglas que NO deben estar en N8N:
 *   - idempotencia (Meta reenvía; N8N reintenta)
 *   - el estado de la conversación decide si el bot habla
 *   - límite por conversación, cuota mensual y largo máximo por canal
 *   - ventana de 24 h de Meta
 *   - empresas suspendidas o en la papelera no reciben ni responden
 */
@Injectable()
export class MensajesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async registrarEntrante(input: MensajeEntrante): Promise<ResultadoEntrante> {
    // El canal dice a qué empresa y evento pertenece el mensaje (todavía no hay contexto de empresa)
    const canal = await this.prisma.sistema((tx) =>
      tx.canal.findUnique({
        where: { id: input.canalId },
        include: {
          evento: { select: { estado: true, limiteMsgsConversacion: true, cuotaMsgsMes: true } },
          empresa: { select: { estado: true, eliminadaAt: true } },
        },
      }),
    );
    if (!canal || canal.estado !== 'conectado' || canal.empresa.eliminadaAt || canal.empresa.estado !== 'activa') {
      throw new NotFoundException('Canal no conectado o empresa inactiva');
    }

    return this.prisma.enEmpresa(canal.empresaId, async (tx) => {
      const base = { empresaId: canal.empresaId, eventoId: canal.eventoId };

      // Serializa los mensajes de un mismo cliente: si llegan dos casi a la vez, el segundo
      // espera al primero (evita conversaciones duplicadas y respuestas en paralelo).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${canal.id}:${input.externalUserId}`}))`;

      if (input.externalMessageId) {
        const previo = await tx.mensaje.findUnique({ where: { externalId: input.externalMessageId } });
        if (previo) {
          return { ...base, duplicado: true, conversacionId: previo.conversacionId, mensajeId: previo.id, debeResponderBot: false };
        }
      }

      const contacto = await tx.contacto.upsert({
        where: { canalId_externalUserId: { canalId: canal.id, externalUserId: input.externalUserId } },
        create: { ...base, canalId: canal.id, externalUserId: input.externalUserId, nombre: input.nombre ?? null, username: input.username ?? null },
        update: { ...(input.nombre ? { nombre: input.nombre } : {}), ...(input.username ? { username: input.username } : {}) },
      });

      let conv = await tx.conversacion.findFirst({ where: { contactoId: contacto.id }, orderBy: { createdAt: 'desc' } });
      if (!conv) {
        const primera = await tx.pipelineEtapa.findFirst({ where: { eventoId: canal.eventoId }, orderBy: { orden: 'asc' } });
        conv = await tx.conversacion.create({ data: { ...base, contactoId: contacto.id, canalId: canal.id, etapaId: primera?.id } });
      } else if (conv.estado === 'cerrada') {
        conv = await tx.conversacion.update({ where: { id: conv.id }, data: { estado: 'bot', asignadoAId: null, pendienteDesde: null } });
        await mensajeSistema(tx, conv, 'Conversación reabierta por un mensaje nuevo del cliente');
      }

      const at = input.recibidoAt ?? new Date();
      const mensaje = await tx.mensaje.create({
        data: {
          ...base,
          conversacionId: conv.id,
          direccion: 'entrante',
          autor: 'contacto',
          texto: input.texto,
          adjuntos: (input.adjuntos ?? []) as Prisma.InputJsonValue,
          externalId: input.externalMessageId ?? null,
          createdAt: at,
        },
      });
      // Si Meta entrega tarde un mensaje viejo, la ventana de 24 h no retrocede
      const masReciente = !conv.ultimoEntranteAt || at > conv.ultimoEntranteAt;
      conv = await tx.conversacion.update({
        where: { id: conv.id },
        data: {
          noLeidos: { increment: 1 },
          ...(masReciente ? { ultimoEntranteAt: at } : {}),
          ...(!conv.ultimoMensajeAt || at > conv.ultimoMensajeAt ? { ultimoMensajeAt: at } : {}),
          // Si una persona atiende el chat, desde ahora el cliente espera su respuesta
          ...(conv.estado === 'humano' && !conv.pendienteDesde ? { pendienteDesde: at } : {}),
        },
      });

      const r = { ...base, duplicado: false, conversacionId: conv.id, mensajeId: mensaje.id };
      if (conv.estado !== 'bot') return { ...r, debeResponderBot: false, motivoSinBot: `estado_${conv.estado}` as MotivoSinBot };

      if (canal.evento.estado !== 'activo') {
        await pasarAPendiente(tx, conv, { tipo: 'palabra_clave', detalle: 'Mensaje recibido con el evento inactivo (el bot está apagado)', mensajeId: mensaje.id },
          'El bot está apagado para este evento: la conversación espera a una persona');
        return { ...r, debeResponderBot: false, motivoSinBot: 'evento_inactivo' };
      }
      if (conv.msgsBotCount >= canal.evento.limiteMsgsConversacion) {
        await pasarAPendiente(tx, conv,
          { tipo: 'limite', detalle: `La conversación llegó al límite de ${canal.evento.limiteMsgsConversacion} respuestas del bot`, mensajeId: mensaje.id },
          `Límite de ${canal.evento.limiteMsgsConversacion} respuestas del bot alcanzado: la conversación pasa a pendiente`);
        return { ...r, debeResponderBot: false, motivoSinBot: 'limite_conversacion' };
      }
      if (!canal.simulado && (await consumoMes(tx, canal.eventoId)) >= canal.evento.cuotaMsgsMes) {
        await pasarAPendiente(tx, conv,
          { tipo: 'limite', detalle: `El evento agotó su cuota mensual de ${canal.evento.cuotaMsgsMes} respuestas del bot`, mensajeId: mensaje.id },
          'Cuota mensual del bot agotada: la conversación pasa a pendiente');
        return { ...r, debeResponderBot: false, motivoSinBot: 'cuota_mensual' };
      }
      return { ...r, debeResponderBot: true };
    });
  }

  /**
   * Respuesta del bot (despachador o POST /api/v1/bot/conversaciones/{id}/respuestas).
   * Bloquea la fila de la conversación: si un asesor toma el control al mismo tiempo,
   * una operación espera a la otra y la respuesta del bot se descarta.
   */
  async registrarRespuestaBot(conversacionId: string, body: RespuestaBot): Promise<ResultadoRespuestaBot> {
    const empresaId = await this.empresaActivaDeConversacion(conversacionId);
    return this.prisma.enEmpresa(empresaId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM conversaciones WHERE id = ${conversacionId}::uuid FOR UPDATE`;

      // La clave es única por conversación: un mismo flujo de N8N atiende a todas las empresas
      const clave = body.claveIdempotencia ? `${conversacionId}:${body.claveIdempotencia}`.slice(0, 300) : null;
      if (clave) {
        const previo = await tx.mensaje.findUnique({ where: { claveIdempotencia: clave } });
        if (previo) return { enviado: true as const, mensajeId: previo.id, duplicado: true };
      }

      const conv = await tx.conversacion.findUniqueOrThrow({
        where: { id: conversacionId },
        include: { evento: { select: { limiteMsgsConversacion: true, cuotaMsgsMes: true } }, canal: { select: { tipo: true, simulado: true } } },
      });

      const rechazar = async (motivo: MotivoRechazo, alerta?: { tipo: 'limite' | 'bot_caido'; detalle: string }) => {
        if (alerta && conv.estado === 'bot') await pasarAPendiente(tx, conv, alerta, `El bot no pudo responder (${motivo.replace(/_/g, ' ')}): la conversación pasa a pendiente`);
        else await mensajeSistema(tx, conv, `Respuesta del bot descartada (${motivo.replace(/_/g, ' ')})`);
        await this.auditoria.registrar(tx, {
          empresaId, eventoId: conv.eventoId, actorTipo: 'bot', accion: 'respuesta_bot_descartada', entidad: 'conversacion', entidadId: conv.id, detalle: motivo,
        });
        return { enviado: false as const, motivo };
      };

      if (conv.estado !== 'bot') return rechazar(`estado_${conv.estado}` as MotivoRechazo);
      if (conv.msgsBotCount >= conv.evento.limiteMsgsConversacion) {
        return rechazar('limite_alcanzado', { tipo: 'limite', detalle: `La conversación llegó al límite de ${conv.evento.limiteMsgsConversacion} respuestas del bot` });
      }
      if (!conv.canal.simulado && (await consumoMes(tx, conv.eventoId)) >= conv.evento.cuotaMsgsMes) {
        return rechazar('cuota_agotada', { tipo: 'limite', detalle: `El evento agotó su cuota mensual de ${conv.evento.cuotaMsgsMes} respuestas del bot` });
      }
      if (ventanaMeta(conv.ultimoEntranteAt).estado !== 'abierta') {
        return rechazar('fuera_de_ventana', { tipo: 'limite', detalle: 'Pasaron más de 24 h desde el último mensaje del cliente: solo una persona puede responder' });
      }
      const max = MAX_CARACTERES[conv.canal.tipo] ?? 2000;
      if (body.texto.length > max) {
        return rechazar('texto_muy_largo', { tipo: 'bot_caido', detalle: `El bot generó una respuesta de ${body.texto.length} caracteres; ${conv.canal.tipo} acepta máximo ${max}` });
      }

      const ahora = new Date();
      const meta = metaSegura(body.meta);
      const mensaje = await tx.mensaje.create({
        data: {
          empresaId,
          eventoId: conv.eventoId,
          conversacionId: conv.id,
          direccion: 'saliente',
          autor: 'bot',
          texto: body.texto,
          meta: { ...meta, quickReplies: quickRepliesSeguras(body.quickReplies), enRespuestaA: body.enRespuestaA ?? null } as Prisma.InputJsonValue,
          estadoEnvio: 'pendiente',
          claveIdempotencia: clave,
          createdAt: ahora,
        },
      });
      await tx.conversacion.update({ where: { id: conv.id }, data: { msgsBotCount: { increment: 1 }, ultimoMensajeAt: ahora } });
      // Sin el texto: la auditoría es de solo inserción y no debe guardar datos personales que luego haya que suprimir
      await this.auditoria.registrar(tx, {
        empresaId, eventoId: conv.eventoId, actorTipo: 'bot', accion: 'respuesta_bot', entidad: 'mensaje', entidadId: mensaje.id,
        despues: { intencion: meta.intencion ?? null, confianza: meta.confianza ?? null, kbVersion: meta.kbVersion ?? null },
      });
      return { enviado: true as const, mensajeId: mensaje.id, duplicado: false };
    });
  }

  /** La empresa debe existir, estar activa y fuera de la papelera para que el bot actúe. */
  async empresaActivaDeConversacion(id: string): Promise<string> {
    const c = await this.prisma.sistema((tx) =>
      tx.conversacion.findUnique({ where: { id }, select: { empresaId: true, empresa: { select: { estado: true, eliminadaAt: true } } } }),
    );
    if (!c || c.empresa.eliminadaAt || c.empresa.estado !== 'activa') throw new NotFoundException('Conversación no encontrada');
    return c.empresaId;
  }
}
