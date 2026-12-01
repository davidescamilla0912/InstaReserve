import {
  BadRequestException, Body, Controller, DefaultValuePipe, Delete, Get, HttpCode, NotFoundException, Param, ParseIntPipe,
  ParseUUIDPipe, Patch, Post, Put, Query, UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EstadoCanal, TipoCanal } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUrl, Max, MaxLength, Min, MinLength } from 'class-validator';
import { createHmac, randomUUID } from 'node:crypto';
import { SuperadminGuard } from '../acceso/guards';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { normalizarResultado } from '../bot/contrato';
import { CifradoService } from '../common/cifrado';
import { ClienteIp, Usuario, UsuarioActual } from '../common/contexto';
import type { Env } from '../config/env';
import { inicioDeMes } from '../conversaciones/reglas';
import { AjustesService } from '../integraciones/ajustes.service';
import { PrismaService } from '../prisma/prisma.service';

const uuid = new ParseUUIDPipe({ version: '4' });

/**
 * La URL de N8N la escribe una persona: nunca puede apuntar a los metadatos de la nube
 * (169.254.x) ni, en producción, a la red interna o a http sin cifrar.
 */
export function validarUrlN8N(url: string, entorno: string) {
  const u = new URL(url);
  const h = u.hostname.toLowerCase();
  if (/^169\.254\./.test(h) || h === 'metadata.google.internal' || h.endsWith('.internal')) throw new BadRequestException('Esa dirección no está permitida');
  if (entorno === 'production') {
    if (u.protocol !== 'https:') throw new BadRequestException('En producción la URL de N8N debe usar https');
    if (h === 'localhost' || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(h) || h === '[::1]') {
      throw new BadRequestException('En producción la URL de N8N no puede ser una dirección interna');
    }
  }
}
const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

class ConfigN8NDto {
  @IsOptional() @IsIn(['demo', 'n8n']) modo?: 'demo' | 'n8n';
  @trim() @IsOptional() @IsUrl({ require_tld: false, protocols: ['http', 'https'] }) @MaxLength(500) webhookUrl?: string;
  @IsOptional() @IsInt() @Min(5) @Max(120) timeoutSegundos?: number;
  @IsOptional() @IsBoolean() rotarSecreto?: boolean;
}

class ConfigMetaDto {
  @trim() @IsOptional() @IsString() @MinLength(8) @MaxLength(100) verifyToken?: string;
  @trim() @IsOptional() @IsString() @MinLength(16) @MaxLength(200) appSecret?: string;
}

class CrearApiKeyDto {
  @trim() @IsString() @MinLength(2) @MaxLength(60) nombre!: string;
}

class CrearCanalDto {
  @IsEnum(TipoCanal) tipo!: TipoCanal;
  @trim() @IsString() @MinLength(2) @MaxLength(80) nombre!: string;
  /** page_id (Facebook) o id de la cuenta profesional de Instagram. Vacío si es simulado. */
  @trim() @IsOptional() @IsString() @MaxLength(60) externalId?: string;
  /** Token de acceso de la página (se guarda cifrado y nunca se devuelve). */
  @trim() @IsOptional() @IsString() @MinLength(20) @MaxLength(1000) token?: string;
  @IsOptional() @IsBoolean() simulado?: boolean;
}

class EditarCanalDto {
  @trim() @IsOptional() @IsString() @MinLength(2) @MaxLength(80) nombre?: string;
  @IsOptional() @IsEnum(EstadoCanal) estado?: EstadoCanal;
  @trim() @IsOptional() @IsString() @MinLength(20) @MaxLength(1000) token?: string;
}

const selectCanal = { id: true, tipo: true, nombre: true, externalId: true, estado: true, simulado: true, tokenCifrado: true, createdAt: true } as const;
const sinToken = <T extends { tokenCifrado: string | null }>({ tokenCifrado, ...c }: T) => ({ ...c, tieneToken: !!tokenCifrado });

