# Conectar Instagram y Facebook (Meta)

Esta parte se configura desde tu cuenta de Meta. Una sola **App de Meta** sirve para todos tus clientes: cada página o cuenta de Instagram se registra como un canal de un evento.

## Requisitos

- Una cuenta de **Meta for Developers** y una App de tipo **Business**.
- Las páginas de Facebook de tus clientes, y sus cuentas **profesionales** de Instagram vinculadas a esas páginas.
- La API publicada en una URL **HTTPS** pública. En tu computador puedes usar un túnel, por ejemplo `ngrok http 3000`, y poner esa URL en `PUBLIC_API_URL` del `apps/api/.env`.

## 1. Webhook de la App

1. En InstaReserve, entra como super-admin a **Integración N8N y Meta → Meta**:
   1. Pega el **App Secret**. Está en tu App, en Configuración → Básica.
   2. Guarda. Se genera un **Verify token**.
2. En developers.facebook.com, ve a tu App → **Webhooks**:
   1. Elige el objeto **Page** y luego **Instagram**.
   2. **Callback URL:** la que muestra InstaReserve (`https://…/api/v1/webhooks/meta`).
   3. **Verify token:** el que muestra InstaReserve.
   4. Suscribe los campos `messages` y `messaging_postbacks`.
3. Agrega los productos **Messenger** e **Instagram** a la App. En cada página, suscríbela a la App (*Add subscriptions*).

Cada mensaje que llega se valida con la firma `X-Hub-Signature-256`. Si no coincide, se descarta.

## 2. Registrar cada canal

Para cada página o cuenta de un cliente:

1. Genera un **token de acceso de página de larga duración**, con permisos `pages_messaging`, `instagram_basic` e `instagram_manage_messages`.
2. Busca el ID:
   - **Facebook:** el ID de la página.
   - **Instagram:** el ID de la cuenta profesional, que obtienes con `GET /{page-id}?fields=instagram_business_account`.
3. En InstaReserve ve a **Empresas → (empresa) → (evento) → Configurar → Canales → Conectar canal real**:
   1. Elige el tipo.
   2. Escribe un nombre, el ID y el token.
   3. El token se guarda cifrado y **nunca se vuelve a mostrar**.

Desde ahí, los mensajes de esa cuenta caen en la bandeja de ese evento, y las respuestas del bot y de los asesores salen por la misma cuenta.

## 3. Revisión de la App (para clientes reales)

Mientras la App está en **modo desarrollo**, solo funcionan las personas con un rol en ella (administradores y testers). Para atender clientes reales:

- Solicita en **App Review** los permisos `pages_messaging`, `instagram_manage_messages` y `human_agent`. Este último permite que un asesor responda hasta 7 días después del último mensaje.
- Completa la **Verificación del negocio** en Meta Business.
- Publica una **política de privacidad** que cumpla la Ley 1581 y enlázala en la App.

## Reglas de Meta que la plataforma ya respeta

| Regla | Cómo se aplica |
|---|---|
| Ventana de 24 h | El bot solo responde dentro de las 24 h siguientes al último mensaje del cliente. |
| Etiqueta `HUMAN_AGENT` | Entre 24 h y 7 días, solo una persona puede responder, y el mensaje sale con esa etiqueta. Después de 7 días no se puede escribir. |
| Mensajes duplicados | Meta a veces reenvía: cada mensaje se identifica por su `mid` y no se duplica. |
| Pedir hablar con una persona | Siempre posible: "asesor", "humano"… pasan la conversación a pendiente. |
