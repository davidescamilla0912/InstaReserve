/**
 * Seed idempotente (se puede correr varias veces).
 *  - Siempre: el super-admin (SEED_SUPERADMIN_EMAIL / SEED_SUPERADMIN_PASSWORD).
 *  - Si SEED_DEMO !== 'false': dos empresas de ejemplo con eventos y usuarios.
 *    En producción usa SEED_DEMO=false.
 */
import { Prisma, PrismaClient, RolEmpresa, TipoEvento } from '@prisma/client';
import { hashPassword } from '../src/auth/password';
import { slugify } from '../src/common/slug';
import { ETIQUETAS_BASE, etapasPlantilla, kbPlantilla } from '../src/eventos/plantillas';

try {
  process.loadEnvFile('.env');
} catch {
  /* variables ya presentes en el entorno */
}

const prisma = new PrismaClient();
type Tx = Prisma.TransactionClient;

function requerida(k: string): string {
  const v = process.env[k];
  if (!v) throw new Error(`Falta ${k}`);
  return v;
}

async function usuario(tx: Tx, email: string, nombre: string, password: string, esSuperadmin = false) {
  const existente = await tx.usuario.findUnique({ where: { email } });
  if (existente) return existente;
  return tx.usuario.create({ data: { email, nombre, esSuperadmin, passwordHash: await hashPassword(password) } });
}

async function empresa(tx: Tx, nombre: string, nit: string, color: string) {
  const existente = await tx.empresa.findFirst({ where: { nombre } });
  if (existente) return existente;
  const e = await tx.empresa.create({ data: { nombre, nit, color, plan: 'pro' } });
  await tx.etiqueta.createMany({ data: ETIQUETAS_BASE.map((x) => ({ ...x, empresaId: e.id })) });
  return e;
}

async function evento(tx: Tx, empresaId: string, nombre: string, tipo: TipoEvento, limite: number, creadoPorId: string) {
  const slug = slugify(nombre);
  const existente = await tx.evento.findUnique({ where: { empresaId_slug: { empresaId, slug } } });
  if (existente) return existente;
  return tx.evento.create({
    data: {
      empresaId, nombre, slug, tipo, estado: 'activo', limiteMsgsConversacion: limite, kbVersionActiva: 1,
      etapas: { create: etapasPlantilla(tipo).map((e) => ({ ...e, empresaId })) },
      kbVersiones: { create: { empresaId, version: 1, contenido: kbPlantilla(nombre, tipo) as Prisma.InputJsonValue, creadoPorId, publicadaAt: new Date() } },
    },
  });
}

async function membresia(tx: Tx, usuarioId: string, empresaId: string, rol: RolEmpresa, eventos: string[] = []) {
  await tx.membresia.upsert({
    where: { usuarioId_empresaId: { usuarioId, empresaId } },
    create: { usuarioId, empresaId, rol },
    update: {},
  });
  if (eventos.length) {
    await tx.usuarioEvento.createMany({ data: eventos.map((eventoId) => ({ usuarioId, eventoId, empresaId })), skipDuplicates: true });
  }
}

async function canal(tx: Tx, ev: { id: string; empresaId: string }, tipo: 'instagram' | 'facebook', nombre: string, externalId: string) {
  return tx.canal.upsert({
    where: { tipo_externalId: { tipo, externalId } },
    create: { empresaId: ev.empresaId, eventoId: ev.id, tipo, nombre, externalId, simulado: true },
    update: { simulado: true },
  });
}

type MsgDemo = [autor: 'contacto' | 'bot' | 'asesor' | 'sistema', texto: string, extra1?: string | number, extra2?: number];

interface ConvDemo {
  canal: { id: string };
  nombre: string;
  username?: string;
  estado: 'bot' | 'humano' | 'pendiente' | 'cerrada';
  etapa: string;
  /** minutos desde el último mensaje */
  hace: number;
  asignado?: string;
  noLeidos?: number;
  etiquetas?: string[];
  alerta?: [tipo: 'pago' | 'reclamo' | 'baja_confianza' | 'palabra_clave' | 'limite', detalle: string];
  mensajes: MsgDemo[];
}

