import {
  BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseGuards,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { EventoAccesoGuard } from '../acceso/guards';
import { DespachadorService } from '../bot/despachador.service';
import { Acceso, AccesoEvento, ClienteIp, RolesEvento, Usuario, UsuarioActual } from '../common/contexto';
import { ConversacionesService } from '../conversaciones/conversaciones.service';
import { MensajesService } from '../conversaciones/mensajes.service';
import { PrismaService } from '../prisma/prisma.service';

const uuid = new ParseUUIDPipe({ version: '4' });

class AlertasQuery {
  @IsOptional() @IsIn(['abierta', 'atendida']) estado?: 'abierta' | 'atendida';
  @IsOptional() @IsIn(['reclamo', 'pago', 'baja_confianza', 'palabra_clave', 'limite', 'bot_caido']) tipo?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(300) limite?: number;
}

@Controller('eventos/:eventoId/alertas')
@UseGuards(EventoAccesoGuard)
export class AlertasController {
  constructor(private readonly conv: ConversacionesService) {}

  @Get()
  listar(@Acceso() a: AccesoEvento, @Query() q: AlertasQuery) {
    return this.conv.listarAlertas(a, q);
  }

  @Post(':alertaId/atender')
  @HttpCode(204)
  async atender(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Param('alertaId', uuid) id: string, @ClienteIp() ip: string | null) {
    await this.conv.atenderAlerta(a, u, id, ip);
  }
}

class MensajeSimuladoDto {
  @IsUUID() canalId!: string;
  @IsString() @MinLength(3) @MaxLength(80) externalUserId!: string;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional() @IsString() @MaxLength(80) nombre?: string;
  @IsString() @MinLength(1) @MaxLength(1000) texto!: string;
}

/**
 * Simulador de cliente: escribe como si fueras alguien en Instagram/Facebook,
 * por un canal simulado del evento. Recorre exactamente el mismo camino que un
 * mensaje real de Meta (registro → reglas → bot → bandeja en tiempo real).
 */
@Controller('eventos/:eventoId/simulador')
@UseGuards(EventoAccesoGuard)
@RolesEvento('admin_empresa')
export class SimuladorController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mensajes: MensajesService,
    private readonly despachador: DespachadorService,
  ) {}

  @Get('canales')
  canales(@Acceso() a: AccesoEvento) {
    return this.prisma.enEmpresa(a.empresaId, (tx) =>
      tx.canal.findMany({ where: { eventoId: a.eventoId, simulado: true, estado: 'conectado' }, select: { id: true, tipo: true, nombre: true } }),
    );
  }

  @Post('mensajes')
  async enviar(@Acceso() a: AccesoEvento, @Body() dto: MensajeSimuladoDto) {
    const canal = await this.prisma.enEmpresa(a.empresaId, (tx) => tx.canal.findFirst({ where: { id: dto.canalId, eventoId: a.eventoId } }));
    if (!canal) throw new NotFoundException('Canal no encontrado');
    if (!canal.simulado) throw new BadRequestException('El simulador solo escribe por canales simulados');
    const r = await this.mensajes.registrarEntrante({
      canalId: canal.id, externalUserId: `sim-${dto.externalUserId}`, nombre: dto.nombre || 'Cliente de prueba', texto: dto.texto,
    });
    void this.despachador.procesarEntrante(r);
    return { conversacionId: r.conversacionId, mensajeId: r.mensajeId };
  }

  /** Lo que ve el "cliente" en su teléfono (sin notas internas del sistema). */
  @Get('conversacion')
  conversacion(@Acceso() a: AccesoEvento, @Query('canalId', uuid) canalId: string, @Query('cliente') cliente: string) {
    if (!cliente) throw new BadRequestException('Falta el cliente');
    return this.prisma.enEmpresa(a.empresaId, async (tx) => {
      const contacto = await tx.contacto.findFirst({ where: { canalId, eventoId: a.eventoId, externalUserId: `sim-${cliente}` } });
      if (!contacto) return { conversacionId: null, estado: null, mensajes: [] };
      const conv = await tx.conversacion.findFirst({ where: { contactoId: contacto.id }, orderBy: { createdAt: 'desc' } });
      const mensajes = conv
        ? await tx.mensaje.findMany({
            where: { conversacionId: conv.id, autor: { not: 'sistema' } }, orderBy: { createdAt: 'asc' }, take: 200,
            select: { id: true, autor: true, texto: true, meta: true, createdAt: true },
          })
        : [];
      return { conversacionId: conv?.id ?? null, estado: conv?.estado ?? null, mensajes };
    });
  }
}
