import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, ParseIntPipe, Put, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsInt, IsObject, IsOptional, Max, Min } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { EventoAccesoGuard } from '../acceso/guards';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { Acceso, AccesoEvento, ClienteIp, RolesEvento, Usuario, UsuarioActual } from '../common/contexto';
import { PrismaService } from '../prisma/prisma.service';
import { TiempoRealGateway } from '../tiempo-real/tiempo-real.gateway';

class PublicarKbDto {
  @IsObject() contenido!: Record<string, unknown>;
  /** Versión sobre la que se editó. Si alguien publicó otra mientras tanto → 409. */
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) versionBase?: number;
}

const objeto = (x: unknown, campo: string): Record<string, unknown> => {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new BadRequestException(`${campo} debe ser un objeto`);
  return x as Record<string, unknown>;
};

const texto = (v: unknown, max: number, campo: string): string => {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new BadRequestException(`${campo} debe ser texto`);
  if (v.length > max) throw new BadRequestException(`${campo} supera ${max} caracteres`);
  return v.trim();
};
const lista = (v: unknown, campo: string): string[] => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new BadRequestException(`${campo} debe ser una lista`);
  return [...new Set(v.map((x) => texto(x, 80, campo)).filter(Boolean))].slice(0, 100);
};

/** Valida y normaliza la base de conocimiento antes de publicarla (lo que recibirá el bot). */
export function validarKb(raw: Record<string, unknown>) {
  const productos = Array.isArray(raw.productos) ? raw.productos : [];
  const faqs = Array.isArray(raw.faqs) ? raw.faqs : [];
  if (productos.length > 100 || faqs.length > 200) throw new BadRequestException('Demasiados productos o preguntas');
  const al = raw.alertas === undefined ? {} : objeto(raw.alertas, 'alertas');
  const msg = raw.mensajes === undefined ? {} : objeto(raw.mensajes, 'mensajes');
  const umbral = raw.umbralConfianza === undefined ? 0.5 : Number(raw.umbralConfianza);
  if (Number.isNaN(umbral) || umbral < 0 || umbral > 1) throw new BadRequestException('umbralConfianza debe estar entre 0 y 1');
  return {
    tono: texto(raw.tono, 2000, 'tono'),
    avisoPrivacidad: texto(raw.avisoPrivacidad, 1000, 'avisoPrivacidad'),
    horarios: texto(raw.horarios, 2000, 'horarios'),
    politicas: texto(raw.politicas, 4000, 'politicas'),
    productos: productos.map((p, i) => {
      const x = objeto(p, `productos[${i}]`);
      const nombre = texto(x.nombre, 120, `productos[${i}].nombre`);
      if (!nombre) throw new BadRequestException(`El producto ${i + 1} no tiene nombre`);
      const precio = Number(x.precio ?? 0);
      if (Number.isNaN(precio) || precio < 0) throw new BadRequestException(`Precio inválido en ${nombre}`);
      return {
        id: typeof x.id === 'string' && x.id ? x.id.slice(0, 60) : randomUUID(),
        nombre, precio,
        descripcion: texto(x.descripcion, 1000, `productos[${i}].descripcion`),
        url: texto(x.url, 500, `productos[${i}].url`),
        keywords: lista(x.keywords, `productos[${i}].keywords`),
      };
    }),
    faqs: faqs.map((f, i) => {
      const x = objeto(f, `faqs[${i}]`);
      const respuesta = texto(x.respuesta, 2000, `faqs[${i}].respuesta`);
      if (!respuesta) throw new BadRequestException(`La pregunta ${i + 1} no tiene respuesta`);
      return { pregunta: texto(x.pregunta, 300, `faqs[${i}].pregunta`), keywords: lista(x.keywords, `faqs[${i}].keywords`), respuesta };
    }),
    handoffKeywords: lista(raw.handoffKeywords, 'handoffKeywords'),
    alertas: { reclamo: lista(al.reclamo, 'alertas.reclamo'), pago: lista(al.pago, 'alertas.pago'), personalizadas: lista(al.personalizadas, 'alertas.personalizadas') },
    umbralConfianza: umbral,
    mensajes: Object.fromEntries(
      ['saludo', 'handoff', 'reclamo', 'pago', 'pedirCorreo', 'linkPago', 'noEntendi', 'despedida'].map((k) => [k, texto(msg[k], 1000, `mensajes.${k}`)]),
    ),
  };
}

