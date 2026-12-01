# InstaReserve

CRM omnicanal multi-empresa con un bot de IA supervisado por personas. Instagram y Facebook llegan a una sola bandeja en tiempo real. El bot (tu flujo de N8N) responde con la base de conocimiento de cada evento, y el equipo toma el control cuando hace falta.

- Arquitectura y modelo de datos: [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md)
- **Conectar tu N8N:** [docs/N8N.md](docs/N8N.md)
- **Conectar Instagram y Facebook:** [docs/META.md](docs/META.md)

## Puesta en marcha

Requisitos: Node 20+ y Docker Desktop.

```bash
npm install
docker compose up -d                          # PostgreSQL :5433 y Redis :6380
cp apps/api/.env.example apps/api/.env        # completa JWT_ACCESS_SECRET y ENCRYPTION_KEY (ver comentarios)
cp apps/web/.env.example apps/web/.env.local
npm run db:migrate                            # crea las tablas y la seguridad por empresa
npm run db:seed                               # super-admin + 2 empresas de ejemplo con conversaciones
```

Arranca cada parte en su propia terminal:

```bash
npm run dev:api        # backend   → http://localhost:3000
npm run dev:web        # pantallas → http://localhost:3001   ← abre esta
```

### Usuarios de ejemplo

| Usuario | Clave | Rol | Qué ve |
|---|---|---|---|
| `superadmin@instareserve.local` | la de `SEED_SUPERADMIN_PASSWORD` | Super-admin | Todo: empresas, consumo, integración, auditoría |
| mariana@academianova.test | demo-instareserve-2026 | Admin de empresa | Academia Nova (2 eventos), base de conocimiento, etiquetas |
| felipe@academianova.test | demo-instareserve-2026 | Asesor | Solo el Diplomado |
| paula@academianova.test | demo-instareserve-2026 | Asesor | Diplomado y Bootcamp |
| andres@pulsoeventos.test | demo-instareserve-2026 | Admin de empresa | Pulso Eventos |
| sara@pulsoeventos.test | demo-instareserve-2026 | Asesor | Festival Andino |

### Probar todo en 2 minutos

1. Entra como **mariana** y abre la **Bandeja**.
2. En otra pestaña abre **Simulador de cliente**:
   - Escribe *"¿Cuánto cuesta?"*, luego elige el diplomado, escribe *"Quiero inscribirme"* y da un correo.
   - El bot responde y el lead avanza solo a *Link de pago enviado*.
3. Escribe *"Quiero hablar con un asesor"*: la conversación pasa a **pendiente** con una alerta.
4. En la bandeja, **responde**: tomas el control automáticamente y el bot se calla. Luego usa **Devolver al bot**.
5. Revisa **Alertas**, **Pipeline** (arrastra tarjetas) y **Métricas**.
6. Como **super-admin**, entra a **Integración N8N y Meta** y cambia de *Bot de demostración* a *Mi flujo de N8N* cuando tu flujo esté listo ([docs/N8N.md](docs/N8N.md)).

## Qué incluye

**Portal super-admin**
- Empresas → eventos → usuarios, con roles.
- Canales reales (token cifrado) y simulados.
- Límite de mensajes por conversación y cuota mensual.
- Consumo global, papelera de 30 días y auditoría global.
- Integración con N8N y Meta, con prueba de conexión y API keys.

**Panel del cliente, por evento**
- **Bandeja en tiempo real** de Instagram y Facebook, con estados bot / humano / pendiente / cerrada.
- **Tomar control** (o simplemente escribir) y **Devolver al bot**.
- **Alertas:** reclamos, pagos, baja confianza, palabras clave, límite y bot caído.
- **Pipeline** con arrastrar y soltar, y **etiquetas** propias de la empresa.
- **Métricas:** mensajes, % resuelto por el bot vs. personas, tiempos de respuesta, conversión, consumo y equipo.
- **Base de conocimiento** versionada: el admin edita y el asesor solo lee.
- **Simulador de cliente** y **auditoría**.

**Integración**
- Webhook de Meta con firma verificada.
- Envío de respuestas con la ventana de 24 h y la etiqueta `HUMAN_AGENT`.
- Un único flujo de N8N parametrizado por `evento_id`, con firma HMAC, respuesta síncrona o API asíncrona.
- Bot de demostración incluido para probar sin N8N.