/** Conversaciones de ejemplo (solo si el evento aún no tiene ninguna). */
async function conversaciones(tx: Tx, ev: { id: string; empresaId: string }, lista: ConvDemo[]) {
  if (await tx.conversacion.count({ where: { eventoId: ev.id } })) return;
  const etapas = await tx.pipelineEtapa.findMany({ where: { eventoId: ev.id } });
  const etiquetas = await tx.etiqueta.findMany({ where: { empresaId: ev.empresaId } });
  const base = { empresaId: ev.empresaId, eventoId: ev.id };

  for (const [i, c] of lista.entries()) {
    const fin = Date.now() - c.hace * 60_000;
    const paso = 90_000; // 1,5 min entre mensajes
    const t0 = fin - (c.mensajes.length - 1) * paso;
    const contacto = await tx.contacto.create({
      data: { ...base, canalId: c.canal.id, externalUserId: `demo-${ev.id.slice(0, 8)}-${i}`, nombre: c.nombre, username: c.username ?? null },
    });
    const entrantes = c.mensajes.map((m, j) => (m[0] === 'contacto' ? t0 + j * paso : 0)).filter(Boolean);
    const conv = await tx.conversacion.create({
      data: {
        ...base,
        contactoId: contacto.id,
        canalId: c.canal.id,
        estado: c.estado,
        etapaId: etapas.find((e) => e.clave === c.etapa)?.id,
        asignadoAId: c.asignado ?? null,
        tomadoAt: c.asignado ? new Date(fin) : null,
        huboHumano: c.estado !== 'bot' || !!c.asignado,
        msgsBotCount: c.mensajes.filter((m) => m[0] === 'bot').length,
        noLeidos: c.noLeidos ?? 0,
        pendienteDesde: c.estado === 'pendiente' ? new Date(fin) : null,
        ultimoEntranteAt: entrantes.length ? new Date(Math.max(...entrantes)) : null,
        ultimoMensajeAt: new Date(fin),
        createdAt: new Date(t0),
      },
    });
    for (const [j, m] of c.mensajes.entries()) {
      const [autor, texto, extra1, extra2] = m;
      await tx.mensaje.create({
        data: {
          ...base,
          conversacionId: conv.id,
          direccion: autor === 'contacto' ? 'entrante' : 'saliente',
          autor,
          texto,
          usuarioId: autor === 'asesor' ? (extra1 as string) : null,
          meta: autor === 'bot' ? { intencion: extra1, confianza: extra2, kbVersion: 1 } : undefined,
          estadoEnvio: autor === 'bot' || autor === 'asesor' ? 'enviado' : null,
          createdAt: new Date(t0 + j * paso),
        },
      });
    }
    for (const clave of c.etiquetas ?? []) {
      const e = etiquetas.find((x) => x.clave === clave);
      if (e) await tx.conversacionEtiqueta.create({ data: { conversacionId: conv.id, etiquetaId: e.id, empresaId: ev.empresaId } });
    }
    if (c.alerta) {
      await tx.alerta.create({
        data: { ...base, conversacionId: conv.id, tipo: c.alerta[0], detalle: c.alerta[1], estado: c.estado === 'humano' ? 'atendida' : 'abierta', createdAt: new Date(fin) },
      });
    }
  }
}

/** Publica una versión de la KB con contenido de ejemplo si la activa no tiene productos (idempotente). */
async function kbDemo(
  tx: Tx,
  ev: { id: string; empresaId: string; nombre: string; tipo: TipoEvento },
  autorId: string,
  extra: { horarios?: string; politicas?: string; productos: unknown[]; faqs: unknown[]; alertas?: { personalizadas?: string[] }; mensajes?: Record<string, string> },
) {
  const ultima = await tx.kbVersion.findFirst({ where: { eventoId: ev.id }, orderBy: { version: 'desc' } });
  const actual = (ultima?.contenido ?? {}) as { productos?: unknown[] };
  if (actual.productos?.length) return;
  const base = kbPlantilla(ev.nombre, ev.tipo);
  const contenido = {
    ...base,
    horarios: extra.horarios ?? base.horarios,
    politicas: extra.politicas ?? base.politicas,
    productos: extra.productos,
    faqs: extra.faqs,
    alertas: { ...base.alertas, ...(extra.alertas ?? {}) },
    mensajes: { ...base.mensajes, ...(extra.mensajes ?? {}) },
  };
  const version = (ultima?.version ?? 0) + 1;
  await tx.kbVersion.create({ data: { empresaId: ev.empresaId, eventoId: ev.id, version, contenido: contenido as Prisma.InputJsonValue, creadoPorId: autorId, publicadaAt: new Date() } });
  await tx.evento.update({ where: { id: ev.id }, data: { kbVersionActiva: version } });
}

