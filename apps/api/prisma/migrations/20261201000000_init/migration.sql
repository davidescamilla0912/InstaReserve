-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "EstadoEmpresa" AS ENUM ('activa', 'suspendida');

-- CreateEnum
CREATE TYPE "TipoEvento" AS ENUM ('academia', 'evento', 'otro');

-- CreateEnum
CREATE TYPE "EstadoEvento" AS ENUM ('borrador', 'activo', 'pausado');

-- CreateEnum
CREATE TYPE "RolEmpresa" AS ENUM ('admin_empresa', 'asesor');

-- CreateEnum
CREATE TYPE "TipoCanal" AS ENUM ('instagram', 'facebook', 'whatsapp');

-- CreateEnum
CREATE TYPE "EstadoCanal" AS ENUM ('conectado', 'desconectado');

-- CreateEnum
CREATE TYPE "EstadoConversacion" AS ENUM ('bot', 'humano', 'pendiente', 'cerrada');

-- CreateEnum
CREATE TYPE "DireccionMensaje" AS ENUM ('entrante', 'saliente');

-- CreateEnum
CREATE TYPE "AutorMensaje" AS ENUM ('contacto', 'bot', 'asesor', 'sistema');

-- CreateEnum
CREATE TYPE "EstadoEnvio" AS ENUM ('pendiente', 'enviado', 'fallido', 'descartado');

-- CreateEnum
CREATE TYPE "TipoAlerta" AS ENUM ('reclamo', 'pago', 'baja_confianza', 'palabra_clave', 'limite', 'bot_caido');

-- CreateEnum
CREATE TYPE "EstadoAlerta" AS ENUM ('abierta', 'atendida');

-- CreateEnum
CREATE TYPE "ActorTipo" AS ENUM ('usuario', 'bot', 'sistema');

-- CreateTable
CREATE TABLE "usuarios" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "es_superadmin" BOOLEAN NOT NULL DEFAULT false,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "ultimo_login_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "usuarios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sesiones" (
    "id" UUID NOT NULL,
    "usuario_id" UUID NOT NULL,
    "familia" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expira_at" TIMESTAMPTZ(3) NOT NULL,
    "revocada_at" TIMESTAMPTZ(3),
    "reemplazada_por" UUID,
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sesiones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integraciones_api" (
    "id" UUID NOT NULL,
    "nombre" TEXT NOT NULL,
    "key_prefix" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "scopes" TEXT[],
    "activa" BOOLEAN NOT NULL DEFAULT true,
    "ultimo_uso_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integraciones_api_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "empresas" (
    "id" UUID NOT NULL,
    "nombre" TEXT NOT NULL,
    "nit" TEXT,
    "estado" "EstadoEmpresa" NOT NULL DEFAULT 'activa',
    "plan" TEXT NOT NULL DEFAULT 'pro',
    "color" TEXT NOT NULL DEFAULT '#6d3cf5',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "empresas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "eventos" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "nombre" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "tipo" "TipoEvento" NOT NULL,
    "estado" "EstadoEvento" NOT NULL DEFAULT 'borrador',
    "limite_msgs_conversacion" INTEGER NOT NULL DEFAULT 20,
    "cuota_msgs_mes" INTEGER NOT NULL DEFAULT 3000,
    "zona_horaria" TEXT NOT NULL DEFAULT 'America/Bogota',
    "kb_version_activa" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "eventos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "membresias" (
    "usuario_id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "rol" "RolEmpresa" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "membresias_pkey" PRIMARY KEY ("usuario_id","empresa_id")
);

-- CreateTable
CREATE TABLE "usuario_eventos" (
    "usuario_id" UUID NOT NULL,
    "evento_id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,

    CONSTRAINT "usuario_eventos_pkey" PRIMARY KEY ("usuario_id","evento_id")
);

