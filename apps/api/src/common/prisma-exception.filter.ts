import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';

/** Traduce errores conocidos de Prisma a respuestas HTTP sin filtrar detalles internos. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Prisma');

  catch(err: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const map: Record<string, [number, string]> = {
      P2002: [HttpStatus.CONFLICT, 'Ya existe un registro con esos datos'],
      P2003: [HttpStatus.BAD_REQUEST, 'Referencia inválida'],
      P2025: [HttpStatus.NOT_FOUND, 'No encontrado'],
    };
    const [status, message] = map[err.code] ?? [HttpStatus.INTERNAL_SERVER_ERROR, 'Error interno'];
    if (status === HttpStatus.INTERNAL_SERVER_ERROR) this.logger.error(`${err.code}: ${err.message}`);
    res.status(status).json({ statusCode: status, message });
  }
}