async function main(): Promise<void> {
  const email = requerida('SEED_SUPERADMIN_EMAIL').toLowerCase();
  const password = requerida('SEED_SUPERADMIN_PASSWORD');
  if (password.length < 12) throw new Error('SEED_SUPERADMIN_PASSWORD debe tener al menos 12 caracteres');
  const demo = process.env.SEED_DEMO !== 'false';
  if (process.env.NODE_ENV === 'production' && demo) {
    throw new Error('En producción ejecuta el seed con SEED_DEMO=false (los usuarios demo tienen una clave conocida)');
  }
  const demoPass = process.env.SEED_DEMO_PASSWORD ?? 'demo-instareserve-2026';

  await prisma.$transaction(
    async (tx) => {
      // El seed opera sobre todas las empresas: RLS en modo sistema
      await tx.$executeRaw`SELECT set_config('app.bypass_rls', 'on', true)`;
      const sa = await usuario(tx, email, 'Super-admin', password, true);
      if (!demo) return;

      const nova = await empresa(tx, 'Academia Nova', '901.234.567-8', '#6d3cf5');
      const diplomado = await evento(tx, nova.id, 'Diplomado en Marketing Digital', 'academia', 20, sa.id);
      const bootcamp = await evento(tx, nova.id, 'Bootcamp Desarrollo Web', 'academia', 25, sa.id);
      const pulso = await empresa(tx, 'Pulso Eventos', '900.765.432-1', '#ff4d2e');
      const festival = await evento(tx, pulso.id, 'Festival Andino 2027', 'evento', 10, sa.id);

      const mariana = await usuario(tx, 'mariana@academianova.test', 'Mariana López', demoPass);
      const felipe = await usuario(tx, 'felipe@academianova.test', 'Felipe Ortiz', demoPass);
      const paula = await usuario(tx, 'paula@academianova.test', 'Paula Rincón', demoPass);
      const andres = await usuario(tx, 'andres@pulsoeventos.test', 'Andrés Cárdenas', demoPass);
      const sara = await usuario(tx, 'sara@pulsoeventos.test', 'Sara Gómez', demoPass);

      await membresia(tx, mariana.id, nova.id, 'admin_empresa');
      await membresia(tx, felipe.id, nova.id, 'asesor', [diplomado.id]);
      await membresia(tx, paula.id, nova.id, 'asesor', [diplomado.id, bootcamp.id]);
      await membresia(tx, andres.id, pulso.id, 'admin_empresa');
      await membresia(tx, sara.id, pulso.id, 'asesor', [festival.id]);

      // Canales y conversaciones de ejemplo
      const igNova = await canal(tx, diplomado, 'instagram', '@academianova', 'demo-ig-academianova');
      const fbNova = await canal(tx, diplomado, 'facebook', 'Academia Nova', 'demo-fb-academianova');
      const igBoot = await canal(tx, bootcamp, 'instagram', '@novabootcamp', 'demo-ig-novabootcamp');
      const igFest = await canal(tx, festival, 'instagram', '@festivalandino', 'demo-ig-festivalandino');

      // Bases de conocimiento con contenido real (el bot demo responde precios, preguntas y productos)
      const faqsAcademia = [
        { pregunta: '¿Es virtual?', keywords: ['virtual', 'presencial', 'online', 'en linea', 'grabadas', 'grabado'], respuesta: 'Es 100 % virtual 💻 Las clases son en vivo y quedan grabadas para que las veas cuando quieras.' },
        { pregunta: '¿Dan certificado?', keywords: ['certificado', 'certificacion', 'diploma', 'titulo'], respuesta: 'Sí 🎓 Recibes un certificado digital al completar el 80 % de las actividades.' },
        { pregunta: '¿Formas de pago?', keywords: ['cuotas', 'financiacion', 'a plazos', 'medios de pago', 'formas de pago', 'pse', 'nequi', 'tarjeta'], respuesta: 'Puedes pagar con tarjeta, PSE o Nequi, y diferirlo hasta en 3 cuotas sin interés 💳' },
        { pregunta: '¿Hay reembolso?', keywords: ['reembolso', 'devolucion', 'retracto'], respuesta: 'Te devolvemos el 100 % si cancelas hasta 8 días antes del inicio.' },
        { pregunta: '¿Requisitos?', keywords: ['requisitos', 'experiencia previa', 'conocimientos'], respuesta: 'No necesitas experiencia previa, solo un computador con internet 🙌' },
      ];
      await kbDemo(tx, diplomado, sa.id, {
        horarios: 'Clases en vivo martes y jueves de 7:00 a 9:00 p. m. (hora Colombia), quedan grabadas. Inicio: 19 de enero de 2027.',
        politicas: 'Reembolso del 100 % hasta 8 días antes del inicio. Certificado digital al completar el 80 % de las actividades. Pago en hasta 3 cuotas sin interés.',
        productos: [
          { id: 'dip-mkt', nombre: 'Diplomado en Marketing Digital', precio: 1290000, descripcion: '120 horas 100 % virtuales con clases en vivo, certificado y hasta 3 cuotas sin interés.', keywords: ['diplomado', 'marketing', 'mercadeo'] },
          { id: 'curso-ads', nombre: 'Curso de Meta Ads', precio: 390000, descripcion: '4 semanas para crear y optimizar campañas en Facebook e Instagram.', keywords: ['ads', 'pauta', 'publicidad', 'anuncios'] },
          { id: 'taller-ia', nombre: 'Taller de IA para marketing', precio: 250000, descripcion: '2 sábados prácticos: asistentes de IA y automatizaciones para tu negocio.', keywords: ['ia', 'inteligencia artificial', 'automatizacion'] },
        ],
        faqs: faqsAcademia,
        alertas: { personalizadas: ['factura', 'convenio'] },
        mensajes: { linkPago: 'Listo ✅ Registré {email} en {producto}. Te enviamos el link de pago por {precio} (vence en 48 h).' },
      });
      await kbDemo(tx, bootcamp, sa.id, {
        horarios: 'Lunes a viernes de 6:30 a 9:30 p. m. durante 16 semanas. Inicio: 2 de febrero de 2027.',
        productos: [
          { id: 'boot-fs', nombre: 'Bootcamp Full Stack', precio: 3900000, descripcion: '16 semanas: JavaScript, React, Node y bases de datos, con proyecto final y bolsa de empleo.', keywords: ['bootcamp', 'full stack', 'programacion', 'desarrollo web'] },
          { id: 'curso-js', nombre: 'Curso de JavaScript desde cero', precio: 450000, descripcion: '6 semanas para dominar los fundamentos de JavaScript.', keywords: ['javascript', 'js'] },
        ],
        faqs: [...faqsAcademia, { pregunta: '¿Bolsa de empleo?', keywords: ['bolsa de empleo', 'empleo', 'trabajo'], respuesta: 'Sí: al terminar el bootcamp entras a nuestra bolsa de empleo con más de 40 empresas aliadas 💼' }],
      });
      await kbDemo(tx, festival, sa.id, {
        horarios: 'El festival es el 13 y 14 de marzo de 2027 en el Parque Simón Bolívar (Bogotá). Puertas: 1:00 p. m. · Primer show: 2:30 p. m.',
        politicas: 'No hay reembolsos salvo cancelación del evento. Las boletas se transfieren una vez desde la app. Mayores de 14 años; menores de 18 con acudiente.',
        productos: [
          { id: 'fa-gen', nombre: 'Entrada General', precio: 180000, descripcion: 'Acceso a las dos tarimas los dos días.', keywords: ['general', 'entrada general'] },
          { id: 'fa-vip', nombre: 'Entrada VIP', precio: 420000, descripcion: 'Zona preferencial frente a tarima, baños exclusivos y barra VIP.', keywords: ['vip'] },
          { id: 'fa-palco', nombre: 'Palco x 6', precio: 2400000, descripcion: 'Palco elevado para 6 personas con mesero y botella de bienvenida.', keywords: ['palco', 'palcos'] },
        ],
        faqs: [
          { pregunta: '¿Pueden entrar menores?', keywords: ['menores', 'edad', 'ninos', 'hijo', 'hija'], respuesta: 'Pueden entrar mayores de 14 años; menores de 18 con un acudiente 👨‍👧' },
          { pregunta: '¿Hay parqueadero?', keywords: ['parqueadero', 'parquear', 'carro', 'moto'], respuesta: 'Hay parqueadero aliado a 2 cuadras ($25.000 el día) 🚗' },
          { pregunta: '¿Dónde es?', keywords: ['donde', 'ubicacion', 'lugar', 'direccion'], respuesta: 'En el Parque Simón Bolívar, Bogotá 📍 Entrada por la calle 63.' },
          { pregunta: '¿Quiénes tocan?', keywords: ['artistas', 'cartel', 'line up', 'lineup', 'bandas'], respuesta: 'El cartel completo está en nuestro perfil 🎶 Son 18 artistas en 2 tarimas.' },
          { pregunta: '¿Reembolsos?', keywords: ['reembolso', 'devolucion', 'devolver'], respuesta: 'No hay reembolsos salvo cancelación del evento, pero puedes transferir tu boleta una vez desde la app 🔁' },
        ],
        alertas: { personalizadas: ['reventa', 'falsa', 'discapacidad'] },
        mensajes: { pedirCorreo: '¡De una! 🎟️ Para separar tus entradas {producto} compárteme tu correo 📧', linkPago: 'Listo ✅ Separé {producto} a nombre de {email}. Paga {precio} por entrada (la reserva dura 30 min).' },
      });

      await conversaciones(tx, diplomado, [
        { canal: igNova, nombre: 'Laura Gómez', username: 'lau.gomez', estado: 'bot', etapa: 'link_pago', hace: 300, mensajes: [
          ['contacto', 'Hola! Cuánto vale el diplomado?'], ['bot', 'El Diplomado en Marketing Digital cuesta $1.290.000 y puedes pagarlo en 3 cuotas sin interés 💳', 'precio', 0.91],
          ['contacto', 'Quiero inscribirme'], ['bot', '¡Genial! Para inscribirte compárteme tu correo 📧', 'compra', 0.88],
          ['contacto', 'laura.gomez@gmail.com'], ['bot', 'Listo ✅ Creé tu cuenta y te envié el link de pago (vence en 48 h).', 'dar_correo', 0.93]] },
        { canal: igNova, nombre: 'Camila Torres', username: 'camitorres', estado: 'pendiente', etapa: 'interesado', hace: 150, alerta: ['pago', 'Dice que pagó por transferencia y no le llega el acceso'], mensajes: [
          ['contacto', 'Hola, pagué por transferencia ayer y no me llega el acceso 😟'], ['bot', 'Gracias por avisar. Una persona del equipo verifica tu pago y te escribe por aquí.', 'pago', 0.88],
          ['sistema', 'El bot pasó la conversación a pendiente · pago']] },
        { canal: igNova, nombre: 'Esteban Rojas', username: 'esteban.rj', estado: 'pendiente', etapa: 'reclamo', hace: 70, etiquetas: ['reclamo'], alerta: ['reclamo', 'Posible reclamo: "estafa"'], mensajes: [
          ['contacto', 'Esto es una estafa, nadie me responde el correo hace 3 días'], ['bot', 'Lamento mucho lo que pasó, Esteban. Ya le pasé tu caso a una persona del equipo 🙏', 'reclamo', 0.9],
          ['sistema', 'El bot pasó la conversación a pendiente · reclamo']] },
        { canal: fbNova, nombre: 'Valeria Méndez', estado: 'humano', etapa: 'interesado', asignado: paula.id, hace: 40, etiquetas: ['grupo'], mensajes: [
          ['contacto', 'Hola, tienen planes para equipos de empresa?'], ['bot', 'No estoy seguro de haberte entendido 🤔 ¿Quieres ver opciones o hablar con un asesor?', 'desconocida', 0.32],
          ['contacto', 'Quiero hablar con un asesor'], ['sistema', 'Paula Rincón tomó el control al responder · el bot queda en silencio'],
          ['asesor', 'Hola Valeria 👋 Sí, manejamos planes corporativos desde 5 personas con 15 % de descuento. ¿Cuántas personas serían?', paula.id],
          ['contacto', 'Somos 8 del área de mercadeo']] },
        { canal: igNova, nombre: 'Mateo Castro', username: 'mateo_castro', estado: 'bot', etapa: 'interesado', hace: 8, noLeidos: 2, mensajes: [
          ['contacto', 'Holaa'], ['bot', '¡Hola Mateo! 👋 Soy el asistente de Academia Nova. ¿En qué te ayudo?', 'saludo', 0.92],
          ['contacto', 'Qué cursos tienen?'], ['bot', 'Tenemos el Diplomado en Marketing Digital ($1.290.000), el Curso de Meta Ads ($390.000) y el Taller de IA ($250.000). ¿Cuál te interesa?', 'precio', 0.84]] },
        { canal: fbNova, nombre: 'Jorge Ramírez', estado: 'cerrada', etapa: 'pago', hace: 2000, mensajes: [
          ['contacto', 'Ya quedé inscrito, gracias!'], ['bot', '¡Con gusto, Jorge! Te esperamos el 19 de enero 🎓', 'cierre', 0.85]] },
      ]);
      await conversaciones(tx, bootcamp, [
        { canal: igBoot, nombre: 'Simón Cifuentes', username: 'simon.cf', estado: 'bot', etapa: 'nuevo', hace: 25, noLeidos: 1, mensajes: [
          ['contacto', 'El bootcamp tiene bolsa de empleo?']] },
      ]);
      await conversaciones(tx, festival, [
        { canal: igFest, nombre: 'Isabella Vargas', username: 'isa.vargas', estado: 'bot', etapa: 'pago', hace: 600, etiquetas: ['vip'], mensajes: [
          ['contacto', 'Cuánto vale la VIP?'], ['bot', 'La entrada VIP cuesta $420.000: zona preferencial, baños exclusivos y barra VIP 🎶', 'producto', 0.9],
          ['contacto', 'Quiero comprar 2'], ['bot', '¡De una! 🎟️ Compárteme tu correo para separarlas', 'compra', 0.87]] },
        { canal: igFest, nombre: 'Natalia Moreno', username: 'nati.moreno', estado: 'humano', etapa: 'nuevo', asignado: sara.id, hace: 90, alerta: ['pago', 'Le cobraron dos veces la boleta'], mensajes: [
          ['contacto', 'Me cobraron dos veces la boleta 😡'], ['bot', 'Gracias por avisar. Una persona del equipo revisa tu pago y te escribe por aquí 🙏', 'pago', 0.88],
          ['sistema', 'Sara Gómez tomó el control al responder · el bot queda en silencio'],
          ['asesor', 'Hola Natalia, lo siento mucho. Ya revisé y sí hay un doble cobro: hoy mismo se hace la reversión.', sara.id]] },
        { canal: igFest, nombre: 'Juan Pablo Ríos', username: 'juanpa.rios', estado: 'bot', etapa: 'nuevo', hace: 15, noLeidos: 1, mensajes: [
          ['contacto', 'Pueden entrar menores de edad?'], ['bot', 'Pueden entrar mayores de 14 años; menores de 18 con acudiente 👨‍👧', 'faq', 0.9],
          ['contacto', 'Y hay parqueadero?']] },
      ]);
    },
    { timeout: 60_000 },
  );

  console.log(`Seed listo. Super-admin: ${email}${demo ? ` · usuarios demo con clave "${demoPass}"` : ''}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
