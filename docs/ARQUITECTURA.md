# InstaReserve → CRM omnicanal con bot supervisado

Propuesta de arquitectura v0.1 · 2026-11-30 · **pendiente de confirmación**

**Supuestos con los que se construyó la Fase 0** (cámbialos si no aplican):
- Opción A: el backend recibe el webhook de Meta.
- Cada canal pertenece a un evento por defecto.
- Hay límite por conversación y cuota mensual por evento; al alcanzarse, la conversación pasa a pendiente con una alerta.
- Ejemplos de academia y de venta de entradas.
- Backend en NestJS.


> **Estado actual:** las fases a–g están implementadas en `apps/api` y `apps/web`.
> El contrato vigente con N8N está en [N8N.md](N8N.md). Las rutas quedaron bajo `/api/v1/bot/…`, y la respuesta puede volver directamente en el webhook (Respond to Webhook) o, de forma asíncrona, por la API.
> El tiempo real usa Socket.IO, con una sala por evento.

---

## 1. Decisión central: quién recibe el webhook de Meta

| | **A. Backend como gateway (recomendado)** | B. N8N recibe el webhook (como hoy) |
|---|---|---|
| Flujo | Meta → Backend → (si estado = bot) → N8N → Backend → Meta | Meta → N8N → consulta Backend → responde a Meta → reporta a Backend |
| Mensajes con estado "humano" | Se guardan y se ven en vivo siempre | N8N debe guardarlos igual aunque no responda (fácil de olvidar) |
| Carrera "asesor toma control mientras el bot piensa" | El backend descarta la respuesta tardía del bot | El bot puede responder encima del asesor |
| Límite de mensajes | Se aplica en un solo lugar | Repartido entre N8N y el backend |
| Firma del webhook y tokens de página | Solo en el backend | Los tokens viven en N8N |
| Cambio en tu flujo | Cambias el nodo disparador (Meta → webhook del backend) y el nodo final (enviar a Meta → POST al backend). El resto queda igual. | Ninguno, pero agregas llamadas al backend |
| Sumar WhatsApp | Otro adaptador en el backend; el flujo de N8N no cambia | Otro disparador en N8N |

Con la opción A, N8N queda como el **cerebro** (clasificar, recomendar, ejecutar acciones como el Lambda de inscripción) y el backend como la **fuente de verdad** (mensajes, estados, límites, auditoría).

---

## 2. Arquitectura

```
                        ┌──────────────────────── AWS ────────────────────────────┐
 Instagram ─┐           │                                                          │
 Facebook  ─┼─webhook──►│  API (NestJS)                                            │
 (WhatsApp)─┘  firmado  │   ├─ /webhooks/meta    valida X-Hub-Signature-256        │
     ▲                  │   ├─ ChannelAdapter    ig | fb | (wa)  → mensaje normal  │
     │ Graph API        │   ├─ ConversationSvc   estado, límite, ventana de 24 h   │
     └──────────────────┤   ├─ /api/v1/*         panel y portal (JWT + roles)      │
                        │   ├─ /bot/v1/*         N8N (API key + HMAC)              │
                        │   └─ Realtime gateway  Socket.IO, una sala por evento   │
                        │        │        │                    ▲                   │
                        │   PostgreSQL   Redis ─ pub/sub, colas (BullMQ),         │
                        │   (RLS por      rate limit                               │
                        │    empresa)                                              │
                        └──────┬───────────────────────────────┬───────────────────┘
                               │ POST /webhook/bot             │ wss
                               ▼  (evento_id, conversación)    ▼
                        ┌─────────────┐  AWS Lambda       ┌──────────────────────┐
                        │ N8N (flujo  │──(inscripciones,  │ Next.js              │
                        │ único       │   cuentas)        │  /admin  superadmin  │
                        │ parametri-  │                   │  /app/[evento]       │
                        │ zado)       │                   │   admin y asesores   │
                        └─────────────┘                   └──────────────────────┘
```

**Stack recomendado**
- **Frontend:** Next.js (App Router), Tailwind y TanStack Query.
- **Backend:** NestJS, Prisma y PostgreSQL. Lo prefiero a ASP.NET porque comparte tipos con el front en un monorepo pnpm y es el ecosistema natural de N8N/JS.
- **Tiempo real:** Socket.IO con adaptador de Redis. Se necesita bidireccional (asesor escribiendo, presencia, "tomado por X"), así que SSE se queda corto. Supabase Realtime acopla demasiado la autenticación.
- **Aislamiento:** `empresa_id` en cada tabla, más un *guard* en NestJS, más **Row Level Security** en Postgres (`SET app.empresa_id` por petición) como segunda barrera.
- **Despliegue:** ECS Fargate o App Runner (API), RDS Postgres, ElastiCache Redis, Secrets Manager, CloudWatch. El front puede ir en Amplify o Vercel. N8N se queda donde está hoy.

