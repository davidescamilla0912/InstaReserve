import { Body, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { EventoAccesoGuard } from '../acceso/guards';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { Acceso, AccesoEvento, ClienteIp, RolesEvento, Usuario, UsuarioActual } from '../common/contexto';
import { PrismaService, Tx } from '../prisma/prisma.service';

const limpiar = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value));

export class EditarContactoDto {
  @limpiar() @IsOptional() @IsString() @MinLength(1) @MaxLength(120) nombre?: string | null;
  @limpiar() @IsOptional() @IsEmail() @MaxLength(254) email?: string | null;
  @limpiar() @IsOptional() @Matches(/^\+?[0-9 ()-]{7,20}$/, { message: 'telefono inválido' }) telefono?: string | null;
}

export const TEXTO_SUPRIMIDO = '[Contenido suprimido por solicitud del titular · Ley 1581]';

/**
 * Datos personales de los clientes finales (Ley 1581 de 2012).
 * La empresa cliente es la Responsable; InstaReserve es Encargado. Por eso
 * consulta (exportar) y supresión quedan siempre en la auditoría.
 */
@Injectable()
export class ContactosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  private async cargar(tx: Tx, a: AccesoEvento, id: string) {
    const c = await tx.contacto.findFirst({ where: { id, eventoId: a.eventoId } });
    if (!c) throw new NotFoundException('Contacto no encontrado');
    return c;
  }

  detalle(a: AccesoEvento, id: string) {
    return this.prisma.enEmpresa(a.empresaId, async (tx) => {
      const c = await this.cargar(tx, a, id);
      const canal = await tx.canal.findUnique({ where: { id: c.canalId }, select: { tipo: true, nombre: true } });
      return { ...c, canal };
    });
  }

  editar(a: AccesoEvento, u: UsuarioActual, id: string, dto: EditarContactoDto, ip: string | null) {
    return this.prisma.enEmpresa(a.empresaId, async (tx) => {
      const c = await this.cargar(tx, a, id);
      if (c.suprimidoAt) throw new NotFoundException('Contacto no encontrado');
      const actualizado = await tx.contacto.update({ where: { id }, data: dto });
      // Sin los valores: la auditoría es permanente y no debe guardar datos personales
      await this.auditoria.registrar(tx, {
        empresaId: a.empresaId, eventoId: a.eventoId, actorId: u.id, ip, accion: 'editar_contacto', entidad: 'contacto', entidadId: id,
        detalle: `Campos: ${Object.keys(dto).join(', ')}`,
      });
      return actualizado;
    });
  }

  /** Derecho de consulta: todo lo que se guarda de la persona, en un JSON descargable. */
  exportar(a: AccesoEvento, u: UsuarioActual, id: string, ip: string | null) {
    return this.prisma.enEmpresa(a.empresaId, async (tx) => {
      const c = await this.cargar(tx, a, id);
      const conversaciones = await tx.conversacion.findMany({
        where: { contactoId: id },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true, estado: true, createdAt: true, memoria: true,
          etapa: { select: { nombre: true } },
          etiquetas: { select: { etiqueta: { select: { nombre: true } } } },
          alertas: { orderBy: { createdAt: 'asc' }, select: { tipo: true, detalle: true, estado: true, createdAt: true } },
          mensajes: { where: { autor: { not: 'sistema' } }, orderBy: { createdAt: 'asc' }, select: { autor: true, texto: true, adjuntos: true, createdAt: true } },
        },
      });
      await this.auditoria.registrar(tx, { empresaId: a.empresaId, eventoId: a.eventoId, actorId: u.id, ip, accion: 'exportar_datos_contacto', entidad: 'contacto', entidadId: id });
      return {
        generadoAt: new Date(),
        responsable: a.empresaId,
        contacto: { nombre: c.nombre, username: c.username, email: c.email, telefono: c.telefono, idEnCanal: c.externalUserId, creadoAt: c.createdAt, consentimientoAt: c.consentimientoAt },
        conversaciones: conversaciones.map((c) => ({ ...c, etiquetas: c.etiquetas.map((e) => e.etiqueta.nombre), etapa: c.etapa?.nombre ?? null })),
      };
    });
  }

  /**
   * Derecho de supresión: borra los datos personales y el contenido de los mensajes,
   * pero conserva la estructura (fechas, estados) para que las métricas no cambien.
   * Si la persona vuelve a escribir, se crea un contacto nuevo.
   */
  suprimir(a: AccesoEvento, u: UsuarioActual, id: string, ip: string | null) {
    return this.prisma.enEmpresa(a.empresaId, async (tx) => {
      const c = await this.cargar(tx, a, id);
      if (c.suprimidoAt) return { suprimidoAt: c.suprimidoAt };
      const convs = (await tx.conversacion.findMany({ where: { contactoId: id }, select: { id: true } })).map((x) => x.id);
      const n = await tx.mensaje.updateMany({
        where: { conversacionId: { in: convs }, autor: { not: 'sistema' } },
        data: { texto: TEXTO_SUPRIMIDO, adjuntos: [], meta: Prisma.DbNull },
      });
      await tx.alerta.updateMany({ where: { conversacionId: { in: convs } }, data: { detalle: TEXTO_SUPRIMIDO } });
      await tx.conversacion.updateMany({ where: { id: { in: convs } }, data: { memoria: {}, estado: 'cerrada', asignadoAId: null, pendienteDesde: null } });
      const ahora = new Date();
      await tx.contacto.update({
        where: { id },
        data: { nombre: null, username: null, email: null, telefono: null, externalUserId: `suprimido:${id}`, suprimidoAt: ahora },
      });
      await this.auditoria.registrar(tx, {
        empresaId: a.empresaId, eventoId: a.eventoId, actorId: u.id, ip, accion: 'suprimir_datos_contacto', entidad: 'contacto', entidadId: id,
        detalle: `${n.count} mensaje(s) anonimizados en ${convs.length} conversación(es)`,
      });
      return { suprimidoAt: ahora, mensajesAnonimizados: n.count };
    });
  }
}

const uuid = new ParseUUIDPipe({ version: '4' });

@Controller('eventos/:eventoId/contactos')
@UseGuards(EventoAccesoGuard)
export class ContactosController {
  constructor(private readonly contactos: ContactosService) {}

  @Get(':contactoId')
  detalle(@Acceso() a: AccesoEvento, @Param('contactoId', uuid) id: string) {
    return this.contactos.detalle(a, id);
  }

  @Patch(':contactoId')
  editar(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Param('contactoId', uuid) id: string, @Body() dto: EditarContactoDto, @ClienteIp() ip: string | null) {
    return this.contactos.editar(a, u, id, dto, ip);
  }

  @Get(':contactoId/exportar')
  @RolesEvento('admin_empresa')
  exportar(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Param('contactoId', uuid) id: string, @ClienteIp() ip: string | null) {
    return this.contactos.exportar(a, u, id, ip);
  }

  /** Irreversible: solo admin de empresa. */
  @Post(':contactoId/suprimir')
  @RolesEvento('admin_empresa')
  suprimir(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Param('contactoId', uuid) id: string, @ClienteIp() ip: string | null) {
    return this.contactos.suprimir(a, u, id, ip);
  }
}
