-- AlterTable
ALTER TABLE "canales" ADD COLUMN     "simulado" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ajustes" (
    "clave" TEXT NOT NULL,
    "valor" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ajustes_pkey" PRIMARY KEY ("clave")
);


-- Tabla global sin RLS: solo la usan servicios del super-admin y de integración.
GRANT SELECT, INSERT, UPDATE, DELETE ON "ajustes" TO ir_app;