---

## 3. Modelo de datos

Todas las tablas de negocio llevan `empresa_id` y `evento_id` (salvo las de nivel empresa), con `created_at`/`updated_at`. Claves UUID v7, que se ordenan por tiempo.

```
empresas ─1:N─ eventos ─1:N─ canales
    │              │
    │              ├─1:N─ kb_versiones        (base de conocimiento versionada)
    │              ├─1:N─ pipeline_etapas
    │              └─1:N─ conversaciones ─1:N─ mensajes
    │                          │  └─N:1─ contactos
    │                          ├─1:N─ alertas
    │                          └─N:M─ etiquetas
    ├─1:N─ membresias ─N:1─ usuarios ─N:M─ eventos (acceso del asesor)
    └─1:N─ auditoria
```

| Tabla | Campos clave |
|---|---|
| **empresas** | id, nombre, nit, estado (activa/suspendida), plan, contacto_legal |
| **eventos** | id, empresa_id, nombre, slug, tipo (academia/evento/otro), estado, `limite_msgs_conversacion`, `cuota_msgs_mes`, zona_horaria, `kb_version_activa_id` |
| **usuarios** | id, email (único), password_hash, nombre, `es_superadmin`, mfa_secret, ultimo_login |
| **membresias** | usuario_id, empresa_id, rol (`admin_empresa`, `asesor`) |
| **usuario_eventos** | usuario_id, evento_id (qué eventos ve cada asesor) |
| **canales** | id, empresa_id, evento_id, tipo (`instagram`/`facebook`/`whatsapp`), `external_id` (page_id o ig_id, único), token_cifrado (KMS), estado, `evento_por_defecto` |
| **kb_versiones** | id, evento_id, version, contenido JSONB (tono, horarios, políticas, faq[], productos[], precios, palabras_alerta[]), creado_por, publicada_at |
| **contactos** | id, empresa_id, evento_id, canal_id, `external_user_id` (PSID/IGSID), nombre, username, telefono, email, `consentimiento_at`, `suprimido_at` |
| **conversaciones** | id, empresa_id, evento_id, contacto_id, canal_id, **estado** (`bot`/`humano`/`pendiente`/`cerrada`), asignado_a, tomado_at, etapa_id, msgs_bot_count, ultimo_entrante_at (ventana de 24 h), ultimo_mensaje_at |
| **mensajes** | id, empresa_id, evento_id, conversacion_id, direccion (`in`/`out`), autor (`contacto`/`bot`/`asesor`/`sistema`), usuario_id, texto, adjuntos JSONB, `external_id` (único: idempotencia), meta JSONB (intención, confianza, productos, kb_version), estado_envio |
| **alertas** | id, empresa_id, evento_id, conversacion_id, mensaje_id, tipo (`reclamo`/`pago`/`baja_confianza`/`palabra_clave`/`limite`), detalle, estado (`abierta`/`atendida`), atendida_por |
| **etiquetas** y **conversacion_etiquetas** | id, empresa_id, nombre, color |
| **pipeline_etapas** | id, evento_id, nombre, orden, `es_conversion` |
| **auditoria** | id, empresa_id, evento_id, actor_tipo (`usuario`/`bot`/`sistema`), actor_id, accion (`tomar_control`, `devolver_bot`, `kb_publicar`…), entidad, entidad_id, antes y después (JSONB), ip, created_at. **Solo se agregan filas.** |
| **integraciones_api** | id, nombre, key_hash, scopes, ultimo_uso (credenciales de N8N) |

Las métricas salen de vistas materializadas (`metricas_diarias` por evento y día), refrescadas por un *job*.

---

## 4. Contrato N8N ↔ backend (opción A)

**Autenticación**
- Del backend a N8N: cabecera `X-IR-Signature: sha256=HMAC(secret, timestamp.body)` y `X-IR-Timestamp`.
- De N8N al backend: `Authorization: Bearer <api_key>` con alcance limitado a `/bot/v1/*`.

### 4.1 Backend → N8N · `POST {N8N}/webhook/instareserve-bot`
```json
{
  "evento_id": "…", "conversacion_id": "…", "canal": "instagram",
  "mensaje": { "id": "…", "texto": "Hola, ¿cuánto vale el curso?", "adjuntos": [] },
  "contacto": { "id": "…", "nombre": "Laura", "username": "laugomez" },
  "historial": [{ "autor": "contacto", "texto": "…", "at": "…" }],
  "msgs_restantes": 18,
  "kb_version": 7
}
```
N8N contesta `202` de inmediato y responde después con el endpoint 4.3, para no bloquear el webhook de Meta.

