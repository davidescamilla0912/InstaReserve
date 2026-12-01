/**
 * Variables de entorno validadas al arrancar. Si falta algo crítico,
 * la API no inicia (mejor fallar en el despliegue que en producción).
 */
export interface Env {
  NODE_ENV: 'development' | 'test' | 'production';
  PORT: number;
  DATABASE_URL: string;
  JWT_ACCESS_SECRET: string;
  JWT_ACCESS_TTL_SECONDS: number;
  REFRESH_TTL_DAYS: number;
  CORS_ORIGINS: string[];
  THROTTLE_LOGIN_LIMIT: number;
  THROTTLE_LOGIN_IP_LIMIT: number;
  /** Días que una empresa eliminada permanece en la papelera antes del borrado definitivo. */
  PAPELERA_DIAS: number;
  /** 32 bytes en base64: cifra tokens de Meta y secretos de integraciones (AES-256-GCM). */
  ENCRYPTION_KEY: string;
  /** URL pública de la API (para mostrar la URL del webhook de Meta en el panel). */
  PUBLIC_API_URL: string;
  META_GRAPH_VERSION: string;
}

const INSEGUROS = ['cambia-esto-por-un-secreto-largo-y-aleatorio-de-48-bytes'];

export function validarEnv(raw: Record<string, unknown>): Env {
  const errores: string[] = [];
  const str = (k: string, def?: string): string => {
    const v = raw[k];
    if (typeof v === 'string' && v.trim() !== '') return v.trim();
    if (def !== undefined) return def;
    errores.push(`${k} es obligatoria`);
    return '';
  };
  const int = (k: string, def: number, min = 1): number => {
    const v = raw[k] === undefined || raw[k] === '' ? def : Number(raw[k]);
    if (!Number.isInteger(v) || v < min) errores.push(`${k} debe ser un entero ≥ ${min}`);
    return v;
  };

  const nodeEnv = str('NODE_ENV', 'development');
  if (!['development', 'test', 'production'].includes(nodeEnv)) errores.push('NODE_ENV inválido');

  const secret = str('JWT_ACCESS_SECRET');
  if (secret && secret.length < 32) errores.push('JWT_ACCESS_SECRET debe tener al menos 32 caracteres');
  if (nodeEnv === 'production' && INSEGUROS.includes(secret)) errores.push('JWT_ACCESS_SECRET usa el valor de ejemplo');

  const env: Env = {
    NODE_ENV: nodeEnv as Env['NODE_ENV'],
    PORT: int('PORT', 3000),
    DATABASE_URL: str('DATABASE_URL'),
    JWT_ACCESS_SECRET: secret,
    JWT_ACCESS_TTL_SECONDS: int('JWT_ACCESS_TTL_SECONDS', 900, 60),
    REFRESH_TTL_DAYS: int('REFRESH_TTL_DAYS', 30),
    CORS_ORIGINS: str('CORS_ORIGINS', '').split(',').map((s) => s.trim()).filter(Boolean),
    THROTTLE_LOGIN_LIMIT: int('THROTTLE_LOGIN_LIMIT', 5),
    THROTTLE_LOGIN_IP_LIMIT: int('THROTTLE_LOGIN_IP_LIMIT', 30),
    PAPELERA_DIAS: int('PAPELERA_DIAS', 30),
    ENCRYPTION_KEY: str('ENCRYPTION_KEY'),
    PUBLIC_API_URL: str('PUBLIC_API_URL', 'http://localhost:3000'),
    META_GRAPH_VERSION: str('META_GRAPH_VERSION', 'v21.0'),
  };

  if (env.ENCRYPTION_KEY && Buffer.from(env.ENCRYPTION_KEY, 'base64').length !== 32) errores.push('ENCRYPTION_KEY debe ser de 32 bytes en base64');
  if (errores.length) throw new Error(`Configuración inválida:\n - ${errores.join('\n - ')}`);
  return env;
}
