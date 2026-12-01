/** Utilidades de texto para reglas de palabras clave (sin tildes, palabra completa). */
export const norm = (s: unknown) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "pago" no coincide con "pagina"; "ya pague" coincide con "Ya pagué 🙌". */
export function contienePalabra(textoNormalizado: string, palabra: string): boolean {
  const k = norm(palabra).trim();
  return !!k && new RegExp(`(^|[^a-z0-9])${reEsc(k)}($|[^a-z0-9])`).test(textoNormalizado);
}

export const buscarPalabra = (t: string, lista: unknown) =>
  (Array.isArray(lista) ? lista : []).find((k) => typeof k === 'string' && contienePalabra(t, k)) as string | undefined;

export const rellenar = (plantilla: string, datos: Record<string, string | undefined>) =>
  plantilla.replace(/\{(\w+)\}/g, (m, k: string) => (datos[k] !== undefined ? String(datos[k]) : m));

export const dinero = (n: unknown) => '$' + Number(n || 0).toLocaleString('es-CO');
