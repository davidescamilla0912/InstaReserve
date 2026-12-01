import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { CifradoService } from '../common/cifrado';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { TiempoRealGateway } from '../tiempo-real/tiempo-real.gateway';

/**
 * Envía a Meta (Instagram / Messenger) los mensajes salientes en estado "pendiente".
 * Canales simulados (o sin token): se marcan como enviados sin salir a internet,
 * así todo el flujo se puede probar con el simulador.
 */
@Injectable()
export class MetaEnvioService {
  private readonly logger = new Logger('MetaEnvio');

  constructor(
    private readonly prisma: PrismaService,
    private readonly cifrado: CifradoService,
    private readonly config: ConfigService<Env, true>,
    private readonly tiempoReal: TiempoRealGateway,
  ) {}

  async enviar(mensajeId: string): Promise<void> {
    const m = await this.prisma.sistema((tx) =>
      tx.mensaje.findUnique({
        where: { id: mensajeId },
        include: { conversacion: { include: { canal: true, contacto: { select: { externalUserId: true } } } } },
      }),
    );
    if (!m || m.estadoEnvio !== 'pendiente') return;
    // Reclamo atómico: si dos procesos intentan enviar el mismo mensaje, solo uno lo hace
    const { count } = await this.prisma.enEmpresa(m.empresaId, (tx) =>
      tx.mensaje.updateMany({ where: { id: m.id, estadoEnvio: 'pendiente' }, data: { estadoEnvio: 'enviando' } }),
    );
    if (count === 0) return;
    const { canal, contacto } = m.conversacion;
    const metaGuardada = (m.meta ?? {}) as { tag?: string; quickReplies?: string[] };
    // La etiqueta HUMAN_AGENT solo es válida para mensajes escritos por una persona
    const meta = { quickReplies: metaGuardada.quickReplies, tag: m.autor === 'asesor' ? metaGuardada.tag : undefined };

    let estado: 'enviado' | 'fallido' = 'enviado';
    let externalId: string | null = null;
    let error: string | null = null;

    if (!canal.simulado && canal.tokenCifrado) {
      try {
        externalId = await this.llamarGraph(this.cifrado.descifrar(canal.tokenCifrado), contacto.externalUserId, m.texto, meta);
      } catch (e) {
        estado = 'fallido';
        error = (e as Error).message.slice(0, 300);
        this.logger.warn(`No se pudo enviar el mensaje ${m.id} por ${canal.tipo}: ${error}`);
      }
    }

    await this.prisma.enEmpresa(m.empresaId, (tx) =>
      tx.mensaje.update({
        where: { id: m.id },
        data: {
          estadoEnvio: estado,
          externalId: externalId ?? undefined,
          ...(error ? { meta: { ...metaGuardada, errorEnvio: error } as Prisma.InputJsonValue } : {}),
        },
      }),
    );
    this.tiempoReal.emitir(m.eventoId, { tipo: 'mensaje.actualizado', conversacionId: m.conversacionId, mensajeId: m.id });
    if (estado === 'fallido') await this.avisarFallo(m, error ?? '');
  }

  /** Un mensaje que no llegó al cliente siempre lo ve una persona: alerta y, si era del bot, la conversación pasa a pendiente. */
  private async avisarFallo(m: { id: string; empresaId: string; eventoId: string; conversacionId: string; autor: string }, error: string) {
    await this.prisma.enEmpresa(m.empresaId, async (tx) => {
      const conv = await tx.conversacion.findUniqueOrThrow({ where: { id: m.conversacionId } });
      await tx.alerta.create({
        data: { empresaId: m.empresaId, eventoId: m.eventoId, conversacionId: m.conversacionId, mensajeId: m.id, tipo: 'bot_caido', detalle: `Meta no aceptó el mensaje: ${error}`.slice(0, 500) },
      });
      if (m.autor === 'bot' && conv.estado === 'bot') {
        await tx.conversacion.update({ where: { id: conv.id }, data: { estado: 'pendiente', huboHumano: true, pendienteDesde: new Date() } });
      }
    });
    this.tiempoReal.emitir(m.eventoId, { tipo: 'alerta.nueva', conversacionId: m.conversacionId, alertaId: m.id, alertaTipo: 'bot_caido' });
    this.tiempoReal.emitir(m.eventoId, { tipo: 'conversacion.actualizada', conversacionId: m.conversacionId });
  }

  /**
   * Reenvía lo que quedó sin salir (el servidor se reinició, falló la base de datos…).
   * "enviando" con más de 2 minutos = el proceso murió a mitad de envío: se vuelve a intentar.
   * Solo mensajes de las últimas 24 h (después Meta ya no los aceptaría).
   */
  async reenviarPendientes(): Promise<number> {
    const ahora = Date.now();
    const ids = await this.prisma.sistema(async (tx) => {
      await tx.mensaje.updateMany({
        where: { estadoEnvio: 'enviando', createdAt: { lt: new Date(ahora - 120_000), gt: new Date(ahora - 86_400_000) } },
        data: { estadoEnvio: 'pendiente' },
      });
      const filas = await tx.mensaje.findMany({
        where: { estadoEnvio: 'pendiente', createdAt: { lt: new Date(ahora - 20_000), gt: new Date(ahora - 86_400_000) } },
        orderBy: { createdAt: 'asc' }, take: 100, select: { id: true },
      });
      return filas.map((f) => f.id);
    });
    for (const id of ids) await this.enviar(id).catch((e) => this.logger.error(e));
    return ids.length;
  }

  /** Nombre y usuario del cliente (los webhooks de Meta solo traen su id). null si no se puede. */
  async perfil(canalId: string, psid: string): Promise<{ nombre: string | null; username: string | null } | null> {
    const canal = await this.prisma.sistema((tx) => tx.canal.findUnique({ where: { id: canalId }, select: { tipo: true, tokenCifrado: true, simulado: true } }));
    if (!canal?.tokenCifrado || canal.simulado) return null;
    const version = this.config.get('META_GRAPH_VERSION', { infer: true });
    const campos = canal.tipo === 'instagram' ? 'name,username' : 'name';
    try {
      const res = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(psid)}?fields=${campos}&access_token=${encodeURIComponent(this.cifrado.descifrar(canal.tokenCifrado))}`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return null;
      const d = (await res.json()) as { name?: string; username?: string };
      return { nombre: d.name ?? null, username: d.username ?? null };
    } catch {
      return null;
    }
  }

  private async llamarGraph(token: string, psid: string, texto: string, meta: { tag?: string; quickReplies?: string[] }): Promise<string> {
    const version = this.config.get('META_GRAPH_VERSION', { infer: true });
    const quick = (meta.quickReplies ?? []).slice(0, 13).map((q) => ({ content_type: 'text', title: q.slice(0, 20), payload: q.slice(0, 1000) }));
    const body = {
      recipient: { id: psid },
      // Entre 24 h y 7 días solo se permite la etiqueta HUMAN_AGENT (respuestas de personas)
      ...(meta.tag === 'HUMAN_AGENT' ? { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' } : { messaging_type: 'RESPONSE' }),
      message: { text: texto, ...(quick.length ? { quick_replies: quick } : {}) },
    };
    for (let intento = 1; ; intento++) {
      const res = await fetch(`https://graph.facebook.com/${version}/me/messages?access_token=${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await res.json().catch(() => ({}))) as { message_id?: string; error?: { message?: string } };
      if (res.ok && data.message_id) return data.message_id;
      if (res.status >= 500 && intento < 2) continue; // un reintento ante errores de Meta
      throw new Error(data.error?.message ?? `HTTP ${res.status}`);
    }
  }
}