/** Portal del super-admin: integraciones (N8N, Meta), canales, consumo y auditoría global. */
@Controller('admin')
@UseGuards(SuperadminGuard)
export class IntegracionController {
  constructor(
    private readonly ajustes: AjustesService,
    private readonly prisma: PrismaService,
    private readonly cifrado: CifradoService,
    private readonly auditoria: AuditoriaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /* --------------------------------------------------- integración */

  @Get('integracion')
  async integracion() {
    const [n8n, meta, keys] = await Promise.all([this.ajustes.n8n(), this.ajustes.meta(), this.ajustes.listarApiKeys()]);
    const base = this.config.get('PUBLIC_API_URL', { infer: true });
    return {
      n8n: { modo: n8n.modo, webhookUrl: n8n.webhookUrl, timeoutSegundos: n8n.timeoutSegundos, secretoFirma: await this.ajustes.secretoN8N() },
      botApiBase: `${base}/api/v1/bot`,
      meta: { webhookUrl: `${base}/api/v1/webhooks/meta`, verifyToken: meta.verifyToken, tieneAppSecret: !!meta.appSecretCifrado },
      apiKeys: keys,
    };
  }

  @Put('integracion/n8n')
  async guardarN8N(@Body() dto: ConfigN8NDto, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    const actual = await this.ajustes.n8n();
    if ((dto.modo ?? actual.modo) === 'n8n' && !(dto.webhookUrl ?? actual.webhookUrl)) throw new BadRequestException('Para usar N8N pega primero la URL del webhook');
    if (dto.webhookUrl) validarUrlN8N(dto.webhookUrl, this.config.get('NODE_ENV', { infer: true }));
    await this.ajustes.guardarN8N(dto);
    await this.prisma.sistema((tx) => this.auditoria.registrar(tx, {
      actorId: u.id, ip, accion: 'configurar_n8n', entidad: 'ajustes', entidadId: 'n8n',
      despues: { modo: dto.modo, webhookUrl: dto.webhookUrl, timeoutSegundos: dto.timeoutSegundos, rotoSecreto: !!dto.rotarSecreto },
    }));
    return this.integracion();
  }

  @Put('integracion/meta')
  async guardarMeta(@Body() dto: ConfigMetaDto, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    await this.ajustes.guardarMeta(dto);
    await this.prisma.sistema((tx) => this.auditoria.registrar(tx, {
      actorId: u.id, ip, accion: 'configurar_meta', entidad: 'ajustes', entidadId: 'meta', detalle: dto.appSecret ? 'App Secret actualizado' : 'Verify token actualizado',
    }));
    return this.integracion();
  }

  /** Envía un mensaje de prueba a tu webhook de N8N y muestra qué respondió. */
  @Post('integracion/n8n/probar')
  @HttpCode(200)
  async probarN8N() {
    const n8n = await this.ajustes.n8n();
    if (!n8n.webhookUrl) throw new BadRequestException('Falta la URL del webhook de N8N');
    validarUrlN8N(n8n.webhookUrl, this.config.get('NODE_ENV', { infer: true }));
    const payload = {
      prueba: true, evento_id: randomUUID(), conversacion_id: randomUUID(),
      mensaje: { id: randomUUID(), texto: 'Hola, ¿cuánto cuesta?', adjuntos: [] },
      contacto: { id: randomUUID(), nombre: 'Cliente de prueba', username: 'prueba' }, canal: 'instagram',
      historial: [], memoria: {}, msgs_restantes: 20, evento: { nombre: 'Evento de prueba', tipo: 'academia' }, kb_version: 1, kb: {},
      api_base: `${this.config.get('PUBLIC_API_URL', { infer: true })}/api/v1/bot`,
    };
    const body = JSON.stringify(payload);
    const ts = Math.floor(Date.now() / 1000).toString();
    const firma = createHmac('sha256', await this.ajustes.secretoN8N()).update(`${ts}.${body}`).digest('hex');
    const t0 = Date.now();
    try {
      const res = await fetch(n8n.webhookUrl, {
        method: 'POST', body, signal: AbortSignal.timeout(n8n.timeoutSegundos * 1000),
        headers: { 'content-type': 'application/json', 'x-ir-timestamp': ts, 'x-ir-signature': `sha256=${firma}` },
      });
      const texto = await res.text();
      let json: unknown = texto;
      try { json = JSON.parse(texto); } catch { /* texto plano */ }
      return { ok: res.ok, status: res.status, ms: Date.now() - t0, respuestaCruda: texto.slice(0, 2000), interpretado: normalizarResultado(json) };
    } catch (e) {
      return { ok: false, status: null, ms: Date.now() - t0, error: (e as Error).message };
    }
  }

  @Post('api-keys')
  async crearApiKey(@Body() dto: CrearApiKeyDto, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    const k = await this.ajustes.crearApiKey(dto.nombre);
    await this.prisma.sistema((tx) => this.auditoria.registrar(tx, { actorId: u.id, ip, accion: 'crear_api_key', entidad: 'api_key', entidadId: k.id, detalle: `${k.nombre} (${k.keyPrefix}…)` }));
    return k;
  }

  @Delete('api-keys/:id')
  @HttpCode(204)
  async revocarApiKey(@Param('id', uuid) id: string, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    await this.ajustes.revocarApiKey(id);
    await this.prisma.sistema((tx) => this.auditoria.registrar(tx, { actorId: u.id, ip, accion: 'revocar_api_key', entidad: 'api_key', entidadId: id }));
  }

  /* ------------------------------------------------------- canales */

  @Get('eventos/:eventoId/canales')
  async canales(@Param('eventoId', uuid) eventoId: string) {
    const ev = await this.eventoEmpresa(eventoId);
    const cs = await this.prisma.enEmpresa(ev.empresaId, (tx) => tx.canal.findMany({ where: { eventoId }, orderBy: { createdAt: 'asc' }, select: selectCanal }));
    return cs.map(sinToken);
  }

  @Post('eventos/:eventoId/canales')
  async crearCanal(@Param('eventoId', uuid) eventoId: string, @Body() dto: CrearCanalDto, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    const ev = await this.eventoEmpresa(eventoId);
    if (dto.tipo === 'whatsapp') throw new BadRequestException('WhatsApp todavía no está disponible');
    const simulado = !!dto.simulado;
    if (!simulado && (!dto.externalId || !dto.token)) throw new BadRequestException('Un canal real necesita el ID de la cuenta y el token de la página');
    const c = await this.prisma.enEmpresa(ev.empresaId, async (tx) => {
      const canal = await tx.canal.create({
        data: {
          empresaId: ev.empresaId, eventoId, tipo: dto.tipo, nombre: dto.nombre, simulado,
          externalId: simulado ? `sim-${randomUUID()}` : dto.externalId!,
          tokenCifrado: !simulado && dto.token ? this.cifrado.cifrar(dto.token) : null,
        },
        select: selectCanal,
      });
      await this.auditoria.registrar(tx, {
        empresaId: ev.empresaId, eventoId, actorId: u.id, ip, accion: 'conectar_canal', entidad: 'canal', entidadId: canal.id,
        detalle: `${dto.tipo} · ${dto.nombre}${simulado ? ' (simulado)' : ''}`,
      });
      return canal;
    });
    return sinToken(c);
  }

  @Patch('canales/:canalId')
  async editarCanal(@Param('canalId', uuid) canalId: string, @Body() dto: EditarCanalDto, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    const c0 = await this.canalEmpresa(canalId);
    const c = await this.prisma.enEmpresa(c0.empresaId, async (tx) => {
      const canal = await tx.canal.update({
        where: { id: canalId },
        data: { nombre: dto.nombre, estado: dto.estado, ...(dto.token ? { tokenCifrado: this.cifrado.cifrar(dto.token) } : {}) },
        select: selectCanal,
      });
      await this.auditoria.registrar(tx, {
        empresaId: c0.empresaId, eventoId: c0.eventoId, actorId: u.id, ip, accion: 'editar_canal', entidad: 'canal', entidadId: canalId,
        detalle: [dto.nombre && 'nombre', dto.estado && `estado: ${dto.estado}`, dto.token && 'token renovado'].filter(Boolean).join(' · '),
      });
      return canal;
    });
    return sinToken(c);
  }

  @Delete('canales/:canalId')
  @HttpCode(204)
  async eliminarCanal(@Param('canalId', uuid) canalId: string, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    const c0 = await this.canalEmpresa(canalId);
    await this.prisma.enEmpresa(c0.empresaId, async (tx) => {
      const n = await tx.conversacion.count({ where: { canalId } });
      if (n) throw new BadRequestException(`El canal tiene ${n} conversación(es): desconéctalo en vez de eliminarlo`);
      await tx.canal.delete({ where: { id: canalId } });
      await this.auditoria.registrar(tx, { empresaId: c0.empresaId, eventoId: c0.eventoId, actorId: u.id, ip, accion: 'eliminar_canal', entidad: 'canal', entidadId: canalId });
    });
  }

  /* ---------------------------------------------- consumo y auditoría */

  /** Consumo de todos los eventos activos: respuestas del bot del mes contra su cuota. */
  @Get('consumo')
  consumo() {
    return this.prisma.sistema(async (tx) => {
      const eventos = await tx.evento.findMany({
        where: { empresa: { eliminadaAt: null } },
        include: { empresa: { select: { nombre: true, estado: true } } },
        orderBy: [{ empresa: { nombre: 'asc' } }, { nombre: 'asc' }],
      });
      const desde = inicioDeMes();
      const [bot, convs, alertas, limites] = await Promise.all([
        tx.mensaje.groupBy({ by: ['eventoId'], where: { autor: 'bot', createdAt: { gte: desde } }, _count: { _all: true } }),
        tx.conversacion.groupBy({ by: ['eventoId', 'huboHumano'], where: { createdAt: { gte: desde } }, _count: { _all: true } }),
        tx.alerta.groupBy({ by: ['eventoId'], where: { estado: 'abierta' }, _count: { _all: true } }),
        tx.alerta.groupBy({ by: ['eventoId'], where: { tipo: 'limite', createdAt: { gte: desde } }, _count: { _all: true } }),
      ]);
      const n = (arr: Array<{ eventoId: string; _count: { _all: number } }>, id: string) => arr.find((x) => x.eventoId === id)?._count._all ?? 0;
      return eventos.map((e) => {
        const consumo = n(bot, e.id);
        const conv = convs.filter((x) => x.eventoId === e.id);
        const total = conv.reduce((s, x) => s + x._count._all, 0);
        const soloBot = conv.filter((x) => !x.huboHumano).reduce((s, x) => s + x._count._all, 0);
        return {
          eventoId: e.id, evento: e.nombre, estado: e.estado, empresaId: e.empresaId, empresa: e.empresa.nombre, empresaEstado: e.empresa.estado,
          consumoMes: consumo, cuotaMes: e.cuotaMsgsMes, pctCuota: e.cuotaMsgsMes ? Math.round((consumo / e.cuotaMsgsMes) * 1000) / 10 : 0,
          limitePorConversacion: e.limiteMsgsConversacion, conversacionesMes: total, pctSoloBot: total ? Math.round((soloBot / total) * 1000) / 10 : 0,
          llegaronAlLimite: n(limites, e.id), alertasAbiertas: n(alertas, e.id),
        };
      });
    });
  }

  @Get('auditoria')
  auditoriaGlobal(@Query('limite', new DefaultValuePipe(200), ParseIntPipe) limite: number, @Query('accion') accion?: string) {
    return this.prisma.sistema(async (tx) => {
      const filas = await tx.auditoria.findMany({
        where: accion ? { accion } : { accion: { not: 'respuesta_bot' } },
        orderBy: { createdAt: 'desc' }, take: Math.min(Math.max(limite, 1), 500),
      });
      const ids = (k: 'actorId' | 'empresaId' | 'eventoId') => [...new Set(filas.map((f) => f[k]).filter((x): x is string => !!x))];
      const [us, emps, evs] = await Promise.all([
        tx.usuario.findMany({ where: { id: { in: ids('actorId') } }, select: { id: true, nombre: true } }),
        tx.empresa.findMany({ where: { id: { in: ids('empresaId') } }, select: { id: true, nombre: true } }),
        tx.evento.findMany({ where: { id: { in: ids('eventoId') } }, select: { id: true, nombre: true } }),
      ]);
      const nom = (lista: Array<{ id: string; nombre: string }>, id: string | null) => lista.find((x) => x.id === id)?.nombre ?? null;
      return filas.map((f) => ({ ...f, id: f.id.toString(), actor: nom(us, f.actorId), empresa: nom(emps, f.empresaId), evento: nom(evs, f.eventoId) }));
    });
  }

  private async eventoEmpresa(eventoId: string) {
    const ev = await this.prisma.sistema((tx) => tx.evento.findUnique({ where: { id: eventoId }, select: { empresaId: true } }));
    if (!ev) throw new NotFoundException('Evento no encontrado');
    return ev;
  }

  private async canalEmpresa(canalId: string) {
    const c = await this.prisma.sistema((tx) => tx.canal.findUnique({ where: { id: canalId }, select: { empresaId: true, eventoId: true } }));
    if (!c) throw new NotFoundException('Canal no encontrado');
    return c;
  }
}
