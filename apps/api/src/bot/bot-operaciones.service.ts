import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { mensajeSistema } from '../conversaciones/reglas';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { TiempoRealGateway } from '../tiempo-real/tiempo-real.gateway';
import type { ResultadoBot } from './contrato';

const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

/** Operaciones que el bot (demo o N8N) puede pedir sobre una conversación. */
@Injectable()
export class BotOperacionesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly tiempoReal: TiempoRealGateway,
  ) {}

  /** Empresa y evento de la conversación; 404 si la empresa está suspendida o en la papelera. */
  private async contexto(conversacionId: string) {
    const c = await this.prisma.sistema((tx) =>
      tx.conversacion.findUnique({ where: { id: conversacionId }, select: { empresaId: true, eventoId: true, empresa: { select: { estado: true, eliminadaAt: true } } } }),
    );
    if (!c || c.empresa.eliminadaAt || c.empresa.estado !== 'activa') throw new NotFoundException('Conversación no encontrada');
    return c;
  }

  async sigueSiendoDelBot(conversacionId: string): Promise<boolean> {
    const { empresaId } = await this.contexto(conversacionId);
    const c = await this.prisma.enEmpresa(empresaId, (tx) => tx.conversacion.findUnique({ where: { id: conversacionId }, select: { estado: true } }));
    return c?.estado === 'bot';
  }

  /** Crea una alerta y, si se pide, pasa la conversación a "pendiente" (el bot deja de responder). */
  async alerta(conversacionId: string, a: ResultadoBot['alertas'][number] | { tipo: 'bot_caido' | 'limite'; detalle: string; pasarAHumano?: boolean }, mensajeId?: string) {
    const { empresaId, eventoId } = await this.contexto(conversacionId);
    const alerta = await this.prisma.enEmpresa(empresaId, async (tx) => {
      const conv = await tx.conversacion.findUniqueOrThrow({ where: { id: conversacionId } });
      const al = await tx.alerta.create({ data: { empresaId, eventoId, conversacionId, mensajeId, tipo: a.tipo, detalle: a.detalle.slice(0, 500) } });
      if (a.pasarAHumano && conv.estado === 'bot') {
        await tx.conversacion.update({ where: { id: conversacionId }, data: { estado: 'pendiente', huboHumano: true, pendienteDesde: new Date() } });
        await mensajeSistema(tx, conv, `El bot pasó la conversación a pendiente · ${a.tipo.replace(/_/g, ' ')}`);
      }
      if (a.tipo === 'reclamo') {
        await this.moverEtapa(tx, conv, 'reclamo');
        const tag = await tx.etiqueta.findFirst({ where: { empresaId, clave: 'reclamo' } });
        if (tag) await tx.conversacionEtiqueta.upsert({ where: { conversacionId_etiquetaId: { conversacionId, etiquetaId: tag.id } }, create: { conversacionId, etiquetaId: tag.id, empresaId }, update: {} });
      }
      return al;
    });
    this.tiempoReal.emitir(eventoId, { tipo: 'alerta.nueva', conversacionId, alertaId: alerta.id, alertaTipo: alerta.tipo });
    this.tiempoReal.emitir(eventoId, { tipo: 'conversacion.actualizada', conversacionId });
    return alerta;
  }

  /** mover_etapa (por clave: nuevo, interesado, link_pago, pago…) u otras acciones (p. ej. el Lambda de inscripción) que quedan auditadas. */
  async accion(conversacionId: string, acc: ResultadoBot['acciones'][number]) {
    const { empresaId, eventoId } = await this.contexto(conversacionId);
    await this.prisma.enEmpresa(empresaId, async (tx) => {
      const conv = await tx.conversacion.findUniqueOrThrow({ where: { id: conversacionId }, include: { contacto: { select: { suprimidoAt: true } } } });
      // Ley 1581: tras suprimir los datos de una persona, el bot no puede volver a escribirlos
      if (conv.contacto.suprimidoAt) return;
      if (acc.tipo !== 'mover_etapa') {
        const email = typeof acc.datos?.email === 'string' && EMAIL.test(acc.datos.email) ? acc.datos.email.slice(0, 254) : null;
        if (email) await tx.contacto.update({ where: { id: conv.contactoId }, data: { email } });
        // Solo las claves de los datos: la auditoría es permanente y no debe guardar datos personales
        await this.auditoria.registrar(tx, {
          empresaId, eventoId, actorTipo: 'bot', accion: /^[a-z0-9_]{1,60}$/i.test(acc.tipo) ? acc.tipo : 'accion_bot', entidad: 'conversacion', entidadId: conversacionId,
          detalle: acc.datos ? `Datos: ${Object.keys(acc.datos).join(', ')}` : undefined,
        });
      }
      if (acc.etapa) await this.moverEtapa(tx, conv, acc.etapa);
    });
    this.tiempoReal.emitir(eventoId, { tipo: 'conversacion.actualizada', conversacionId });
  }

  async memoria(conversacionId: string, memoria: Record<string, unknown>) {
    const { empresaId } = await this.contexto(conversacionId);
    await this.prisma.enEmpresa(empresaId, async (tx) => {
      const c = await tx.conversacion.findUniqueOrThrow({ where: { id: conversacionId }, select: { contacto: { select: { suprimidoAt: true } } } });
      if (c.contacto.suprimidoAt) return;
      const texto = JSON.stringify(memoria);
      if (texto.length > 20_000) return; // la memoria no es un almacén: se ignora si es desproporcionada
      await tx.conversacion.update({ where: { id: conversacionId }, data: { memoria: memoria as Prisma.InputJsonValue } });
    });
  }

  /**
   * El bot solo hace avanzar el pipeline: nunca devuelve a alguien que ya está en una
   * etapa posterior ni saca a nadie de "Pagó". La excepción es "reclamo".
   */
  private async moverEtapa(tx: Tx, conv: { id: string; empresaId: string; eventoId: string; etapaId: string | null }, clave: string) {
    const etapas = await tx.pipelineEtapa.findMany({ where: { eventoId: conv.eventoId } });
    const destino = etapas.find((e) => e.clave === clave);
    const actual = etapas.find((e) => e.id === conv.etapaId);
    if (!destino || destino.id === conv.etapaId) return;
    // "Reclamo" y "Perdido" son etapas laterales: desde ellas el bot puede volver al embudo (p. ej. si después paga)
    const lateral = (e?: { clave: string }) => e?.clave === 'reclamo' || e?.clave === 'perdido';
    if (clave !== 'reclamo' && actual && !lateral(actual) && (actual.esConversion || actual.orden > destino.orden)) return;
    await tx.conversacion.update({ where: { id: conv.id }, data: { etapaId: destino.id } });
    await this.auditoria.registrar(tx, {
      empresaId: conv.empresaId, eventoId: conv.eventoId, actorTipo: 'bot', accion: 'mover_etapa', entidad: 'conversacion', entidadId: conv.id,
      antes: { etapa: actual?.nombre ?? null }, despues: { etapa: destino.nombre },
    });
  }
}
