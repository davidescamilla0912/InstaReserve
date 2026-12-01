import { Global, Injectable, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

export type Tx = Prisma.TransactionClient;

/**
 * Acceso a PostgreSQL con aislamiento por empresa.
 *
 * Las tablas de negocio tienen Row Level Security: fuera de una de estas
 * transacciones devuelven 0 filas. Por eso todo acceso a datos de negocio
 * pasa por:
 *   - enEmpresa(id, fn): solo ve y escribe filas de esa empresa.
 *   - sistema(fn):       sin filtro. Solo después de validar permisos
 *                        (super-admin, login, resolución de acceso).
 * Las tablas globales (usuarios, sesiones, integraciones_api) no tienen RLS.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  enEmpresa<T>(empresaId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.$transaction(async (tx) => {
      // set_config(..., true) = SET LOCAL: muere con la transacción, seguro con pools de conexiones
      await tx.$executeRaw`SELECT set_config('app.empresa_id', ${empresaId}, true)`;
      return fn(tx);
    });
  }

  sistema<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.bypass_rls', 'on', true)`;
      return fn(tx);
    });
  }
}

@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
