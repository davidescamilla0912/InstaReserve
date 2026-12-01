# Conectar tu flujo de N8N

Tu flujo actual (leer contexto → clasificar → recomendar → ejecutar acciones como el Lambda de inscripción) **se queda igual**. Solo cambias el primer nodo y el último. Un único flujo atiende a todos tus clientes: cada mensaje llega con su `evento_id` y la base de conocimiento de ese evento.

```
Cliente en Instagram/Facebook
        │
        ▼
   InstaReserve (backend) ── guarda el mensaje, revisa el estado y las reglas de la KB
        │  POST firmado (solo si la conversación está en estado "bot")
        ▼
   Tu flujo de N8N ── clasifica, recomienda, llama a tu Lambda…
        │  Respond to Webhook  { "texto": "…" }
        ▼
   InstaReserve ── vuelve a revisar el estado (¿un asesor tomó el chat?), el límite y la ventana de 24 h
        │
        ▼
   Cliente recibe la respuesta · la bandeja la muestra en tiempo real
```

## 1. Cambia el disparador por un nodo Webhook

1. Agrega un nodo **Webhook**:
   - **HTTP Method:** `POST`
   - **Path:** por ejemplo `instareserve`
   - **Respond:** `Using 'Respond to Webhook' Node`
2. Activa el flujo y copia la **Production URL**.
3. En InstaReserve, entra como super-admin a **Integración N8N y Meta**:
   1. Pega la URL y pulsa **Guardar**.
   2. Pulsa **Probar conexión**.
   3. Elige **Mi flujo de N8N** como el que responde.

### Lo que recibe tu flujo (`$json.body`)

```json
{
  "evento_id": "0ed5e3c0-…",
  "conversacion_id": "8a1f…",
  "canal": "instagram",
  "mensaje": { "id": "…", "texto": "Hola, ¿cuánto vale el diplomado?", "adjuntos": [] },
  "contacto": { "id": "…", "nombre": "Laura Gómez", "username": "lau.gomez" },
  "historial": [{ "autor": "contacto", "texto": "Hola", "at": "2026-12-01T15:02:11.000Z" }, { "autor": "bot", "texto": "¡Hola Laura! 👋", "at": "…" }],
  "memoria": { "productoInteres": "dip-mkt" },
  "msgs_restantes": 18,
  "evento": { "nombre": "Diplomado en Marketing Digital", "tipo": "academia" },
  "kb_version": 2,
  "kb": {
    "tono": "Cercano y profesional…",
    "horarios": "Clases martes y jueves…",
    "politicas": "Reembolso del 100 %…",
    "productos": [{ "id": "dip-mkt", "nombre": "Diplomado en Marketing Digital", "precio": 1290000, "descripcion": "…", "keywords": ["diplomado"] }],
    "faqs": [{ "pregunta": "¿Dan certificado?", "keywords": ["certificado"], "respuesta": "Sí 🎓…" }],
    "mensajes": { "saludo": "…", "noEntendi": "…" },
    "umbralConfianza": 0.5
  },
  "api_base": "https://tu-api.com/api/v1/bot"
}
```

- Usa `kb` como contexto de tu LLM: tono, productos, precios, políticas y preguntas frecuentes. Así **no necesitas consultar otra base**: cada cliente trae la suya.
- `historial` trae los últimos mensajes (cliente, bot y asesores).
- `memoria` es lo que tu flujo guardó en mensajes anteriores (ver abajo).

## 2. Responde con "Respond to Webhook"

Al final del flujo agrega **Respond to Webhook** con *Respond With: JSON*. Lo mínimo:

```json
{ "texto": "El diplomado cuesta $1.290.000 y puedes pagarlo en 3 cuotas 💳" }
```

Todo lo demás es opcional:

```json
{
  "respuestas": [
    { "texto": "El diplomado cuesta $1.290.000 💳", "quickReplies": ["Quiero inscribirme", "Ver otros cursos"] }
  ],
  "meta": { "intencion": "precio", "confianza": 0.91, "productos": ["dip-mkt"] },
  "alertas": [
    { "tipo": "pago", "detalle": "Dice que pagó y no le llega el acceso", "pasarAHumano": true }
  ],
  "acciones": [
    { "tipo": "mover_etapa", "etapa": "interesado" },
    { "tipo": "crear_cuenta_e_inscribir", "datos": { "email": "laura@gmail.com", "curso": "dip-mkt" }, "etapa": "link_pago" }
  ],
  "memoria": { "productoInteres": "dip-mkt", "esperando": "email" }
}
```

| Campo | Para qué sirve |
|---|---|
| `texto` / `respuestas` | Lo que recibe el cliente. Varias respuestas se envían en orden. `quickReplies`: hasta 13 botones. |
| `meta.confianza` | Entre 0 y 1. Si es menor que el umbral de la KB del evento, se crea una alerta de **baja confianza** para que una persona revise. |
| `meta.intencion` | Se muestra en la bandeja y en las métricas (precio, faq, compra…). |
| `alertas` | Tipos: `reclamo`, `pago`, `baja_confianza`, `palabra_clave`. Con `pasarAHumano: true` la conversación pasa a **pendiente** y el bot deja de responder. Un `reclamo` además mueve el lead a la etapa *Reclamo* y le pone la etiqueta. |
| `acciones` | `mover_etapa` con la clave de la etapa: `nuevo`, `interesado`, `link_pago`, `pago`, `reclamo`, `perdido`. Cualquier otro tipo (p. ej. `crear_cuenta_e_inscribir` después de llamar a tu Lambda) queda en la auditoría; si trae `datos.email`, se guarda en el contacto. |
| `memoria` | Se te devuelve en el siguiente mensaje de esa conversación. Útil para "estoy esperando el correo". |

