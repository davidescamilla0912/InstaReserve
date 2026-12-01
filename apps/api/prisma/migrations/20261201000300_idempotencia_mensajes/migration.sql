-- AlterTable
ALTER TABLE "mensajes" ADD COLUMN     "clave_idempotencia" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "mensajes_clave_idempotencia_key" ON "mensajes"("clave_idempotencia");

