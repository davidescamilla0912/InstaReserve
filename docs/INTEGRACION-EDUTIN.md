# Integración de Edutin (primer cliente real)

Análisis del 2026-12-01. Es el punto de partida para conectar a Edutin a la plataforma.

## Situación actual (en producción)

| Pieza | Cómo funciona hoy |
|---|---|
| Empresa | **Edutin**: academia virtual (tipo Udemy) con cursos gratis y certificados internacionales. |
| Canales | Instagram y Facebook. La cuenta de **Meta for Developers** es de la empresa y ahí están configurados los webhooks. |
| Receptor de mensajes | **N8N alojado en un EC2 de la empresa** (público). Meta envía los webhooks directamente a N8N. |
| Lógica del bot | Varios flujos y **subworkflows** publicados y operando. Agentes con instrucciones: responden según el contexto, recomiendan cursos, consultan precios y **inscriben en cursos** mediante **AWS Lambda** contra la base de datos de la plataforma. |
| Pagos | El bot **no** envía links de pago: es un caso de **escalamiento** definido en sus instrucciones. |
| Estados y modos | Tablas **SQLite dentro de N8N** (estado o modo de cada cliente, escalamientos). |
| Datos de clientes y trabajo de las asesoras | **Google Sheet**: datos, estados e información de clientes. Las asesoras atienden ahí los escalamientos. |
| Historial y métricas | Historial completo de conversaciones y gráficas de métricas, hoy fuera de la plataforma. |

## Qué cambia con InstaReserve

| Hoy | Con la plataforma |
|---|---|
| Google Sheet para las asesoras | **Bandeja en tiempo real**: conversación completa, tomar control, devolver al bot. |
| Estados y modos en SQLite de N8N | **Estado de la conversación** (bot / humano / pendiente / cerrada) en PostgreSQL. N8N lo consulta. |
| Escalamientos en las instrucciones + Sheet | **Alertas** (`pago`, `reclamo`, `palabra_clave`…) + paso a **pendiente** con `pasarAHumano`. |
| Métricas en gráficas aparte | **Métricas** del panel: % resuelto por el bot, tiempos, conversión, consumo. |
| Datos personales en una hoja de cálculo | Base de datos con aislamiento, auditoría y herramientas de la **Ley 1581** (exportar y suprimir). |
| Lambdas de inscripción y precios | **No cambian**. N8N los sigue llamando y puede reportar la acción con `acciones` (queda auditada). |

## Restricción clave de Meta

Una App de Meta tiene **una sola URL de webhook por producto** (Page / Instagram). No pueden recibir a la vez N8N y el backend: uno de los dos recibe y, si hace falta, le reenvía al otro.

## Plan recomendado: migración por etapas, sin cortar la operación

### Etapa 1: espejo (riesgo cero)
Meta sigue enviando a N8N, que sigue respondiendo como hoy. N8N **copia** cada mensaje a InstaReserve:
- el mensaje entrante del cliente;
- la respuesta que el bot ya envió a Meta.

Las asesoras ven todo en la bandeja en tiempo real; el Sheet sigue en paralelo mientras se validan los datos.
**Falta construir:** endpoints de "registrar mensaje entrante sin despachar al bot" y "registrar respuesta ya enviada por N8N" (hoy el backend despacha y envía él mismo).

### Etapa 2: control humano desde el panel
1. Antes de responder, N8N consulta el estado de la conversación (`GET /api/v1/bot/eventos/{id}/contexto`). Si es `humano` o `pendiente`, no responde. Esto reemplaza los modos de la SQLite.
2. Los escalamientos actuales (pagos, etc.) llaman a `POST /api/v1/bot/conversaciones/{id}/alertas` con `pasarAHumano: true`.
3. Las asesoras responden desde la bandeja. El backend envía por Meta con el token de la página (canal real registrado).

### Etapa 3: el backend recibe los webhooks (arquitectura final)
1. La URL del webhook de la App de Meta pasa a apuntar al backend.
2. N8N cambia su disparador por el Webhook firmado y responde con Respond to Webhook ([N8N.md](N8N.md)).
3. Se retiran el Google Sheet y las tablas de estado de la SQLite.
4. Opcional: importar el historial del Sheet.

### Despliegue en AWS (requisito para las etapas 1 a 3)
- **API y pantallas:** en un EC2 (puede ser el de N8N, con Docker) o en ECS/App Runner, detrás de HTTPS.
- **Base de datos:** PostgreSQL en RDS o en Docker en el EC2. Hay que crear el rol `ir_app` sin `BYPASSRLS`.
- **Configuración:** `PUBLIC_API_URL`, `CORS_ORIGINS`, `ENCRYPTION_KEY` y `JWT_ACCESS_SECRET` en Secrets Manager.
- **Seed:** correrlo con `SEED_DEMO=false`.

## Pendiente de recibir de Edutin

1. **Flujos de N8N exportados** (`.json`): principal y subworkflows.
2. **Esquema de las tablas SQLite** de estados y modos, y sus valores posibles.
3. **Columnas del Google Sheet** de las asesoras, para mapearlas a contactos, etiquetas y pipeline.
4. **Criterios de escalamiento** actuales: qué casos pasan a una persona.
5. **Datos de Meta:** IDs de la página de Facebook y de la cuenta de Instagram. El token de página va directo al portal, nunca por chat.
6. **Asesoras:** nombres y correos para crear sus usuarios.
7. **Despliegue:** si la plataforma va en el mismo EC2 de N8N o en otro servicio.
