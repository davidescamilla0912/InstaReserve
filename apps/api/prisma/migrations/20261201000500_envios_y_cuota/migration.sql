-- AlterEnum
ALTER TYPE "EstadoEnvio" ADD VALUE 'enviando';

-- CreateIndex
CREATE INDEX "mensajes_evento_id_autor_created_at_idx" ON "mensajes"("evento_id", "autor", "created_at");

-- CreateIndex
CREATE INDEX "mensajes_estado_envio_created_at_idx" ON "mensajes"("estado_envio", "created_at");