## Estructura

```
apps/api/              Backend: NestJS 11 + Prisma 6 + PostgreSQL 16 + Socket.IO
  prisma/              esquema, migraciones (incluida la Row Level Security) y seed
  src/auth             login, sesiones (cookie httpOnly + rotación), límite anti fuerza bruta
  src/acceso           quién ve qué (guards + RLS)
  src/conversaciones   bandeja, mensajes, control humano, alertas, reglas de Meta
  src/bot              despachador, bot demo, contrato y API para N8N
  src/meta             webhook y envío a Instagram/Messenger
  src/kb, metricas, etiquetas, contactos, admin, tiempo-real
  test/                115 pruebas (unitarias + e2e contra PostgreSQL real)
apps/web/              Pantallas: Next.js 15 + React 19 + Tailwind
docs/                  arquitectura, guía de N8N y guía de Meta
```

## Pruebas

```bash
npm test               # unitarias
npm run test:e2e       # e2e contra la base instareserve_test (docker compose la crea)
npm run lint:types     # tipos de backend y frontend
npm run build          # compila ambos
```

## Seguridad y cumplimiento

- **Aislamiento entre empresas en dos capas:**
  1. Los permisos de la API. Pedir un evento ajeno responde 404, sin revelar que existe.
  2. La **Row Level Security** de PostgreSQL. La API usa un rol sin privilegios especiales; una consulta sin contexto de empresa devuelve 0 filas.
- **Sesiones:** access token de 15 min solo en memoria. El refresh token va en una cookie httpOnly y rota en cada uso; si se reutiliza uno viejo, se cierra toda la sesión.
- **Fuerza bruta:** 5 intentos/min por cuenta y 30/min por IP.
- **Secretos cifrados (AES-256-GCM):** tokens de Meta, App Secret y secreto de N8N. Las API keys se guardan solo como hash.
- **Auditoría** de solo inserción: quién tomó el control, publicaciones de la KB, respuestas del bot (sin el texto), acciones y configuración.
- **Ley 1581:** aviso de privacidad en la KB; exportar y suprimir datos de un contacto (solo el admin de empresa); papelera de 30 días antes del borrado definitivo.
- **Meta:** firma `X-Hub-Signature-256`, ventana de 24 h, `HUMAN_AGENT` hasta 7 días y mensajes sin duplicar.

### Al crear tablas nuevas con datos de una empresa

Agrega `empresa_id` y su política en la migración:

```sql
ALTER TABLE "nueva" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "nueva" FORCE ROW LEVEL SECURITY;
CREATE POLICY aislamiento_empresa ON "nueva"
  USING (app_bypass_rls() OR empresa_id = app_empresa_id())
  WITH CHECK (app_bypass_rls() OR empresa_id = app_empresa_id());
```

## Producción (AWS)

| Pieza | Servicio |
|---|---|
| Base de datos | RDS PostgreSQL. Crea el rol `ir_app` sin `BYPASSRLS`; las migraciones corren con el rol dueño. |
| API | ECS Fargate o App Runner (`npm run build && npm run start:api`) |
| Pantallas | Amplify, Vercel o el mismo contenedor (`npm run start:web`), con `/api/*` enrutado a la API desde el balanceador. El tiempo real se conecta a `NEXT_PUBLIC_API_URL`. |
| Secretos | Secrets Manager: `JWT_ACCESS_SECRET`, `ENCRYPTION_KEY`, `DATABASE_URL` |
| Varias instancias de la API | Agrega el adaptador de Redis de Socket.IO (ElastiCache) |

## Pendientes conocidos

- `npm audit` marca dependencias internas de la CLI de Prisma (solo la herramienta de migraciones). Se resuelve al migrar a Prisma 7.
- El botón "Conectar con Facebook" (OAuth) aún no está: los canales reales se registran con su ID y token (ver [docs/META.md](docs/META.md)).
- Logs estructurados con pino y adjuntos multimedia en la bandeja: próximas mejoras.
- WhatsApp: el modelo ya lo contempla como canal; falta su adaptador.
