import { Body, Controller, DefaultValuePipe, Delete, Get, HttpCode, Param, ParseBoolPipe, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SuperadminGuard } from '../acceso/guards';
import { ClienteIp, Usuario, UsuarioActual } from '../common/contexto';
import type { Env } from '../config/env';
import {
  ActivoDto,
  CrearEmpresaDto,
  CrearEventoDto,
  CrearUsuarioEmpresaDto,
  EditarEmpresaDto,
  EditarEventoDto,
  EditarMembresiaDto,
} from './admin.dto';
import { AdminService } from './admin.service';

const uuid = new ParseUUIDPipe({ version: '4' });

/** Portal del super-admin: empresas → eventos → usuarios. */
@Controller('admin')
@UseGuards(SuperadminGuard)
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // Empresas
  /** ?papelera=true lista las empresas eliminadas y cuándo se borran definitivamente. */
  @Get('empresas')
  listarEmpresas(@Query('papelera', new DefaultValuePipe(false), ParseBoolPipe) papelera: boolean) {
    return this.admin.listarEmpresas(papelera, this.config.get('PAPELERA_DIAS', { infer: true }));
  }

  @Post('empresas')
  crearEmpresa(@Body() dto: CrearEmpresaDto, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    return this.admin.crearEmpresa(dto, { id: u.id, ip });
  }

  @Get('empresas/:empresaId')
  detalleEmpresa(@Param('empresaId', uuid) empresaId: string) {
    return this.admin.detalleEmpresa(empresaId);
  }

  @Patch('empresas/:empresaId')
  editarEmpresa(@Param('empresaId', uuid) empresaId: string, @Body() dto: EditarEmpresaDto, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    return this.admin.editarEmpresa(empresaId, dto, { id: u.id, ip });
  }

  /** Envía la empresa a la papelera (se puede restaurar durante PAPELERA_DIAS). */
  @Delete('empresas/:empresaId')
  @HttpCode(204)
  async enviarAPapelera(@Param('empresaId', uuid) empresaId: string, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    await this.admin.enviarAPapelera(empresaId, { id: u.id, ip });
  }

  @Post('empresas/:empresaId/restaurar')
  @HttpCode(200)
  restaurarEmpresa(@Param('empresaId', uuid) empresaId: string, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    return this.admin.restaurarEmpresa(empresaId, { id: u.id, ip });
  }

  /** Borrado definitivo e irreversible. Solo para empresas que ya están en la papelera. */
  @Delete('empresas/:empresaId/definitivo')
  @HttpCode(204)
  async eliminarDefinitivo(@Param('empresaId', uuid) empresaId: string, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    await this.admin.eliminarDefinitivo(empresaId, { id: u.id, ip });
  }

  // Eventos
  @Post('empresas/:empresaId/eventos')
  crearEvento(@Param('empresaId', uuid) empresaId: string, @Body() dto: CrearEventoDto, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    return this.admin.crearEvento(empresaId, dto, { id: u.id, ip });
  }

  @Patch('eventos/:eventoId')
  editarEvento(@Param('eventoId', uuid) eventoId: string, @Body() dto: EditarEventoDto, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    return this.admin.editarEvento(eventoId, dto, { id: u.id, ip });
  }

  @Delete('eventos/:eventoId')
  @HttpCode(204)
  async eliminarEvento(@Param('eventoId', uuid) eventoId: string, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    await this.admin.eliminarEvento(eventoId, { id: u.id, ip });
  }

  /** Activar o desactivar a un usuario en toda la plataforma (desactivar cierra sus sesiones). */
  @Patch('usuarios/:usuarioId')
  cambiarActivo(@Param('usuarioId', uuid) usuarioId: string, @Body() dto: ActivoDto, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    return this.admin.cambiarActivo(usuarioId, dto.activo, { id: u.id, ip });
  }

  // Usuarios de una empresa
  @Get('empresas/:empresaId/usuarios')
  listarUsuarios(@Param('empresaId', uuid) empresaId: string) {
    return this.admin.listarUsuarios(empresaId);
  }

  @Post('empresas/:empresaId/usuarios')
  agregarUsuario(@Param('empresaId', uuid) empresaId: string, @Body() dto: CrearUsuarioEmpresaDto, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null) {
    return this.admin.agregarUsuario(empresaId, dto, { id: u.id, ip });
  }

  @Patch('empresas/:empresaId/usuarios/:usuarioId')
  editarMembresia(
    @Param('empresaId', uuid) empresaId: string,
    @Param('usuarioId', uuid) usuarioId: string,
    @Body() dto: EditarMembresiaDto,
    @Usuario() u: UsuarioActual,
    @ClienteIp() ip: string | null,
  ) {
    return this.admin.editarMembresia(empresaId, usuarioId, dto, { id: u.id, ip });
  }

  @Delete('empresas/:empresaId/usuarios/:usuarioId')
  @HttpCode(204)
  async quitarUsuario(
    @Param('empresaId', uuid) empresaId: string,
    @Param('usuarioId', uuid) usuarioId: string,
    @Usuario() u: UsuarioActual,
    @ClienteIp() ip: string | null,
  ) {
    await this.admin.quitarUsuario(empresaId, usuarioId, { id: u.id, ip });
  }
}