/** Base de conocimiento versionada: cada publicación es una versión nueva; las respuestas del bot guardan qué versión usaron. */
@Controller('eventos/:eventoId/kb')
@UseGuards(EventoAccesoGuard)
export class KbController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly tiempoReal: TiempoRealGateway,
  ) {}

  @Get()
  activa(@Acceso() a: AccesoEvento) {
    return this.prisma.enEmpresa(a.empresaId, async (tx) => {
      const ev = await tx.evento.findUniqueOrThrow({ where: { id: a.eventoId } });
      const versiones = await tx.kbVersion.findMany({ where: { eventoId: a.eventoId }, orderBy: { version: 'desc' }, take: 30, select: { version: true, creadoPorId: true, publicadaAt: true } });
      const activa = await tx.kbVersion.findFirst({ where: { eventoId: a.eventoId, version: ev.kbVersionActiva ?? 1 } });
      const autores = await tx.usuario.findMany({ where: { id: { in: versiones.map((v) => v.creadoPorId).filter((x): x is string => !!x) } }, select: { id: true, nombre: true } });
      return {
        versionActiva: ev.kbVersionActiva,
        contenido: activa?.contenido ?? {},
        puedeEditar: a.rol !== 'asesor',
        versiones: versiones.map((v) => ({ ...v, autor: autores.find((u) => u.id === v.creadoPorId)?.nombre ?? 'Sistema' })),
      };
    });
  }

  @Get('versiones/:version')
  version(@Acceso() a: AccesoEvento, @Param('version', ParseIntPipe) version: number) {
    if (version < 1 || version > 1_000_000) throw new NotFoundException('Versión no encontrada');
    return this.prisma.enEmpresa(a.empresaId, async (tx) => {
      const v = await tx.kbVersion.findUnique({ where: { eventoId_version: { eventoId: a.eventoId, version } } });
      if (!v) throw new NotFoundException('Versión no encontrada');
      return v;
    });
  }

  @Put()
  @RolesEvento('admin_empresa')
  publicar(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Body() dto: PublicarKbDto, @ClienteIp() ip: string | null) {
    const contenido = validarKb(dto.contenido);
    return this.prisma.enEmpresa(a.empresaId, async (tx) => {
      const ultima = await tx.kbVersion.findFirst({ where: { eventoId: a.eventoId }, orderBy: { version: 'desc' } });
      if (dto.versionBase !== undefined && (ultima?.version ?? 0) !== dto.versionBase) {
        throw new ConflictException(`Alguien publicó la versión ${ultima?.version} mientras editabas. Recarga para ver sus cambios antes de publicar.`);
      }
      const anterior = (ultima?.contenido ?? {}) as Record<string, unknown>;
      const cambios = Object.keys(contenido).filter((k) => JSON.stringify(anterior[k]) !== JSON.stringify((contenido as Record<string, unknown>)[k]));
      if (!cambios.length) return { version: ultima?.version ?? 0, cambios: [] };
      const version = (ultima?.version ?? 0) + 1;
      await tx.kbVersion.create({
        data: { empresaId: a.empresaId, eventoId: a.eventoId, version, contenido: contenido as Prisma.InputJsonValue, creadoPorId: u.id, publicadaAt: new Date() },
      });
      await tx.evento.update({ where: { id: a.eventoId }, data: { kbVersionActiva: version } });
      await this.auditoria.registrar(tx, {
        empresaId: a.empresaId, eventoId: a.eventoId, actorId: u.id, ip, accion: 'kb_publicar', entidad: 'evento', entidadId: a.eventoId,
        detalle: `v${version} · cambió: ${cambios.join(', ')}`,
      });
      return { version, cambios };
    }).then((r) => {
      if (r.cambios.length) this.tiempoReal.emitir(a.eventoId, { tipo: 'kb.publicada', version: r.version });
      return r;
    });
  }
}
