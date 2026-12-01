-- AlterTable
ALTER TABLE "empresas" ADD COLUMN     "eliminada_at" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "empresas_eliminada_at_idx" ON "empresas"("eliminada_at");

