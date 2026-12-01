import { execSync } from 'node:child_process';
import path from 'node:path';
import './env-test';

/**
 * Aplica las migraciones pendientes a la base de pruebas (no destructivo).
 * No hace falta vaciarla: cada archivo de pruebas crea sus datos con un sufijo único.
 */
export default function globalSetup(): void {
  execSync('npx prisma migrate deploy', {
    cwd: path.resolve(__dirname, '..'),
    env: process.env,
    stdio: 'pipe',
  });
}
