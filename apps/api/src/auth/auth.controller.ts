import { Body, Controller, Get, Headers, HttpCode, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ClienteIp, Publica, Usuario, UsuarioActual } from '../common/contexto';
import { CambiarClaveDto, LoginDto, RefreshDto } from './auth.dto';
import { AuthService } from './auth.service';
import { LoginThrottleGuard } from './login-throttle.guard';

/**
 * El refresh token viaja en una cookie httpOnly (el JavaScript del navegador no puede leerla)
 * limitada a las rutas de /auth. Los clientes que no son navegador pueden mandarlo en el body.
 */
const COOKIE = 'ir_refresh';
const RUTA_COOKIE = '/api/v1/auth';
const opcionesCookie = () => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: RUTA_COOKIE,
  maxAge: Number(process.env.REFRESH_TTL_DAYS ?? 30) * 86_400_000,
});

/** Para el navegador el refresh token solo vive en la cookie httpOnly: un XSS no puede leerlo de la respuesta. */
function paraCliente<T extends { refreshToken: string }>(r: T, cliente?: string) {
  if (cliente === 'api') return r;
  const { refreshToken: _r, ...resto } = r;
  void _r;
  return resto;
}

function leerCookie(req: Request): string | undefined {
  const par = (req.headers.cookie ?? '').split(';').map((s) => s.trim()).find((s) => s.startsWith(`${COOKIE}=`));
  return par ? decodeURIComponent(par.slice(COOKIE.length + 1)) : undefined;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Límite: 5 intentos/min por cuenta y 30/min por IP (THROTTLE_LOGIN_LIMIT, THROTTLE_LOGIN_IP_LIMIT). */
  @Publica()
  @UseGuards(LoginThrottleGuard)
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @ClienteIp() ip: string | null, @Res({ passthrough: true }) res: Response, @Headers('user-agent') ua?: string, @Headers('x-ir-cliente') cliente?: string) {
    const r = await this.auth.login(dto.email, dto.password, ip, ua);
    res.cookie(COOKIE, r.refreshToken, opcionesCookie());
    return paraCliente(r, cliente);
  }

  @Publica()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Body() dto: RefreshDto, @Req() req: Request, @ClienteIp() ip: string | null, @Res({ passthrough: true }) res: Response, @Headers('user-agent') ua?: string, @Headers('x-ir-cliente') cliente?: string) {
    const token = dto.refreshToken ?? leerCookie(req);
    if (!token) throw new UnauthorizedException('Sesión inválida');
    try {
      const r = await this.auth.refresh(token, ip, ua);
      res.cookie(COOKIE, r.refreshToken, opcionesCookie());
      return paraCliente(r, cliente);
    } catch (e) {
      res.clearCookie(COOKIE, { path: RUTA_COOKIE });
      throw e;
    }
  }

  @Publica()
  @Post('logout')
  @HttpCode(204)
  async logout(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const token = dto.refreshToken ?? leerCookie(req);
    if (token) await this.auth.logout(token);
    res.clearCookie(COOKIE, { path: RUTA_COOKIE });
  }

  /** Cambiar la propia contraseña: cierra las demás sesiones y deja esta abierta con tokens nuevos. */
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('cambiar-clave')
  @HttpCode(200)
  async cambiarClave(@Body() dto: CambiarClaveDto, @Usuario() u: UsuarioActual, @ClienteIp() ip: string | null, @Res({ passthrough: true }) res: Response, @Headers('user-agent') ua?: string) {
    const r = await this.auth.cambiarClave(u, dto.actual, dto.nueva, ip, ua);
    res.cookie(COOKIE, r.refreshToken, opcionesCookie());
    return { accessToken: r.accessToken, expiresIn: r.expiresIn };
  }

  @Get('me')
  me(@Usuario() usuario: UsuarioActual) {
    return this.auth.perfil(usuario);
  }
}