**Reglas que aplica el backend, no tu flujo:**

- Si un asesor tomó el chat mientras tu flujo procesaba, la respuesta se **descarta** y queda registrada. En ese caso tampoco se ejecutan tus acciones ni se guarda la memoria. Las alertas sí se crean.
- Varias respuestas se envían al cliente **en orden**. Si una no llega a Meta, se reintenta automáticamente y, si falla, se avisa con una alerta.
- `meta` solo acepta `intencion`, `confianza` y `productos`. La etiqueta `HUMAN_AGENT` la pone el sistema, solo en mensajes de personas.
- Si la respuesta supera el largo del canal (1000 caracteres en Instagram, 2000 en Facebook), no se envía y la conversación pasa a una persona.
- Al llegar al límite de mensajes del evento, o a su cuota mensual, la conversación pasa a pendiente.
- Fuera de la ventana de 24 h de Meta, el bot no puede escribir.
- Antes de llamar a tu flujo, el backend ya aplicó las reglas de la KB:
  - "Hablar con un asesor", reclamos y pagos responden con el mensaje de la KB y pasan a una persona.
  - Por eso tu flujo **no recibe** esos mensajes.
- Si tu flujo falla, tarda más del tiempo máximo (60 s por defecto) o responde algo que no cumple el contrato (por ejemplo, el Webhook quedó en *Respond Immediately*), la conversación pasa a una persona con la alerta **"Bot caído"**.
- Las empresas suspendidas o en la papelera no reciben mensajes ni pueden responder por la API.

## 3. (Opcional) Verifica la firma

Cada envío lleva las cabeceras `x-ir-timestamp` y `x-ir-signature: sha256=<hex>`. La firma es `HMAC-SHA256(secreto, timestamp + "." + cuerpo)`, y el secreto está en **Integración → Secreto de firma**.

En un nodo **Code**, justo después del Webhook:

```js
const crypto = require('crypto');
const secreto = 'PEGA_AQUI_EL_SECRETO';           // mejor: una credencial o variable de entorno de N8N
const h = $input.first().json.headers;
const cuerpo = JSON.stringify($input.first().json.body);
const esperado = Buffer.from('sha256=' + crypto.createHmac('sha256', secreto).update(`${h['x-ir-timestamp']}.${cuerpo}`).digest('hex'));
const recibido = Buffer.from(String(h['x-ir-signature'] ?? ''));
// Comparación en tiempo constante
if (recibido.length !== esperado.length || !crypto.timingSafeEqual(recibido, esperado)) throw new Error('Firma inválida');
if (Math.abs(Date.now() / 1000 - Number(h['x-ir-timestamp'])) > 300) throw new Error('Mensaje vencido');
return $input.all();
```

> Si N8N reformatea el JSON, la firma no coincide. En ese caso activa en el nodo Webhook la opción **Raw Body** y calcula la firma sobre el texto original.

## 4. (Avanzado) Responder después, por la API

Si tu flujo tarda mucho o responde en varios pasos:

1. Termina el webhook respondiendo **vacío** (Respond to Webhook sin cuerpo).
2. Llama a la API cuando tengas la respuesta, con una API key creada en **Integración → API keys** (cabecera `Authorization: Bearer ir_live_…`).

| Método y ruta | Uso |
|---|---|
| `GET {api_base}/eventos/{evento_id}/contexto?conversacionId=…` | Base de conocimiento activa y estado de la conversación |
| `POST {api_base}/conversaciones/{conversacion_id}/respuestas` | `{ "texto": "…", "quickReplies": [], "meta": {}, "claveIdempotencia": "…", "memoria": {} }`. Responde 200 `{ enviado: true }` o 409 `{ enviado: false, motivo }`. Motivos: `estado_humano`, `estado_pendiente`, `estado_cerrada`, `limite_alcanzado`, `cuota_agotada`, `fuera_de_ventana`, `texto_muy_largo` |
| `POST {api_base}/conversaciones/{conversacion_id}/alertas` | `{ "tipo": "reclamo", "detalle": "…", "pasarAHumano": true }` |
| `POST {api_base}/conversaciones/{conversacion_id}/acciones` | `{ "tipo": "mover_etapa", "etapa": "pago" }`. Responde 409 si la conversación ya no es del bot |

Usa siempre una `claveIdempotencia` (por ejemplo, `{{mensaje.id}}-1`): si N8N reintenta, el cliente no recibe el mensaje dos veces.

## 5. Pruébalo sin Meta

En el panel de cualquier evento abre **Simulador de cliente** y escribe como si fueras un cliente. El mensaje sigue el mismo camino que uno real: llega a tu flujo y la respuesta aparece en la bandeja en tiempo real. Cuando todo funcione, conecta los canales reales ([META.md](META.md)).
