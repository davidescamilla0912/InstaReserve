import { Controller, ForbiddenException, Get, HttpCode, Logger, NotFoundException, Post, Query, Req, Res } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DespachadorService } from '../bot/despachador.service';
import { Publica } from '../common/contexto';
import { MensajesService } from '../conversaciones/mensajes.service';
import { AjustesService } from '../integraciones/ajustes.service';
import { MetaEnvioService } from './meta-envio.service';
import { PrismaService } from '../prisma/prisma.service';

interface EventoMensajeria {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: { mid?: string; text?: string; is_echo?: boolean; attachments?: unknown[]; quick_reply?: { payload?: string } };
  postback?: { title?: string; payload?: string; mid?: string };
}

/**
 * Webhook de Meta (Instagram + Messenger). Configúralo en tu App de Meta con:
 *   URL:          {PUBLIC_API_URL}/api/v1/webhooks/meta
 *   Verify token: el que muestra Integración → Meta
 * Cada POST se valida con la firma X-Hub-Signature-256 (App Secret).
 */
@Controller('webhooks/meta')
@Publica()
@SkipThrottle()
export class MetaWebhookController {
  private readonly logger = new Logger('MetaWebhook');

  constructor(
    private readonly ajustes: AjustesService,
    private readonly prisma: PrismaService,
    private readonly mensajes: MensajesService,
    private readonly despachador: DespachadorService,
    private readonly envio: MetaEnvioService,
  ) {}

  /** Verificación de la suscripción (Meta la hace una vez al configurar el webhook). */
  @Get()
  async verificar(@Query('hub.mode') modo: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string, @Res() res: Response) {
    const { verifyToken } = await this.ajustes.meta();
    if (modo === 'subscribe' && verifyToken && token === verifyToken) return res.status(200).type('text/plain').send(challenge);
    throw new ForbiddenException('Verify token inválido');
  }

  @Post()
  @HttpCode(200)
  async recibir(@Req() req: RawBodyRequest<Request>) {
    const secreto = await this.ajustes.appSecretMeta();
    if (!secreto) throw new ForbiddenException('Falta configurar el App Secret de Meta');
    const firma = Buffer.from(String(req.headers['x-hub-signature-256'] ?? ''));
    const esperada = Buffer.from('sha256=' + createHmac('sha256', secreto).update(req.rawBody ?? Buffer.alloc(0)).digest('hex'));
    // Se comparan longitudes en bytes (no en caracteres) antes de timingSafeEqual
    if (firma.length !== esperada.length || !timingSafeEqual(firma, esperada)) {
      this.logger.warn('Webhook de Meta con firma inválida: descartado');
      throw new ForbiddenException('Firma inválida');
    }

    const body = req.body as { object?: string; entry?: Array<{ id?: string; messaging?: EventoMensajeria[] }> };
    const tipo = body.object === 'instagram' ? 'instagram' : body.object === 'page' ? 'facebook' : null;
    if (!tipo) return { ok: true };

    // Meta exige responder rápido: el procesamiento sigue en segundo plano, en orden y con reintentos
    void (async () => {
      for (const entry of body.entry ?? []) {
        for (const ev of entry.messaging ?? []) await this.conReintentos(() => this.procesar(tipo, entry.id, ev), ev);
      }
    })();
    return { ok: true };
  }

  /** 3 intentos (0,5 s · 2 s · 5 s). Si aun así falla, el evento completo queda en el log para recuperarlo. */
  private async conReintentos(fn: () => Promise<void>, ev: EventoMensajeria) {
    const esperas = [500, 2000, 5000];
    for (let i = 0; ; i++) {
      try {
        return await fn();
      } catch (e) {
        if (e instanceof NotFoundException || i >= esperas.length) {
          this.logger.error(`No se pudo registrar un mensaje de Meta (${(e as Error).message}). Evento: ${JSON.stringify({ mid: ev.message?.mid, sender: ev.sender?.id, recipient: ev.recipient?.id, timestamp: ev.timestamp })}`);
          return;
        }
        await new Promise((ok) => setTimeout(ok, esperas[i]));
      }
    }
  }

  private async procesar(tipo: 'instagram' | 'facebook', cuentaId: string | undefined, ev: EventoMensajeria) {
    if (ev.message?.is_echo) return; // copia de nuestros propios envíos
    const texto = ev.message?.quick_reply?.payload ?? ev.message?.text ?? ev.postback?.title ?? (ev.message?.attachments?.length ? '[Adjunto]' : null);
    const cliente = ev.sender?.id;
    const cuenta = ev.recipient?.id ?? cuentaId;
    if (!texto || !cliente || !cuenta) return;

    const canal = await this.prisma.sistema((tx) => tx.canal.findUnique({ where: { tipo_externalId: { tipo, externalId: cuenta } }, select: { id: true } }));
    if (!canal) {
      this.logger.warn(`Mensaje para una cuenta de ${tipo} no registrada (${cuenta}): conéctala en el portal`);
      return;
    }
    // Primer mensaje de esta persona: se pide su nombre a Meta para mostrarlo en la bandeja
    const conocido = await this.prisma.sistema((tx) => tx.contacto.findUnique({ where: { canalId_externalUserId: { canalId: canal.id, externalUserId: cliente } }, select: { nombre: true } }));
    const perfil = conocido?.nombre ? null : await this.envio.perfil(canal.id, cliente);
    const r = await this.mensajes.registrarEntrante({
      canalId: canal.id,
      externalUserId: cliente,
      nombre: perfil?.nombre,
      username: perfil?.username,
      externalMessageId: ev.message?.mid ?? ev.postback?.mid ?? null,
      texto,
      adjuntos: ev.message?.attachments ?? [],
      recibidoAt: ev.timestamp ? new Date(ev.timestamp) : undefined,
    });
    await this.despachador.procesarEntrante(r);
  }
}
