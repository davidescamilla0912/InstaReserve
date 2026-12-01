import { validarEnv } from './env';

const base = { DATABASE_URL: 'postgresql://x', JWT_ACCESS_SECRET: 'a'.repeat(40), ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64') };

describe('validarEnv', () => {
  it('aplica valores por defecto', () => {
    expect(validarEnv(base)).toMatchObject({ PORT: 3000, JWT_ACCESS_TTL_SECONDS: 900, THROTTLE_LOGIN_LIMIT: 5, CORS_ORIGINS: [] });
  });

  it('falla si falta la base de datos o el secreto es corto', () => {
    const intento = () => validarEnv({ JWT_ACCESS_SECRET: 'corto' });
    expect(intento).toThrow(/DATABASE_URL es obligatoria/);
    expect(intento).toThrow(/JWT_ACCESS_SECRET debe tener al menos 32/);
  });

  it('no permite el secreto de ejemplo en producción', () => {
    expect(() =>
      validarEnv({ ...base, NODE_ENV: 'production', JWT_ACCESS_SECRET: 'cambia-esto-por-un-secreto-largo-y-aleatorio-de-48-bytes' }),
    ).toThrow(/valor de ejemplo/);
  });

  it('separa los orígenes CORS', () => {
    expect(validarEnv({ ...base, CORS_ORIGINS: 'https://a.co, https://b.co' }).CORS_ORIGINS).toEqual(['https://a.co', 'https://b.co']);
  });
});
