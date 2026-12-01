import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import type { Env } from '../config/env';
import { MensajesService, ResultadoEntrante } from '../conversaciones/mensajes.service';
import { AjustesService } from '../integraciones/ajustes.service';
import { MetaEnvioService } from '../meta/meta-envio.service';
import { PrismaService } from '../prisma/prisma.service';
import { TiempoRealGateway } from '../tiempo-real/tiempo-real.gateway';
import { botDemo } from './bot-demo';
import { BotOperacionesService } from './bot-operaciones.service';
import { validarUrlN8N } from '../admin/integracion.controller';
import { normalizarResultado, PayloadBot, ResultadoBot } from './contrato';
import { buscarPalabra, norm } from './texto';

type Kb = {
  handoffKeywords?: string[];
  alertas?: { reclamo?: string[]; pago?: string[]; personalizadas?: string[] };
  mensajes?: Record<string, string>;
  umbralConfianza?: number;
};

/**
 * Orquesta cada mensaje entrante:
 *   1. Avisa en tiempo real a la bandeja.
 *   2. Reglas de la base de conocimiento (no dependen de N8N): pedir asesor,
 *      reclamo y pago → respuesta de la KB + pasa a pendiente con alerta.
 *      Palabras personalizadas → solo alerta.
 *   3. Si el bot debe responder: bot demo o tu flujo de N8N (firmado con HMAC).
 *   4. Aplica lo que el bot devuelve: respuestas (con las reglas de estado, límite
 *      y ventana), alertas, acciones y memoria. Si N8N falla → alerta "bot caído".
 */
@Injectable()
export class DespachadorService {
  private readonly logger = new Logger('Despachador');

