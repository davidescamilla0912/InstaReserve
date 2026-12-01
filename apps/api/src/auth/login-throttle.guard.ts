import { CanActivate, ExecutionContext, HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { Response } from 'express';
import type { RequestConContexto } from '../common/contexto';

const VENTANA_MS = 60_000;
export const MENSAJE_DEMASIADOS_INTENTOS = 'Demasiados intentos de inicio de sesión. Espera un minuto e inténtalo de nuevo.';

/**
 * Límite anti fuerza bruta del login, en dos niveles:
 *  - por cuenta (IP + correo): 5 intentos/min. Protege cada cuenta sin que un
 *    equipo que comparte la IP de la oficina se bloquee entre sí.
 *  - por IP: 30 intentos/min. Frena a quien prueba muchas cuentas desde un mismo lugar.
 * La clave por cuenta incluye la IP para que un atacante no pueda bloquear
 * a un usuario legítimo desde otro lugar solo con conocer su correo.
 */
@Injectable()
export class LoginThrottleGuard implements CanActivate {
  constructor(@Inject(ThrottlerStorage) private readonly storage: ThrottlerStorage) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<RequestConContexto>();
    const ip = req.ip ?? 'desconocida';
    const body = req.body as { email?: unknown } | undefined;
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase().slice(0, 254) : '';

    // Se leen en cada petición para poder ajustarlos sin reiniciar (y en las pruebas)
    const porCuenta = Number(process.env.THROTTLE_LOGIN_LIMIT ?? 5);
    const porIp = Number(process.env.THROTTLE_LOGIN_IP_LIMIT ?? 30);
    const porCorreo = Number(process.env.THROTTLE_LOGIN_EMAIL_LIMIT ?? 20);

    const [cuenta, red, correo] = await Promise.all([
      this.storage.increment(`login:cuenta:${ip}:${email}`, VENTANA_MS, porCuenta, VENTANA_MS, 'login-cuenta'),
      this.storage.increment(`login:ip:${ip}`, VENTANA_MS, porIp, VENTANA_MS, 'login-ip'),
      // 20 intentos en 10 min desde cualquier IP → bloqueo de 10 min para ese correo (ataque distribuido)
      this.storage.increment(`login:correo:${email}`, 10 * VENTANA_MS, porCorreo, 10 * VENTANA_MS, 'login-correo'),
    ]);

    const bloqueos = [cuenta, red, correo].filter((x) => x.isBlocked);
    if (bloqueos.length) {
      const segundos = Math.max(...bloqueos.map((x) => x.timeToBlockExpire), 1);
      ctx.switchToHttp().getResponse<Response>().setHeader('Retry-After', String(segundos));
      throw new HttpException(
        { statusCode: HttpStatus.TOO_MANY_REQUESTS, message: MENSAJE_DEMASIADOS_INTENTOS, reintentarEnSegundos: segundos },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
