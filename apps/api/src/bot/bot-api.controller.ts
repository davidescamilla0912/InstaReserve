import { isUUID } from 'class-validator';
import {
  BadRequestException, Body, CanActivate, ConflictException, Controller, ExecutionContext, Get, HttpCode, Injectable, NotFoundException,
  Param, ParseUUIDPipe, Post, Query, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsNumber, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Publica, RequestConContexto } from '../common/contexto';
import { MensajesService } from '../conversaciones/mensajes.service';
import { AjustesService } from '../integraciones/ajustes.service';
import { MetaEnvioService } from '../meta/meta-envio.service';
import { PrismaService } from '../prisma/prisma.service';
import { TiempoRealGateway } from '../tiempo-real/tiempo-real.gateway';
import { BotOperacionesService } from './bot-operaciones.service';
import { TIPOS_ALERTA_BOT, TipoAlertaBot } from './contrato';
import { ventanaMeta } from '../conversaciones/reglas';

/** Autenticación de N8N: Authorization: Bearer ir_live_… (se crea en Integración → API keys). */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly ajustes: AjustesService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<RequestConContexto>();
    const [tipo, clave] = (req.headers.authorization ?? '').split(' ');
    if (tipo !== 'Bearer' || !clave?.startsWith('ir_')) throw new UnauthorizedException('Falta la API key');
    if (!(await this.ajustes.validarApiKey(clave))) throw new UnauthorizedException('API key inválida o revocada');
    return true;
  }
}

class RespuestaDto {
  @IsString() @MinLength(1) @MaxLength(2000) texto!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(13) @IsString({ each: true }) quickReplies?: string[];
  @IsOptional() @IsObject() meta?: Record<string, unknown>;
  @IsOptional() @IsString() @MaxLength(200) claveIdempotencia?: string;
  @IsOptional() @IsUUID() enRespuestaA?: string;
  @IsOptional() @IsObject() memoria?: Record<string, unknown>;
}

class AlertaDto {
  @IsIn(TIPOS_ALERTA_BOT) tipo!: TipoAlertaBot;
  @IsString() @MinLength(1) @MaxLength(500) detalle!: string;
  @IsOptional() @IsBoolean() pasarAHumano?: boolean;
  @IsOptional() @IsNumber() @Min(0) @Max(1) confianza?: number;
}

class AccionDto {
  @IsString() @MinLength(1) @MaxLength(60) tipo!: string;
  @IsOptional() @IsString() @MaxLength(40) etapa?: string;
  @IsOptional() @IsObject() datos?: Record<string, unknown>;
}

const uuid = new ParseUUIDPipe({ version: '4' });

/**
 * API para N8N (docs/N8N.md). Un solo flujo atiende a todos los clientes:
 * cada llamada trae el evento o la conversación en la URL.
 */
@Controller('bot')
@Publica()
@SkipThrottle()
@UseGuards(ApiKeyGuard)
export class BotApiController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mensajes: MensajesService,
    private readonly ops: BotOperacionesService,
    private readonly envio: MetaEnvioService,
    private readonly tiempoReal: TiempoRealGateway,
  ) {}

  /** Base de conocimiento activa del evento + estado de la conversación. */
  @Get('eventos/:eventoId/contexto')
  async contexto(@Param('eventoId', uuid) eventoId: string, @Query('conversacionId') conversacionId?: string) {
    if (conversacionId !== undefined && !isUUID(conversacionId)) throw new BadRequestException('conversacionId inválido');
    const ev = await this.prisma.sistema((tx) =>
      tx.evento.findUnique({ where: { id: eventoId }, select: { empresaId: true, empresa: { select: { estado: true, eliminadaAt: true } } } }),
    );
    if (!ev || ev.empresa.eliminadaAt || ev.empresa.estado !== 'activa') throw new NotFoundException('Evento no encontrado');
    return this.prisma.enEmpresa(ev.empresaId, async (tx) => {
      const evento = await tx.evento.findUniqueOrThrow({ where: { id: eventoId } });
      const kb = await tx.kbVersion.findFirst({ where: { eventoId, version: evento.kbVersionActiva ?? 1 } });
      const conv = conversacionId ? await tx.conversacion.findFirst({ where: { id: conversacionId, eventoId } }) : null;
      return {
        evento: { id: evento.id, nombre: evento.nombre, tipo: evento.tipo, estado: evento.estado },
        kb_version: kb?.version ?? 0,
        kb: kb?.contenido ?? {},
        conversacion: conv && {
          estado: conv.estado, etapa_id: conv.etapaId, memoria: conv.memoria,
          msgs_restantes: Math.max(0, evento.limiteMsgsConversacion - conv.msgsBotCount),
          ventana: ventanaMeta(conv.ultimoEntranteAt).estado,
        },
      };
    });
  }

  /** 200 { enviado: true } · 409 { enviado: false, motivo } si la conversación ya no es del bot, llegó al límite o está fuera de ventana. */
  @Post('conversaciones/:conversacionId/respuestas')
  @HttpCode(200)
  async respuesta(@Param('conversacionId', uuid) id: string, @Body() dto: RespuestaDto) {
    const r = await this.mensajes.registrarRespuestaBot(id, dto);
    const conv = await this.prisma.sistema((tx) => tx.conversacion.findUniqueOrThrow({ where: { id }, select: { eventoId: true } }));
    this.tiempoReal.emitir(conv.eventoId, { tipo: 'conversacion.actualizada', conversacionId: id });
    if (!r.enviado) throw new ConflictException({ enviado: false, motivo: r.motivo });
    if (dto.memoria) await this.ops.memoria(id, dto.memoria);
    if (!r.duplicado) this.tiempoReal.emitir(conv.eventoId, { tipo: 'mensaje.nuevo', conversacionId: id, mensajeId: r.mensajeId });
    // También en un reintento: si el primer intento quedó guardado pero no salió, se envía ahora.
    // Un fallo de envío no es un error de N8N: el trabajo de reenvío lo vuelve a intentar.
    await this.envio.enviar(r.mensajeId).catch(() => undefined);
    return r;
  }

  @Post('conversaciones/:conversacionId/alertas')
  async alerta(@Param('conversacionId', uuid) id: string, @Body() dto: AlertaDto) {
    const a = await this.ops.alerta(id, { tipo: dto.tipo, detalle: dto.detalle, pasarAHumano: dto.pasarAHumano });
    return { id: a.id };
  }

  @Post('conversaciones/:conversacionId/acciones')
  @HttpCode(200)
  async accion(@Param('conversacionId', uuid) id: string, @Body() dto: AccionDto) {
    // Si un asesor tomó el chat, las acciones del bot ya no aplican
    if (!(await this.ops.sigueSiendoDelBot(id))) throw new ConflictException({ ok: false, motivo: 'la_conversacion_no_es_del_bot' });
    await this.ops.accion(id, dto);
    return { ok: true };
  }
}
