import { Body, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsHexColor, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { EventoAccesoGuard } from '../acceso/guards';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { Acceso, AccesoEvento, ClienteIp, RolesEvento, Usuario, UsuarioActual } from '../common/contexto';
import { PrismaService } from '../prisma/prisma.service';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class CrearEtiquetaDto {
  @trim() @IsString() @MinLength(1) @MaxLength(40) nombre!: string;
  @IsHexColor() color!: string;
}

export class EditarEtiquetaDto {
  @trim() @IsOptional() @IsString() @MinLength(1) @MaxLength(40) nombre?: string;
  @IsOptional() @IsHexColor() color?: string;
}

/** Las etiquetas son de la empresa (sirven en todos sus eventos); cada empresa administra las suyas. */
@Injectable()
export class EtiquetasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  listar(a: AccesoEvento) {
    return this.prisma.enEmpresa(a.empresaId, (tx) =>
      tx.etiqueta.findMany({ where: { empresaId: a.empresaId }, orderBy: { nombre: 'asc' }, select: { id: true, nombre: true, color: true } }),
    );
  }

  crear(a: AccesoEvento, u: UsuarioActual, dto: CrearEtiquetaDto, ip: string | null) {
    return this.prisma.enEmpresa(a.empresaId, async (tx) => {
      const e = await tx.etiqueta.create({ data: { ...dto, empresaId: a.empresaId }, select: { id: true, nombre: true, color: true } });
      await this.auditoria.registrar(tx, { empresaId: a.empresaId, actorId: u.id, ip, accion: 'crear_etiqueta', entidad: 'etiqueta', entidadId: e.id, despues: dto });
      return e;
    });
  }

  editar(a: AccesoEvento, u: UsuarioActual, id: string, dto: EditarEtiquetaDto, ip: string | null) {
    return this.prisma.enEmpresa(a.empresaId, async (tx) => {
      const antes = await tx.etiqueta.findFirst({ where: { id, empresaId: a.empresaId } });
      if (!antes) throw new NotFoundException('Etiqueta no encontrada');
      const e = await tx.etiqueta.update({ where: { id }, data: dto, select: { id: true, nombre: true, color: true } });
      await this.auditoria.registrar(tx, {
        empresaId: a.empresaId, actorId: u.id, ip, accion: 'editar_etiqueta', entidad: 'etiqueta', entidadId: id,
        antes: { nombre: antes.nombre, color: antes.color }, despues: dto,
      });
      return e;
    });
  }

  eliminar(a: AccesoEvento, u: UsuarioActual, id: string, ip: string | null) {
    return this.prisma.enEmpresa(a.empresaId, async (tx) => {
      const antes = await tx.etiqueta.findFirst({ where: { id, empresaId: a.empresaId } });
      if (!antes) throw new NotFoundException('Etiqueta no encontrada');
      await tx.etiqueta.delete({ where: { id } }); // se quita también de las conversaciones (cascada)
      await this.auditoria.registrar(tx, { empresaId: a.empresaId, actorId: u.id, ip, accion: 'eliminar_etiqueta', entidad: 'etiqueta', entidadId: id, antes: { nombre: antes.nombre } });
    });
  }
}

const uuid = new ParseUUIDPipe({ version: '4' });

@Controller('eventos/:eventoId/etiquetas')
@UseGuards(EventoAccesoGuard)
export class EtiquetasController {
  constructor(private readonly etiquetas: EtiquetasService) {}

  @Get()
  listar(@Acceso() a: AccesoEvento) {
    return this.etiquetas.listar(a);
  }

  @Post()
  @RolesEvento('admin_empresa')
  crear(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Body() dto: CrearEtiquetaDto, @ClienteIp() ip: string | null) {
    return this.etiquetas.crear(a, u, dto, ip);
  }

  @Patch(':etiquetaId')
  @RolesEvento('admin_empresa')
  editar(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Param('etiquetaId', uuid) id: string, @Body() dto: EditarEtiquetaDto, @ClienteIp() ip: string | null) {
    return this.etiquetas.editar(a, u, id, dto, ip);
  }

  @Delete(':etiquetaId')
  @RolesEvento('admin_empresa')
  @HttpCode(204)
  async eliminar(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Param('etiquetaId', uuid) id: string, @ClienteIp() ip: string | null) {
    await this.etiquetas.eliminar(a, u, id, ip);
  }
}
