-- =====================================================================
-- Aislamiento entre empresas con Row Level Security (segunda barrera).
--
-- La primera barrera son los guards de NestJS. Esta capa garantiza que,
-- aunque una consulta olvide filtrar por empresa_id, PostgreSQL no
-- devuelva ni modifique filas de otra empresa.
--
-- Cada transacción de la API fija (con SET LOCAL vía set_config):
--   app.empresa_id = '<uuid>'  → solo ve esa empresa
--   app.bypass_rls = 'on'      → operaciones de sistema/super-admin, explícitas en el código
-- Sin ninguna de las dos, las tablas por empresa devuelven 0 filas.
--
-- La API se conecta como ir_app (sin BYPASSRLS). FORCE aplica RLS
-- también al dueño de las tablas si no es superusuario.
-- =====================================================================

CREATE OR REPLACE FUNCTION app_bypass_rls() RETURNS boolean
  LANGUAGE sql STABLE AS
$$ SELECT coalesce(current_setting('app.bypass_rls', true), '') = 'on' $$;

CREATE OR REPLACE FUNCTION app_empresa_id() RETURNS uuid
  LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.empresa_id', true), '')::uuid $$;

-- empresas: la clave de aislamiento es su propio id
ALTER TABLE "empresas" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "empresas" FORCE ROW LEVEL SECURITY;
CREATE POLICY aislamiento_empresa ON "empresas"
  USING (app_bypass_rls() OR id = app_empresa_id())
  WITH CHECK (app_bypass_rls() OR id = app_empresa_id());

-- Tablas con empresa_id obligatorio
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'eventos', 'membresias', 'usuario_eventos', 'canales', 'kb_versiones', 'pipeline_etapas',
    'contactos', 'conversaciones', 'mensajes', 'alertas', 'etiquetas', 'conversacion_etiquetas'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY aislamiento_empresa ON %I
         USING (app_bypass_rls() OR empresa_id = app_empresa_id())
         WITH CHECK (app_bypass_rls() OR empresa_id = app_empresa_id())', t);
  END LOOP;
END $$;

-- auditoria: empresa_id puede ser NULL (acciones globales del super-admin)
ALTER TABLE "auditoria" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "auditoria" FORCE ROW LEVEL SECURITY;
CREATE POLICY aislamiento_empresa ON "auditoria"
  USING (app_bypass_rls() OR empresa_id = app_empresa_id())
  WITH CHECK (app_bypass_rls() OR empresa_id = app_empresa_id());

-- ---------------------------------------------------------------------
-- Permisos del rol de la API (creado en docker/postgres/init.sql o por
-- infraestructura en producción). Van aquí para sobrevivir a migrate reset.
-- ---------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ir_app') THEN
    RAISE NOTICE 'El rol ir_app no existe: créalo antes de levantar la API';
    RETURN;
  END IF;
  GRANT USAGE ON SCHEMA public TO ir_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ir_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ir_app;
  GRANT EXECUTE ON FUNCTION app_bypass_rls(), app_empresa_id() TO ir_app;
  -- Tablas que creen migraciones futuras (las crea este mismo rol dueño)
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ir_app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ir_app;
  -- Auditoría de solo inserción
  REVOKE UPDATE, DELETE, TRUNCATE ON "auditoria" FROM ir_app;
  -- La tabla de control de migraciones no le incumbe a la API
  REVOKE ALL ON "_prisma_migrations" FROM ir_app;
END $$;