-- CreateTable
CREATE TABLE "canales" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "evento_id" UUID NOT NULL,
    "tipo" "TipoCanal" NOT NULL,
    "external_id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "token_cifrado" TEXT,
    "estado" "EstadoCanal" NOT NULL DEFAULT 'conectado',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "canales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kb_versiones" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "evento_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "contenido" JSONB NOT NULL,
    "creado_por_id" UUID,
    "publicada_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kb_versiones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pipeline_etapas" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "evento_id" UUID NOT NULL,
    "clave" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "orden" INTEGER NOT NULL,
    "es_conversion" BOOLEAN NOT NULL DEFAULT false,
    "color" TEXT NOT NULL DEFAULT '#9a96a3',

    CONSTRAINT "pipeline_etapas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contactos" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "evento_id" UUID NOT NULL,
    "canal_id" UUID NOT NULL,
    "external_user_id" TEXT NOT NULL,
    "nombre" TEXT,
    "username" TEXT,
    "telefono" TEXT,
    "email" TEXT,
    "consentimiento_at" TIMESTAMPTZ(3),
    "suprimido_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "contactos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversaciones" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "evento_id" UUID NOT NULL,
    "contacto_id" UUID NOT NULL,
    "canal_id" UUID NOT NULL,
    "estado" "EstadoConversacion" NOT NULL DEFAULT 'bot',
    "asignado_a_id" UUID,
    "tomado_at" TIMESTAMPTZ(3),
    "hubo_humano" BOOLEAN NOT NULL DEFAULT false,
    "etapa_id" UUID,
    "msgs_bot_count" INTEGER NOT NULL DEFAULT 0,
    "no_leidos" INTEGER NOT NULL DEFAULT 0,
    "memoria" JSONB NOT NULL DEFAULT '{}',
    "pendiente_desde" TIMESTAMPTZ(3),
    "ultimo_entrante_at" TIMESTAMPTZ(3),
    "ultimo_mensaje_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "conversaciones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mensajes" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "evento_id" UUID NOT NULL,
    "conversacion_id" UUID NOT NULL,
    "direccion" "DireccionMensaje" NOT NULL,
    "autor" "AutorMensaje" NOT NULL,
    "usuario_id" UUID,
    "texto" TEXT NOT NULL,
    "adjuntos" JSONB NOT NULL DEFAULT '[]',
    "external_id" TEXT,
    "meta" JSONB,
    "estado_envio" "EstadoEnvio",
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mensajes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alertas" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "evento_id" UUID NOT NULL,
    "conversacion_id" UUID NOT NULL,
    "mensaje_id" UUID,
    "tipo" "TipoAlerta" NOT NULL,
    "detalle" TEXT NOT NULL,
    "estado" "EstadoAlerta" NOT NULL DEFAULT 'abierta',
    "atendida_por_id" UUID,
    "atendida_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alertas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "etiquetas" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "nombre" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "clave" TEXT,

    CONSTRAINT "etiquetas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversacion_etiquetas" (
    "conversacion_id" UUID NOT NULL,
    "etiqueta_id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,

    CONSTRAINT "conversacion_etiquetas_pkey" PRIMARY KEY ("conversacion_id","etiqueta_id")
);

