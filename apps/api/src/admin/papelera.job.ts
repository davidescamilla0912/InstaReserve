import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { MetaEnvioService } from '../meta/meta-envio.service';
import { AdminService } from './admin.service';

const CADA_MS = 6 * 3600 * 1000; // cada 6 horas

/**
 * Vacía la papelera: borra definitivamente las empresas que llevan más de
 * PAPELERA_DIAS eliminadas. Si hay varias instancias de la API, el candado
 * de PostgreSQL en purgarPapelera() garantiza que solo una lo haga.
 */
@Injectable()
export class PapeleraJob implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(PapeleraJob.name);
  private timer?: NodeJS.Timeout;
  private reenvio?: NodeJS.Timeout;

  constructor(
    private readonly admin: AdminService,
    private readonly config: ConfigService<Env, true>,
    private readonly envio: MetaEnvioService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;
    this.timer = setInterval(() => void this.ejecutar(), CADA_MS);
    this.timer.unref();
    // Reenvío de mensajes que quedaron sin salir hacia Meta
    this.reenvio = setInterval(() => void this.envio.reenviarPendientes().catch((e) => this.logger.error(e)), 30_000);
    this.reenvio.unref();
    setTimeout(() => void this.ejecutar(), 30_000).unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.reenvio) clearInterval(this.reenvio);
  }

  async ejecutar(): Promise<number> {
    try {
      const n = await this.admin.purgarPapelera(this.config.get('PAPELERA_DIAS', { infer: true }));
      if (n) this.logger.log(`Papelera: ${n} empresa(s) eliminadas definitivamente`);
      return n;
    } catch (e) {
      this.logger.error(`Falló la purga de la papelera: ${(e as Error).message}`);
      return 0;
    }
  }
}