  constructor(
    private readonly prisma: PrismaService,
    private readonly mensajes: MensajesService,
    private readonly ops: BotOperacionesService,
    private readonly envio: MetaEnvioService,
    private readonly ajustes: AjustesService,
    private readonly tiempoReal: TiempoRealGateway,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Punto de entrada tras registrar un mensaje entrante (webhook de Meta o simulador). */
  async procesarEntrante(r: ResultadoEntrante): Promise<void> {
    if (r.duplicado) return;
    this.tiempoReal.emitir(r.eventoId, { tipo: 'mensaje.nuevo', conversacionId: r.conversacionId, mensajeId: r.mensajeId });
    this.tiempoReal.emitir(r.eventoId, { tipo: 'conversacion.actualizada', conversacionId: r.conversacionId });
    if (!r.debeResponderBot) {
      if (r.motivoSinBot && !r.motivoSinBot.startsWith('estado_')) this.tiempoReal.emitir(r.eventoId, { tipo: 'alertas.actualizadas' });
      return;
    }
    try {
      const payload = await this.construirPayload(r.conversacionId, r.mensajeId);
      const kb = payload.kb as Kb;
      const t = norm(payload.mensaje.texto);

      // 2. Reglas de la KB
      const reglas: Array<[clave: string, lista: string[] | undefined, mensaje: string | undefined, tipo: 'palabra_clave' | 'reclamo' | 'pago']> = [
        ['handoff', kb.handoffKeywords, kb.mensajes?.handoff, 'palabra_clave'],
        ['reclamo', kb.alertas?.reclamo, kb.mensajes?.reclamo, 'reclamo'],
        ['pago', kb.alertas?.pago, kb.mensajes?.pago, 'pago'],
      ];
      for (const [clave, lista, texto, tipo] of reglas) {
        const palabra = buscarPalabra(t, lista);
        if (!palabra) continue;
        if (texto) await this.responder(r, payload, [{ texto: texto.replace(/\{nombre\}/g, (payload.contacto.nombre ?? '').split(' ')[0]) }], { intencion: `regla_${clave}`, confianza: 1 }, 'regla');
        const detalle = clave === 'handoff' ? `Pidió hablar con una persona ("${palabra}")` : `Detectado "${palabra}" en el mensaje del cliente`;
        await this.ops.alerta(r.conversacionId, { tipo, detalle, pasarAHumano: true }, r.mensajeId);
        return;
      }
      const personalizada = buscarPalabra(t, kb.alertas?.personalizadas);
      if (personalizada) await this.ops.alerta(r.conversacionId, { tipo: 'palabra_clave', detalle: `Mencionó "${personalizada}"`, pasarAHumano: false }, r.mensajeId);

      // 3. El bot
      const ajustes = await this.ajustes.n8n();
      this.tiempoReal.emitir(r.eventoId, { tipo: 'bot.escribiendo', conversacionId: r.conversacionId, activo: true });
      let resultado: ResultadoBot | null;
      try {
        resultado = ajustes.modo === 'n8n' ? await this.llamarN8N(payload, ajustes.webhookUrl, ajustes.timeoutSegundos) : botDemo(payload);
      } finally {
        this.tiempoReal.emitir(r.eventoId, { tipo: 'bot.escribiendo', conversacionId: r.conversacionId, activo: false });
      }
      // null = N8N respondió vacío: contestará por la API (/api/v1/bot/...)
      if (resultado) await this.aplicarResultado(r, payload, resultado);
    } catch (e) {
      this.logger.error(`El bot no pudo responder la conversación ${r.conversacionId}: ${(e as Error).message}`);
      await this.ops.alerta(r.conversacionId, { tipo: 'bot_caido', detalle: `El bot no respondió: ${(e as Error).message}`.slice(0, 300), pasarAHumano: true }, r.mensajeId)
        .catch((err) => this.logger.error(err));
    }
  }

  async aplicarResultado(r: { conversacionId: string; mensajeId: string }, payload: PayloadBot, res: ResultadoBot): Promise<void> {
    const enviados = await this.responder(r, payload, res.respuestas, res.meta, 'bot');
    // Acciones y memoria solo si la conversación sigue siendo del bot (si un asesor la tomó, no se ejecuta nada).
    // Las alertas siempre se crean: son informativas y le sirven al asesor.
    if (enviados !== false && (await this.ops.sigueSiendoDelBot(r.conversacionId))) {
      if (res.memoria) await this.ops.memoria(r.conversacionId, res.memoria);
      for (const a of res.acciones) await this.ops.accion(r.conversacionId, a);
    }
    for (const a of res.alertas) await this.ops.alerta(r.conversacionId, a, r.mensajeId);
    const umbral = Number((payload.kb as Kb).umbralConfianza ?? 0.5);
    const conf = res.meta?.confianza;
    if (typeof conf === 'number' && conf < umbral && !res.alertas.some((a) => a.tipo === 'baja_confianza')) {
      await this.ops.alerta(r.conversacionId, { tipo: 'baja_confianza', detalle: `Confianza ${Math.round(conf * 100)} % al responder "${payload.mensaje.texto.slice(0, 120)}"`, pasarAHumano: false }, r.mensajeId);
    }
  }

  /** Registra (con reglas de estado/límite/ventana) y envía las respuestas. false = descartadas. */
  private async responder(
    r: { conversacionId: string; mensajeId: string },
    payload: PayloadBot,
    respuestas: ResultadoBot['respuestas'],
    meta: ResultadoBot['meta'],
    origen: 'bot' | 'regla',
  ): Promise<boolean | null> {
    if (!respuestas.length) return null;
    const ids: string[] = [];
    let descartada = false;
    for (const [i, resp] of respuestas.entries()) {
      const res = await this.mensajes.registrarRespuestaBot(r.conversacionId, {
        texto: resp.texto,
        quickReplies: resp.quickReplies,
        meta: { ...meta, kbVersion: payload.kb_version },
        claveIdempotencia: `${r.mensajeId}:${origen}:${i}`,
        enRespuestaA: r.mensajeId,
      });
      if (!res.enviado) {
        descartada = true;
        break;
      }
      ids.push(res.mensajeId);
      this.tiempoReal.emitir(payload.evento_id, { tipo: 'mensaje.nuevo', conversacionId: r.conversacionId, mensajeId: res.mensajeId });
    }
    // En serie y en segundo plano: el cliente recibe las respuestas en el orden en que el bot las dio.
    // Si algo falla, el trabajo de reenvío las vuelve a intentar.
    void (async () => {
      for (const id of ids) await this.envio.enviar(id).catch((e) => this.logger.error(e));
    })();
    this.tiempoReal.emitir(payload.evento_id, { tipo: 'conversacion.actualizada', conversacionId: r.conversacionId });
    return descartada ? false : true;
  }

  async construirPayload(conversacionId: string, mensajeId: string): Promise<PayloadBot> {
    const c = await this.prisma.sistema((tx) => tx.conversacion.findUniqueOrThrow({ where: { id: conversacionId }, select: { empresaId: true } }));
    return this.prisma.enEmpresa(c.empresaId, async (tx) => {
      const conv = await tx.conversacion.findUniqueOrThrow({
        where: { id: conversacionId },
        include: { contacto: true, canal: true, evento: true },
      });
      const kb = await tx.kbVersion.findFirst({ where: { eventoId: conv.eventoId, version: conv.evento.kbVersionActiva ?? 1 } });
      const historial = await tx.mensaje.findMany({
        where: { conversacionId, autor: { not: 'sistema' } }, orderBy: { createdAt: 'desc' }, take: 12,
        select: { id: true, autor: true, texto: true, adjuntos: true, createdAt: true },
      });
      const mensaje = historial.find((m) => m.id === mensajeId) ?? historial[0];
      return {
        evento_id: conv.eventoId,
        conversacion_id: conv.id,
        mensaje: { id: mensaje.id, texto: mensaje.texto, adjuntos: (mensaje.adjuntos as unknown[]) ?? [] },
        contacto: { id: conv.contacto.id, nombre: conv.contacto.nombre, username: conv.contacto.username },
        canal: conv.canal.tipo,
        historial: historial.reverse().map((m) => ({ autor: m.autor, texto: m.texto, at: m.createdAt.toISOString() })),
        memoria: (conv.memoria as Record<string, unknown>) ?? {},
        msgs_restantes: Math.max(0, conv.evento.limiteMsgsConversacion - conv.msgsBotCount),
        evento: { nombre: conv.evento.nombre, tipo: conv.evento.tipo },
        kb_version: kb?.version ?? 0,
        kb: (kb?.contenido as Record<string, unknown>) ?? {},
        api_base: `${this.config.get('PUBLIC_API_URL', { infer: true })}/api/v1/bot`,
      };
    });
  }

  /** POST firmado al webhook de N8N. La firma permite a tu flujo rechazar llamadas que no vengan del backend. */
  private async llamarN8N(payload: PayloadBot, url: string | null, timeoutSegundos: number): Promise<ResultadoBot | null> {
    if (!url) throw new Error('N8N no está configurado (falta la URL del webhook)');
    validarUrlN8N(url, this.config.get('NODE_ENV', { infer: true }));
    const body = JSON.stringify(payload);
    const ts = Math.floor(Date.now() / 1000).toString();
    const firma = createHmac('sha256', await this.ajustes.secretoN8N()).update(`${ts}.${body}`).digest('hex');
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ir-timestamp': ts, 'x-ir-signature': `sha256=${firma}`, 'x-ir-evento-id': payload.evento_id },
      body,
      signal: AbortSignal.timeout(timeoutSegundos * 1000),
    });
    if (!res.ok) throw new Error(`N8N respondió HTTP ${res.status}`);
    const texto = await res.text();
    if (!texto.trim()) return null; // vacío = N8N contestará después por la API
    let json: unknown = texto;
    try {
      json = JSON.parse(texto);
    } catch {
      /* texto plano: se usa como respuesta */
    }
    const r = normalizarResultado(json);
    if (r && (r.respuestas.length || r.alertas.length || r.acciones.length)) return r;
    // Respondió algo, pero no es el contrato (p. ej. el Webhook quedó en "Respond Immediately")
    throw new Error(`N8N respondió algo que no cumple el contrato: ${texto.slice(0, 120)}`);
  }
}