-- CreateTable
CREATE TABLE "auditoria" (
    "id" BIGSERIAL NOT NULL,
    "empresa_id" UUID,
    "evento_id" UUID,
    "actor_tipo" "ActorTipo" NOT NULL,
    "actor_id" UUID,
    "accion" TEXT NOT NULL,
    "entidad" TEXT,
    "entidad_id" TEXT,
    "antes" JSONB,
    "despues" JSONB,
    "detalle" TEXT,
    "ip" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "usuarios_email_key" ON "usuarios"("email");

-- CreateIndex
CREATE UNIQUE INDEX "sesiones_token_hash_key" ON "sesiones"("token_hash");

-- CreateIndex
CREATE INDEX "sesiones_usuario_id_idx" ON "sesiones"("usuario_id");

-- CreateIndex
CREATE INDEX "sesiones_familia_idx" ON "sesiones"("familia");

-- CreateIndex
CREATE UNIQUE INDEX "integraciones_api_key_hash_key" ON "integraciones_api"("key_hash");

-- CreateIndex
CREATE INDEX "eventos_empresa_id_idx" ON "eventos"("empresa_id");

-- CreateIndex
CREATE UNIQUE INDEX "eventos_empresa_id_slug_key" ON "eventos"("empresa_id", "slug");

-- CreateIndex
CREATE INDEX "membresias_empresa_id_idx" ON "membresias"("empresa_id");

-- CreateIndex
CREATE INDEX "usuario_eventos_empresa_id_idx" ON "usuario_eventos"("empresa_id");

-- CreateIndex
CREATE INDEX "canales_empresa_id_idx" ON "canales"("empresa_id");

-- CreateIndex
CREATE INDEX "canales_evento_id_idx" ON "canales"("evento_id");

-- CreateIndex
CREATE UNIQUE INDEX "canales_tipo_external_id_key" ON "canales"("tipo", "external_id");

-- CreateIndex
CREATE INDEX "kb_versiones_empresa_id_idx" ON "kb_versiones"("empresa_id");

-- CreateIndex
CREATE UNIQUE INDEX "kb_versiones_evento_id_version_key" ON "kb_versiones"("evento_id", "version");

-- CreateIndex
CREATE INDEX "pipeline_etapas_empresa_id_idx" ON "pipeline_etapas"("empresa_id");

-- CreateIndex
CREATE UNIQUE INDEX "pipeline_etapas_evento_id_clave_key" ON "pipeline_etapas"("evento_id", "clave");

-- CreateIndex
CREATE INDEX "contactos_empresa_id_idx" ON "contactos"("empresa_id");

-- CreateIndex
CREATE INDEX "contactos_evento_id_idx" ON "contactos"("evento_id");

-- CreateIndex
CREATE UNIQUE INDEX "contactos_canal_id_external_user_id_key" ON "contactos"("canal_id", "external_user_id");

-- CreateIndex
CREATE INDEX "conversaciones_empresa_id_idx" ON "conversaciones"("empresa_id");

-- CreateIndex
CREATE INDEX "conversaciones_evento_id_estado_ultimo_mensaje_at_idx" ON "conversaciones"("evento_id", "estado", "ultimo_mensaje_at" DESC);

-- CreateIndex
CREATE INDEX "conversaciones_contacto_id_idx" ON "conversaciones"("contacto_id");

-- CreateIndex
CREATE UNIQUE INDEX "mensajes_external_id_key" ON "mensajes"("external_id");

-- CreateIndex
CREATE INDEX "mensajes_conversacion_id_created_at_idx" ON "mensajes"("conversacion_id", "created_at");

-- CreateIndex
CREATE INDEX "mensajes_evento_id_created_at_idx" ON "mensajes"("evento_id", "created_at");

-- CreateIndex
CREATE INDEX "mensajes_empresa_id_idx" ON "mensajes"("empresa_id");

-- CreateIndex
CREATE INDEX "alertas_evento_id_estado_created_at_idx" ON "alertas"("evento_id", "estado", "created_at" DESC);

-- CreateIndex
CREATE INDEX "alertas_empresa_id_idx" ON "alertas"("empresa_id");

-- CreateIndex
CREATE UNIQUE INDEX "etiquetas_empresa_id_nombre_key" ON "etiquetas"("empresa_id", "nombre");

-- CreateIndex
CREATE INDEX "conversacion_etiquetas_empresa_id_idx" ON "conversacion_etiquetas"("empresa_id");

-- CreateIndex
CREATE INDEX "auditoria_empresa_id_created_at_idx" ON "auditoria"("empresa_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "auditoria_evento_id_created_at_idx" ON "auditoria"("evento_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "sesiones" ADD CONSTRAINT "sesiones_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eventos" ADD CONSTRAINT "eventos_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "empresas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membresias" ADD CONSTRAINT "membresias_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membresias" ADD CONSTRAINT "membresias_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "empresas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usuario_eventos" ADD CONSTRAINT "usuario_eventos_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usuario_eventos" ADD CONSTRAINT "usuario_eventos_evento_id_fkey" FOREIGN KEY ("evento_id") REFERENCES "eventos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "canales" ADD CONSTRAINT "canales_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "empresas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "canales" ADD CONSTRAINT "canales_evento_id_fkey" FOREIGN KEY ("evento_id") REFERENCES "eventos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_versiones" ADD CONSTRAINT "kb_versiones_evento_id_fkey" FOREIGN KEY ("evento_id") REFERENCES "eventos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pipeline_etapas" ADD CONSTRAINT "pipeline_etapas_evento_id_fkey" FOREIGN KEY ("evento_id") REFERENCES "eventos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contactos" ADD CONSTRAINT "contactos_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "empresas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contactos" ADD CONSTRAINT "contactos_canal_id_fkey" FOREIGN KEY ("canal_id") REFERENCES "canales"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversaciones" ADD CONSTRAINT "conversaciones_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "empresas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversaciones" ADD CONSTRAINT "conversaciones_evento_id_fkey" FOREIGN KEY ("evento_id") REFERENCES "eventos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversaciones" ADD CONSTRAINT "conversaciones_contacto_id_fkey" FOREIGN KEY ("contacto_id") REFERENCES "contactos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversaciones" ADD CONSTRAINT "conversaciones_canal_id_fkey" FOREIGN KEY ("canal_id") REFERENCES "canales"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversaciones" ADD CONSTRAINT "conversaciones_etapa_id_fkey" FOREIGN KEY ("etapa_id") REFERENCES "pipeline_etapas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mensajes" ADD CONSTRAINT "mensajes_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "empresas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mensajes" ADD CONSTRAINT "mensajes_conversacion_id_fkey" FOREIGN KEY ("conversacion_id") REFERENCES "conversaciones"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alertas" ADD CONSTRAINT "alertas_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "empresas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alertas" ADD CONSTRAINT "alertas_conversacion_id_fkey" FOREIGN KEY ("conversacion_id") REFERENCES "conversaciones"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "etiquetas" ADD CONSTRAINT "etiquetas_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "empresas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversacion_etiquetas" ADD CONSTRAINT "conversacion_etiquetas_conversacion_id_fkey" FOREIGN KEY ("conversacion_id") REFERENCES "conversaciones"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversacion_etiquetas" ADD CONSTRAINT "conversacion_etiquetas_etiqueta_id_fkey" FOREIGN KEY ("etiqueta_id") REFERENCES "etiquetas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