### 4.2 `GET /bot/v1/eventos/{evento_id}/contexto?conversacion_id=…`
Devuelve `{ kb: {…}, kb_version, conversacion: { estado, etapa, etiquetas, msgs_restantes } }`. Se puede cachear por `kb_version`.

### 4.3 `POST /bot/v1/conversaciones/{id}/respuestas`
```json
{ "en_respuesta_a": "<mensaje_id>", "texto": "…", "quick_replies": ["Ver precios"],
  "meta": { "intencion": "precio", "confianza": 0.82, "productos": ["curso-x"] },
  "idempotency_key": "…" }
```
→ `200 { "enviado": true, "mensaje_id": "…" }`, o
→ `409 { "enviado": false, "motivo": "estado_humano" | "limite_alcanzado" | "fuera_de_ventana" }`.

Antes de enviar a Meta, el backend vuelve a comprobar el estado y el límite. Así resuelve la carrera con el asesor.

### 4.4 `POST /bot/v1/conversaciones/{id}/alertas`
`{ "tipo": "pago", "detalle": "Dice que pagó y no recibió acceso", "confianza": 0.4, "pasar_a_humano": true }`

### 4.5 `POST /bot/v1/conversaciones/{id}/acciones`
`{ "tipo": "inscripcion", "resultado": "ok", "datos": { "curso": "…", "lambda_request_id": "…" }, "etapa": "pago" }`. Queda en la auditoría y puede mover la conversación en el pipeline.

**Reglas del backend**
- Idempotencia por `external_id` de Meta y por `idempotency_key`.
- Si N8N falla o tarda más de 30 s, se crea una alerta `bot_caido` y la conversación pasa a `pendiente`.

---

## 5. Seguridad y cumplimiento

- **Webhooks:** validar `X-Hub-Signature-256` sobre el body sin procesar, más `verify_token` en el GET de suscripción.
- **Rate limiting:** por IP en `/webhooks`, por API key en `/bot`, por usuario en `/api`. Se guarda en Redis.
- **Secretos:** tokens de página cifrados con KMS y nunca enviados al front; las variables viven en Secrets Manager.
- **Logs:** estructurados (pino) con `empresa_id` y `request_id`, y el texto de los mensajes **enmascarado** en los logs.
- **Ley 1581:**
  - La empresa cliente es la *Responsable* y tú eres el *Encargado*, así que hace falta un contrato de transmisión de datos.
  - El bot debe enviar un aviso de privacidad en el primer mensaje, con enlace a la política.
  - Hay que soportar consulta, rectificación y supresión (`contactos.suprimido_at` más anonimización de mensajes).
  - Se debe definir una retención configurable por evento.
- **Políticas de Meta:**
  - Ventana de 24 h para responder.
  - Para respuestas de un asesor fuera de esa ventana se usa la etiqueta `HUMAN_AGENT` (7 días).
  - El usuario siempre debe poder pedir un humano.

---

## 6. Fases

| Fase | Entregable | Cómo se prueba |
|---|---|---|
| **0. Demo evolucionada** (sobre el prototipo actual) | Portal con empresas → eventos y editor de base de conocimiento, panel del cliente con bandeja, estados, tomar control y devolver, alertas, pipeline, métricas y límite, cambio de rol simulado. `bot-engine.js` hace de "N8N simulado". | Abrir en el navegador y validar el flujo con un cliente real |
| a. BD, auth y roles | Monorepo, migraciones Prisma, RLS, login JWT con refresh, guards por rol, seed | Tests e2e de aislamiento: un usuario de la empresa A no ve nada de la B |
| b. Mensajes y conversaciones | API REST del panel, paginación por cursor | Postman/Insomnia + tests |
| c. Integración N8N | `/webhooks/meta`, adaptadores, `/bot/v1/*`, HMAC | Webhook de prueba de Meta + tu flujo apuntando a staging |
| d. Bandeja en tiempo real | Socket.IO, bandeja Next.js | Dos navegadores, un mensaje entra y aparece en menos de 1 s |
| e. Handoff y alertas | Tomar control, devolver, reglas de alerta, notificaciones | Probar la carrera bot/asesor y las palabras clave |
| f. Métricas | Vistas materializadas y dashboard | Comparar con un conteo manual de un día |
| g. Portal admin y base de conocimiento | CRUD, editor de KB versionado, canales (OAuth de Meta), consumo global | Crear empresa → evento → conectar página → hablar |
| h. Endurecimiento | Despliegue IaC, backups, alarmas, revisión de seguridad | Checklist y pentest básico |
