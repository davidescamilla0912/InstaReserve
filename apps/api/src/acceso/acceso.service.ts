import { Injectable, NotFoundException } from '@nestjs/common';
import { RolEmpresa } from '@prisma/client';
import type { AccesoEvento, UsuarioActual } from '../common/contexto';
import { PrismaService } from '../prisma/prisma.service';

export interface MembresiaResuelta {
  empresaId: string;
  empresaNombre: string;
  rol: RolEmpresa;
  eventos: string[];
}

/**
 * Única fuente de verdad sobre "quién puede ver qué".
 *   - super-admin: todo.
 *   - admin_empresa: todos los eventos de su empresa.
 *   - asesor: solo los eventos que tiene asignados.
 * Usa sistema() porque necesita leer membresías antes de saber la empresa;
 * el resultado de estas consultas nunca se devuelve sin filtrar.
 */
@Injectable()
export class AccesoService {
  constructor(private readonly prisma: PrismaService) {}

  membresias(usuarioId: string): Promise<MembresiaResuelta[]> {
    return this.prisma.sistema(async (tx) => {
      const ms = await tx.membresia.findMany({
        where: { usuarioId, empresa: { estado: 'activa', eliminadaAt: null } },
        include: { empresa: { select: { nombre: true } } },
      });
      const asignados = await tx.usuarioEvento.findMany({ where: { usuarioId }, select: { eventoId: true, empresaId: true } });
      return ms.map((m) => ({
        empresaId: m.empresaId,
        empresaNombre: m.empresa.nombre,
        rol: m.rol,
        eventos: asignados.filter((a) => a.empresaId === m.empresaId).map((a) => a.eventoId),
      }));
    });
  }

  async eventosVisibles(usuario: UsuarioActual) {
    const select = { id: true, nombre: true, slug: true, tipo: true, estado: true, empresaId: true, empresa: { select: { nombre: true } } } as const;
    const orderBy = [{ empresa: { nombre: 'asc' as const } }, { nombre: 'asc' as const }];
    const eventos = usuario.esSuperadmin
      ? await this.prisma.sistema((tx) => tx.evento.findMany({ where: { empresa: { eliminadaAt: null } }, select, orderBy }))
      : await (async () => {
          const ms = await this.membresias(usuario.id);
          if (!ms.length) return [];
          const ids = ms.filter((m) => m.rol === 'asesor').flatMap((m) => m.eventos);
          const empresasAdmin = ms.filter((m) => m.rol === 'admin_empresa').map((m) => m.empresaId);
          return this.prisma.sistema((tx) =>
            tx.evento.findMany({ where: { OR: [{ id: { in: ids } }, { empresaId: { in: empresasAdmin } }] }, select, orderBy }),
          );
        })();
    return eventos.map(({ empresa, ...e }) => ({ ...e, empresaNombre: empresa.nombre }));
  }

  /**
   * Resuelve el acceso a un evento. Responde 404 (no 403) si no lo puede ver,
   * para no revelar que el evento existe en otra empresa.
   */
  async resolverEvento(usuario: UsuarioActual, eventoId: string): Promise<AccesoEvento> {
    const evento = await this.prisma.sistema((tx) =>
      tx.evento.findUnique({ where: { id: eventoId }, select: { id: true, empresaId: true, empresa: { select: { estado: true, eliminadaAt: true } } } }),
    );
    // En la papelera no existe para nadie (ni para el super-admin): primero se restaura
    if (!evento || evento.empresa.eliminadaAt) throw new NotFoundException('Evento no encontrado');
    if (usuario.esSuperadmin) return { empresaId: evento.empresaId, eventoId: evento.id, rol: 'superadmin' };

    const m = (await this.membresias(usuario.id)).find((x) => x.empresaId === evento.empresaId);
    if (!m || evento.empresa.estado !== 'activa') throw new NotFoundException('Evento no encontrado');
    if (m.rol === 'asesor' && !m.eventos.includes(evento.id)) throw new NotFoundException('Evento no encontrado');
    return { empresaId: evento.empresaId, eventoId: evento.id, rol: m.rol };
  }
}
