/**
 * Cliente de la API. El access token vive solo en memoria (no en localStorage);
 * el refresh token va en una cookie httpOnly que el navegador envía solo a /api/v1/auth.
 * Si una petición responde 401, se renueva la sesión una vez y se reintenta.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public datos?: unknown,
  ) {
    super(message);
  }
}

let accessToken: string | null = null;
let renovando: Promise<boolean> | null = null;
const oyentesToken = new Set<(t: string | null) => void>();

export const tokenActual = () => accessToken;
export function fijarToken(t: string | null) {
  accessToken = t;
  oyentesToken.forEach((f) => f(t));
}
export const alCambiarToken = (f: (t: string | null) => void) => {
  oyentesToken.add(f);
  return () => oyentesToken.delete(f);
};

/** Avisa a las demás pestañas cuando se cierra la sesión (en un equipo compartido no quedan abiertas). */
const canalSesion = typeof window !== 'undefined' && 'BroadcastChannel' in window ? new BroadcastChannel('ir-sesion') : null;
canalSesion?.addEventListener('message', (e) => {
  if (e.data === 'salir') {
    accessToken = null;
    window.location.href = '/login';
  }
});
export const anunciarSalida = () => canalSesion?.postMessage('salir');

const pedirRefresh = () =>
  fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', credentials: 'same-origin' });

/**
 * Renueva el access token con la cookie. Una sola renovación a la vez, también entre pestañas
 * (Web Locks): si dos pestañas renovaran a la vez con el mismo token, el backend lo tomaría como
 * robo y cerraría la sesión en todas.
 */
export function renovarSesion(): Promise<boolean> {
  renovando ??= (
    typeof navigator !== 'undefined' && navigator.locks
      ? // locks.request devuelve lo que resuelve el callback (los tipos de TS no lo desenvuelven)
        (navigator.locks.request('ir-refresh', () => pedirRefresh()) as unknown as Promise<Response>)
      : pedirRefresh()
  )
    .then(async (r) => {
      if (!r.ok) {
        fijarToken(null);
        return false;
      }
      fijarToken((await r.json()).accessToken);
      return true;
    })
    .catch(() => false)
    .finally(() => {
      renovando = null;
    });
  return renovando;
}

function mensajeError(datos: unknown, status: number): string {
  const m = (datos as { message?: unknown })?.message;
  if (Array.isArray(m)) return m.join(' · ');
  if (typeof m === 'string') return m;
  if (status === 0) return 'No hay conexión con el servidor';
  return `Error ${status}`;
}

export async function api<T = unknown>(ruta: string, opciones: { method?: string; body?: unknown; reintento?: boolean } = {}): Promise<T> {
  const { method = 'GET', body, reintento = true } = opciones;
  let res: Response;
  try {
    res = await fetch(`/api/v1${ruta}`, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError('No hay conexión con el servidor', 0);
  }
  if (res.status === 401 && reintento && !ruta.startsWith('/auth/')) {
    if (await renovarSesion()) return api<T>(ruta, { ...opciones, reintento: false });
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
      window.location.href = `/login?volver=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    }
  }
  if (res.status === 204) return undefined as T;
  const texto = await res.text();
  let datos: unknown = texto;
  try {
    datos = texto ? JSON.parse(texto) : null;
  } catch {
    /* texto plano */
  }
  if (!res.ok) throw new ApiError(mensajeError(datos, res.status), res.status, datos);
  return datos as T;
}

export const get = <T>(ruta: string) => api<T>(ruta);
export const post = <T>(ruta: string, body: unknown = {}) => api<T>(ruta, { method: 'POST', body });
export const put = <T>(ruta: string, body: unknown) => api<T>(ruta, { method: 'PUT', body });
export const patch = <T>(ruta: string, body: unknown) => api<T>(ruta, { method: 'PATCH', body });
export const del = <T>(ruta: string) => api<T>(ruta, { method: 'DELETE' });
