const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export const hora = (f: string | Date) => new Date(f).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });

export function dia(f: string | Date): string {
  const d = new Date(f);
  const hoy = new Date();
  const ayer = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === hoy.toDateString()) return 'Hoy';
  if (d.toDateString() === ayer.toDateString()) return 'Ayer';
  return `${DIAS[d.getDay()][0].toUpperCase()}${DIAS[d.getDay()].slice(1)} ${d.getDate()} ${MESES[d.getMonth()]}`;
}

export const fechaHora = (f: string | Date) => `${dia(f)} · ${hora(f)}`;

/** "ahora", "5 min", "3 h", "2 d" */
export function hace(f: string | Date | null): string {
  if (!f) return '';
  const s = (Date.now() - new Date(f).getTime()) / 1000;
  if (s < 60) return 'ahora';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d`;
}

export function duracion(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

export const numero = (n: number | null | undefined) => Number(n ?? 0).toLocaleString('es-CO');
export const dinero = (n: number | null | undefined) => '$' + numero(n);
export const iniciales = (nombre: string | null | undefined) =>
  (nombre ?? '?').trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase() || '?';

/** Tono estable a partir de un texto (para los avatares). */
export function tono(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

export const ESTADO: Record<string, string> = { bot: 'Bot', humano: 'Humano', pendiente: 'Pendiente', cerrada: 'Cerrada' };
export const ALERTA: Record<string, string> = {
  reclamo: 'Reclamo', pago: 'Pago', baja_confianza: 'Baja confianza', palabra_clave: 'Palabra clave', limite: 'Límite', bot_caido: 'Bot caído',
};
export const ROL: Record<string, string> = { superadmin: 'Super-admin', admin_empresa: 'Admin de empresa', asesor: 'Asesor' };
export const CANAL: Record<string, string> = { instagram: 'Instagram', facebook: 'Facebook', whatsapp: 'WhatsApp' };
