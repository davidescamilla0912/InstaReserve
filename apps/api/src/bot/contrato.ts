/**
 * Contrato entre el backend y el bot (N8N o el bot demo).
 * Ver docs/N8N.md para el detalle y ejemplos.
 */

/** Lo que el backend envía a N8N en cada mensaje (POST a tu webhook, firmado con HMAC). */
export interface PayloadBot {
  evento_id: string;
  conversacion_id: string;
  mensaje: { id: string; texto: string; adjuntos: unknown[] };
  contacto: { id: string; nombre: string | null; username: string | null };
  canal: 'instagram' | 'facebook' | 'whatsapp';
  historial: Array<{ autor: string; texto: string; at: string }>;
  memoria: Record<string, unknown>;
  msgs_restantes: number;
  evento: { nombre: string; tipo: string };
  kb_version: number;
  kb: Record<string, unknown>;
  /** URL base para responder de forma asíncrona (opcional) */
  api_base: string;
}

/** Lo que N8N devuelve (en la respuesta del webhook o por POST /bot/v1/...). Todo es opcional. */
export interface ResultadoBot {
  respuestas: Array<{ texto: string; quickReplies?: string[] }>;
  meta: { intencion?: string; confianza?: number; productos?: string[]; [k: string]: unknown };
  alertas: Array<{ tipo: TipoAlertaBot; detalle: string; pasarAHumano?: boolean }>;
  acciones: Array<{ tipo: string; etapa?: string; datos?: Record<string, unknown> }>;
  memoria?: Record<string, unknown>;
}

export type TipoAlertaBot = 'reclamo' | 'pago' | 'baja_confianza' | 'palabra_clave';
export const TIPOS_ALERTA_BOT: TipoAlertaBot[] = ['reclamo', 'pago', 'baja_confianza', 'palabra_clave'];

/** Acepta formas cómodas de N8N: { texto }, { respuesta }, { respuestas: [...] }, o un arreglo. */
export function normalizarResultado(raw: unknown): ResultadoBot | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const o = (Array.isArray(raw) ? raw[0] : raw) as Record<string, unknown>;
  if (typeof o !== 'object' || o === null) return typeof raw === 'string' ? vacio([{ texto: raw }]) : null;
  const lista: ResultadoBot['respuestas'] = [];
  const empujar = (r: unknown) => {
    if (typeof r === 'string' && r.trim()) lista.push({ texto: r.trim() });
    else if (r && typeof r === 'object' && typeof (r as { texto?: unknown }).texto === 'string' && (r as { texto: string }).texto.trim()) {
      const x = r as { texto: string; quickReplies?: unknown };
      lista.push({ texto: x.texto.trim(), quickReplies: Array.isArray(x.quickReplies) ? x.quickReplies.filter((q) => typeof q === 'string').slice(0, 13) : undefined });
    }
  };
  if (Array.isArray(o.respuestas)) o.respuestas.forEach(empujar);
  else if (o.texto !== undefined) empujar({ texto: o.texto, quickReplies: o.quickReplies });
  else if (o.respuesta !== undefined) empujar(o.respuesta);

  const r = vacio(lista);
  if (o.meta && typeof o.meta === 'object') r.meta = o.meta as ResultadoBot['meta'];
  if (Array.isArray(o.alertas)) {
    r.alertas = o.alertas
      .filter((a): a is ResultadoBot['alertas'][number] => !!a && TIPOS_ALERTA_BOT.includes((a as { tipo: TipoAlertaBot }).tipo))
      .map((a) => ({ tipo: a.tipo, detalle: String(a.detalle ?? '').slice(0, 500), pasarAHumano: !!a.pasarAHumano }));
  }
  if (Array.isArray(o.acciones)) r.acciones = o.acciones.filter((a) => a && typeof (a as { tipo?: unknown }).tipo === 'string') as ResultadoBot['acciones'];
  if (o.memoria && typeof o.memoria === 'object') r.memoria = o.memoria as Record<string, unknown>;
  return r;
}

function vacio(respuestas: ResultadoBot['respuestas']): ResultadoBot {
  return { respuestas, meta: {}, alertas: [], acciones: [] };
}
