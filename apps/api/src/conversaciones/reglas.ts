import { Prisma } from '@prisma/client';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import type { Tx } from '../prisma/prisma.service';

/**
 * Reglas de Meta para responder (Instagram y Messenger):
 *  - abierta:     hasta 24 h después del último mensaje del cliente → respuesta normal (bot o humano).
 *  - human_agent: de 24 h a 7 días → solo una persona, con la etiqueta HUMAN_AGENT.
 *  - cerrada:     más de 7 días → no se puede escribir hasta que el cliente vuelva a hablar.
 */
export const H24 = 24 * 3600 * 1000;
export const D7 = 7 * 86_400_000;

export type EstadoVentana = 'abierta' | 'human_agent' | 'cerrada';

export function ventanaMeta(ultimoEntranteAt: Date | null, ahora = new Date()) {
  if (!ultimoEntranteAt) return { estado: 'cerrada' as EstadoVentana, abiertaHasta: null, humanAgentHasta: null };
  const t = ultimoEntranteAt.getTime();
  const edad = ahora.getTime() - t;
  const estado: EstadoVentana = edad <= H24 ? 'abierta' : edad <= D7 ? 'human_agent' : 'cerrada';
  return { estado, abiertaHasta: new Date(t + H24), humanAgentHasta: new Date(t + D7) };
}

/** Límite de caracteres de cada canal. */
export const MAX_CARACTERES: Record<string, number> = { instagram: 1000, facebook: 2000, whatsapp: 4096 };

export async function mensajeSistema(tx: Tx, conv: { id: string; empresaId: string; eventoId: string }, texto: string) {
  return tx.mensaje.create({
    data: { empresaId: conv.empresaId, eventoId: conv.eventoId, conversacionId: conv.id, direccion: 'saliente', autor: 'sistema', texto },
  });
}

/**
 * Una persona toma la conversación: el bot queda en silencio en ese chat.
 * Se usa al pulsar "Tomar control" y automáticamente cuando un asesor escribe.
 */
export async function tomarControl(
  tx: Tx,
  auditoria: AuditoriaService,
  conv: { id: string; empresaId: string; eventoId: string; estado: string },
  usuario: { id: string; nombre: string },
  opciones: { automatico: boolean; ip?: string | null },
) {
  await tx.conversacion.update({
    where: { id: conv.id },
    data: { estado: 'humano', asignadoAId: usuario.id, tomadoAt: new Date(), huboHumano: true },
  });
  await mensajeSistema(tx, conv, `${usuario.nombre} tomó el control${opciones.automatico ? ' al responder' : ''} · el bot queda en silencio`);
  await auditoria.registrar(tx, {
    empresaId: conv.empresaId, eventoId: conv.eventoId, actorId: usuario.id, ip: opciones.ip,
    accion: 'tomar_control', entidad: 'conversacion', entidadId: conv.id,
    antes: { estado: conv.estado }, despues: { estado: 'humano' }, detalle: opciones.automatico ? 'Automático al escribir' : 'Manual',
  });
}

/** Pasa una conversación del bot a "pendiente" (esperando a una persona) y deja una alerta. */
export async function pasarAPendiente(
  tx: Tx,
  conv: { id: string; empresaId: string; eventoId: string },
  alerta: { tipo: Prisma.AlertaCreateManyInput['tipo']; detalle: string; mensajeId?: string },
  textoSistema: string,
) {
  await tx.conversacion.update({
    where: { id: conv.id },
    data: { estado: 'pendiente', huboHumano: true, pendienteDesde: new Date() },
  });
  await mensajeSistema(tx, conv, textoSistema);
  await tx.alerta.create({
    data: { empresaId: conv.empresaId, eventoId: conv.eventoId, conversacionId: conv.id, mensajeId: alerta.mensajeId, tipo: alerta.tipo, detalle: alerta.detalle },
  });
}

export function inicioDeMes(ahora = new Date()): Date {
  return new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), 1));
}
