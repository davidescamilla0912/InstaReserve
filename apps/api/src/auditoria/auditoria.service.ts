import { Global, Injectable, Module } from '@nestjs/common';
import { ActorTipo, Prisma } from '@prisma/client';
import type { Tx } from '../prisma/prisma.service';

export interface EntradaAuditoria {
  empresaId?: string | null;
  eventoId?: string | null;
  actorTipo?: ActorTipo;
  actorId?: string | null;
  accion: string;
  entidad?: string;
  entidadId?: string;
  antes?: unknown;
  despues?: unknown;
  detalle?: string;
  ip?: string | null;
}

const json = (v: unknown) => (v === undefined || v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));

/**
 * Registro de solo inserción. Siempre se escribe dentro de la misma
 * transacción que el cambio: si el cambio falla, no queda registro, y viceversa.
 */
@Injectable()
export class AuditoriaService {
  registrar(tx: Tx, e: EntradaAuditoria): Promise<unknown> {
    return tx.auditoria.create({
      data: {
        empresaId: e.empresaId ?? null,
        eventoId: e.eventoId ?? null,
        actorTipo: e.actorTipo ?? ActorTipo.usuario,
        actorId: e.actorId ?? null,
        accion: e.accion,
        entidad: e.entidad,
        entidadId: e.entidadId,
        antes: json(e.antes),
        despues: json(e.despues),
        detalle: e.detalle,
        ip: e.ip ?? null,
      },
    });
  }
}

@Global()
@Module({ providers: [AuditoriaService], exports: [AuditoriaService] })
export class AuditoriaModule {}
