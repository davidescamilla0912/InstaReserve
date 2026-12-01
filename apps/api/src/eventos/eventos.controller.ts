import { Controller, DefaultValuePipe, Get, ParseIntPipe, Query, UseGuards } from '@nestjs/common';
import { AccesoService } from '../acceso/acceso.service';
import { EventoAccesoGuard } from '../acceso/guards';
import { Acceso, AccesoEvento, RolesEvento, Usuario, UsuarioActual } from '../common/contexto';
import { PrismaService } from '../prisma/prisma.service';

/** Panel del cliente: lo que ven admins de empresa y asesores. */
@Controller('eventos')
export class EventosController {
  constructor(
    private readonly acceso: AccesoService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  listar(@Usuario() usuario: UsuarioActual) {
    return this.acceso.eventosVisibles(usuario);
  }

  @Get(':eventoId')
  @UseGuards(EventoAccesoGuard)
  detalle(@Acceso() acceso: AccesoEvento) {
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      const evento = await tx.evento.findUniqueOrThrow({
        where: { id: acceso.eventoId },
        include: {
          empresa: { select: { id: true, nombre: true } },
          etapas: { orderBy: { orden: 'asc' } },
          canales: { select: { id: true, tipo: true, nombre: true, externalId: true, estado: true } },
        },
      });
      return { ...evento, miRol: acceso.rol };
    });
  }

  @Get(':eventoId/auditoria')
  @UseGuards(EventoAccesoGuard)
  @RolesEvento('admin_empresa')
  auditoria(@Acceso() acceso: AccesoEvento, @Query('limite', new DefaultValuePipe(100), ParseIntPipe) limite: number) {
    return this.prisma.enEmpresa(acceso.empresaId, async (tx) => {
      const filas = await tx.auditoria.findMany({
        where: { eventoId: acceso.eventoId },
        orderBy: { createdAt: 'desc' },
        take: Math.min(Math.max(limite, 1), 200),
      });
      const actores = await tx.usuario.findMany({ where: { id: { in: [...new Set(filas.map((f) => f.actorId).filter((x): x is string => !!x))] } }, select: { id: true, nombre: true } });
      // BigInt → string para JSON
      return filas.map((f) => ({ ...f, id: f.id.toString(), actor: actores.find((u) => u.id === f.actorId)?.nombre ?? null }));
    });
  }
}
