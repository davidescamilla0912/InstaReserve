-- Se ejecuta una sola vez, al crear el volumen de datos.
-- ir_app: rol de la API. NO es superusuario ni tiene BYPASSRLS, así que
-- la Row Level Security aplica siempre (segunda barrera de aislamiento).
CREATE ROLE ir_app LOGIN PASSWORD 'ir_app_dev' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;

CREATE DATABASE instareserve_test OWNER ir_owner;

GRANT CONNECT ON DATABASE instareserve TO ir_app;
GRANT CONNECT ON DATABASE instareserve_test TO ir_app;
-- Los permisos sobre tablas se otorgan en la migración "rls" (sobreviven a prisma migrate reset).
