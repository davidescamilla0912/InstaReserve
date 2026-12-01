/**
 * Entorno de las pruebas e2e: base de datos separada (instareserve_test),
 * la misma instancia de docker compose. Se puede sobreescribir con TEST_DATABASE_URL
 * y TEST_DATABASE_OWNER_URL (p. ej. en CI).
 */
const base = 'localhost:5433/instareserve_test?schema=public';

Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? `postgresql://ir_app:ir_app_dev@${base}`,
  DATABASE_OWNER_URL: process.env.TEST_DATABASE_OWNER_URL ?? `postgresql://ir_owner:ir_owner_dev@${base}`,
  JWT_ACCESS_SECRET: 'secreto-solo-para-pruebas-e2e-0123456789abcdef',
  JWT_ACCESS_TTL_SECONDS: '900',
  REFRESH_TTL_DAYS: '30',
  CORS_ORIGINS: 'http://localhost:3001',
  THROTTLE_LOGIN_LIMIT: '1000',
  THROTTLE_LOGIN_EMAIL_LIMIT: '1000',
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  PUBLIC_API_URL: 'http://localhost:3000',
});

export {};
