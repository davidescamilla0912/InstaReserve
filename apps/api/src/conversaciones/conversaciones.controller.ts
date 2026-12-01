import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { EventoAccesoGuard } from '../acceso/guards';
import { Acceso, AccesoEvento, ClienteIp, Usuario, UsuarioActual } from '../common/contexto';
import { ActualizarConversacionDto, EnviarMensajeDto, ListarConversacionesQuery, ListarMensajesQuery } from './conversaciones.dto';
import { ConversacionesService } from './conversaciones.service';

const uuid = new ParseUUIDPipe({ version: '4' });

/** Bandeja del panel del cliente. Cualquier usuario con acceso al evento (asesor asignado, admin, super-admin). */
@Controller('eventos/:eventoId/conversaciones')
@UseGuards(EventoAccesoGuard)
export class ConversacionesController {
  constructor(private readonly conv: ConversacionesService) {}

  @Get()
  listar(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Query() q: ListarConversacionesQuery) {
    return this.conv.listar(a, u, q);
  }

  @Get(':conversacionId')
  detalle(@Acceso() a: AccesoEvento, @Param('conversacionId', uuid) id: string) {
    return this.conv.detalle(a, id);
  }

  @Patch(':conversacionId')
  actualizar(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Param('conversacionId', uuid) id: string, @Body() dto: ActualizarConversacionDto, @ClienteIp() ip: string | null) {
    return this.conv.actualizar(a, u, id, dto, ip);
  }

  @Post(':conversacionId/tomar-control')
  @HttpCode(204)
  async tomarControl(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Param('conversacionId', uuid) id: string, @ClienteIp() ip: string | null) {
    await this.conv.tomarControlManual(a, u, id, ip);
  }

  @Post(':conversacionId/devolver-bot')
  @HttpCode(204)
  async devolverBot(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Param('conversacionId', uuid) id: string, @ClienteIp() ip: string | null) {
    await this.conv.devolverAlBot(a, u, id, ip);
  }

  @Post(':conversacionId/cerrar')
  @HttpCode(204)
  async cerrar(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Param('conversacionId', uuid) id: string, @ClienteIp() ip: string | null) {
    await this.conv.cerrar(a, u, id, ip);
  }

  @Get(':conversacionId/mensajes')
  mensajes(@Acceso() a: AccesoEvento, @Param('conversacionId', uuid) id: string, @Query() q: ListarMensajesQuery) {
    return this.conv.mensajes(a, id, q);
  }

  /** Responder como asesor. Si el bot tenía el chat, escribir toma el control automáticamente. */
  @Post(':conversacionId/mensajes')
  enviar(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Param('conversacionId', uuid) id: string, @Body() dto: EnviarMensajeDto, @ClienteIp() ip: string | null) {
    return this.conv.enviarComoAsesor(a, u, id, dto.texto, ip);
  }

  @Post(':conversacionId/leido')
  @HttpCode(204)
  async leido(@Acceso() a: AccesoEvento, @Param('conversacionId', uuid) id: string) {
    await this.conv.marcarLeido(a, id);
  }

  @Put(':conversacionId/etiquetas/:etiquetaId')
  @HttpCode(204)
  async ponerEtiqueta(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Param('conversacionId', uuid) id: string, @Param('etiquetaId', uuid) etiquetaId: string, @ClienteIp() ip: string | null) {
    await this.conv.ponerEtiqueta(a, u, id, etiquetaId, ip);
  }

  @Delete(':conversacionId/etiquetas/:etiquetaId')
  @HttpCode(204)
  async quitarEtiqueta(@Acceso() a: AccesoEvento, @Usuario() u: UsuarioActual, @Param('conversacionId', uuid) id: string, @Param('etiquetaId', uuid) etiquetaId: string, @ClienteIp() ip: string | null) {
    await this.conv.quitarEtiqueta(a, u, id, etiquetaId, ip);
  }
}
