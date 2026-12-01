import { INestApplication } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { io } from 'socket.io-client';
import { PrismaService } from '../src/prisma/prisma.service';
import { bearer, crearApp, escenario, Http, login } from './helpers';

/** Fases c, e, f y g: bot (demo y N8N), API para N8N, webhook de Meta, control humano, alertas, tiempo real, métricas y portal. */
describe('Integración completa', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let api: Http;
  let d: Awaited<ReturnType<typeof escenario>>;
  const t: Record<string, string> = {};
  let canalSim: string;

  const esperar = async <T>(fn: () => Promise<T | null | undefined | false>, ms = 8000): Promise<T> => {
    const fin = Date.now() + ms;
    for (;;) {
      const r = await fn();
      if (r) return r;
      if (Date.now() > fin) throw new Error('Tiempo de espera agotado');
      await new Promise((ok) => setTimeout(ok, 100));
    }
  };
  const mensajesDe = (convId: string) =>
    prisma.sistema((tx) => tx.mensaje.findMany({ where: { conversacionId: convId }, orderBy: { createdAt: 'asc' } }));
  const conv = (id: string) => prisma.sistema((tx) => tx.conversacion.findUniqueOrThrow({ where: { id } }));
  const simular = async (texto: string, cliente = randomUUID().slice(0, 8)) => {
    const r = await api().post(`/api/v1/eventos/${d.evA1.id}/simulador/mensajes`).set(bearer(t.adminA)).send({ canalId: canalSim, externalUserId: cliente, nombre: 'Lucía Prueba', texto }).expect(201);
    return r.body.conversacionId as string;
  };
  const modo = (body: Record<string, unknown>) => api().put('/api/v1/admin/integracion/n8n').set(bearer(t.sa)).send(body).expect(200);

  beforeAll(async () => {
    ({ app, prisma, http: api } = await crearApp());
    await app.listen(0);
    d = await escenario(prisma);
    for (const k of ['sa', 'adminA', 'asesorA1', 'asesorB'] as const) t[k] = (await login(api, d[k].email)).accessToken;
    canalSim = (await prisma.sistema((tx) => tx.canal.create({
      data: { empresaId: d.empA.id, eventoId: d.evA1.id, tipo: 'instagram', nombre: 'Simulador', externalId: `sim-${d.s}`, simulado: true },
    }))).id;
    // Base de conocimiento publicada por la admin de la empresa
    await api().put(`/api/v1/eventos/${d.evA1.id}/kb`).set(bearer(t.adminA)).send({
      contenido: {
        horarios: 'Clases martes y jueves 7 p. m.',
        productos: [{ nombre: 'Curso de Fotografía', precio: 450000, descripcion: '6 semanas', keywords: ['fotografia', 'foto'] }],
        faqs: [{ pregunta: '¿Certificado?', keywords: ['certificado'], respuesta: 'Sí, entregamos certificado digital 🎓' }],
        handoffKeywords: ['asesor', 'humano'],
        alertas: { reclamo: ['estafa', 'queja'], pago: ['ya pague'], personalizadas: ['factura'] },
        umbralConfianza: 0.5,
        mensajes: { saludo: '¡Hola {nombre}! 👋', handoff: 'Te paso con una persona 🙋', reclamo: 'Lo siento mucho, {nombre}', pago: 'Verificamos tu pago', noEntendi: 'No te entendí 🤔', despedida: '¡Con gusto!' },
      },
    }).expect(200);
    await modo({ modo: 'demo' });
  });
  afterAll(async () => {
    await modo({ modo: 'demo' });
    await app.close();
  });

  describe('base de conocimiento', () => {
    it('cada publicación es una versión nueva; el asesor solo lee', async () => {
      const kb = await api().get(`/api/v1/eventos/${d.evA1.id}/kb`).set(bearer(t.asesorA1)).expect(200);
      expect(kb.body).toMatchObject({ versionActiva: 1, puedeEditar: false });
      expect(kb.body.contenido.productos[0]).toMatchObject({ nombre: 'Curso de Fotografía', id: expect.any(String) });
      await api().put(`/api/v1/eventos/${d.evA1.id}/kb`).set(bearer(t.asesorA1)).send({ contenido: {} }).expect(403);
      await api().put(`/api/v1/eventos/${d.evA1.id}/kb`).set(bearer(t.adminA)).send({ contenido: { productos: [{ precio: 5 }] } }).expect(400);
    });
  });

  describe('bot demo + reglas de la KB (sin N8N)', () => {
    it('responde con la base de conocimiento y la bandeja lo ve', async () => {
      const c = await simular('Dan certificado?');
      const ms = await esperar(async () => { const m = await mensajesDe(c); return m.some((x) => x.autor === 'bot') && m; });
      const bot = ms.find((m) => m.autor === 'bot')!;
      expect(bot.texto).toBe('Sí, entregamos certificado digital 🎓');
      expect(bot).toMatchObject({ estadoEnvio: 'enviado', meta: expect.objectContaining({ intencion: 'faq', kbVersion: 1 }) });
    });

    it('"quiero un asesor" → mensaje de la KB, pendiente y alerta', async () => {
      const c = await simular('Quiero hablar con un asesor');
      await esperar(async () => (await conv(c)).estado === 'pendiente');
      const ms = await mensajesDe(c);
      expect(ms.find((m) => m.autor === 'bot')?.texto).toBe('Te paso con una persona 🙋');
      const al = await prisma.sistema((tx) => tx.alerta.findMany({ where: { conversacionId: c } }));
      expect(al[0]).toMatchObject({ tipo: 'palabra_clave', estado: 'abierta' });
    });

    it('un reclamo pasa a pendiente con alerta de reclamo y respuesta personalizada', async () => {
      const c = await simular('Esto es una estafa');
      await esperar(async () => (await conv(c)).estado === 'pendiente');
      expect((await mensajesDe(c)).find((m) => m.autor === 'bot')?.texto).toBe('Lo siento mucho, Lucía');
      expect((await prisma.sistema((tx) => tx.alerta.findFirst({ where: { conversacionId: c } })))?.tipo).toBe('reclamo');
    });

    it('baja confianza → responde y crea alerta, sin pasar a pendiente', async () => {
      const c = await simular('ksjdf qwe asd');
      await esperar(async () => (await prisma.sistema((tx) => tx.alerta.count({ where: { conversacionId: c, tipo: 'baja_confianza' } }))) > 0);
      expect((await conv(c)).estado).toBe('bot');
    });

    it('palabra personalizada → alerta, y el bot sigue respondiendo', async () => {
      const c = await simular('Necesito factura del curso de fotografia');
      await esperar(async () => (await mensajesDe(c)).some((m) => m.autor === 'bot'));
      const al = await prisma.sistema((tx) => tx.alerta.findMany({ where: { conversacionId: c } }));
      expect(al.map((a) => a.tipo)).toContain('palabra_clave');
      expect((await conv(c)).estado).toBe('bot');
    });

    it('el simulador no escribe por canales reales', async () => {
      const real = await prisma.sistema((tx) => tx.canal.create({ data: { empresaId: d.empA.id, eventoId: d.evA1.id, tipo: 'facebook', nombre: 'Página', externalId: `real-${d.s}` } }));
      await api().post(`/api/v1/eventos/${d.evA1.id}/simulador/mensajes`).set(bearer(t.adminA)).send({ canalId: real.id, externalUserId: 'xyz', texto: 'hola' }).expect(400);
    });
  });

  describe('control humano y alertas', () => {
    it('tomar control silencia al bot; devolver lo reactiva; cerrar cierra', async () => {
      const c = await simular('hola');
      await esperar(async () => (await mensajesDe(c)).some((m) => m.autor === 'bot'));
      await api().post(`/api/v1/eventos/${d.evA1.id}/conversaciones/${c}/tomar-control`).set(bearer(t.asesorA1)).expect(204);
      expect(await conv(c)).toMatchObject({ estado: 'humano', asignadoAId: d.asesorA1.id });

      const antes = (await mensajesDe(c)).filter((m) => m.autor === 'bot').length;
      await api().post(`/api/v1/eventos/${d.evA1.id}/simulador/mensajes`).set(bearer(t.adminA)).send({ canalId: canalSim, externalUserId: (await prisma.sistema((tx) => tx.contacto.findFirstOrThrow({ where: { conversaciones: { some: { id: c } } } }))).externalUserId.replace('sim-', ''), texto: 'sigues ahí?' }).expect(201);
      await new Promise((ok) => setTimeout(ok, 400));
      expect((await mensajesDe(c)).filter((m) => m.autor === 'bot').length).toBe(antes); // el bot no habló

      await api().post(`/api/v1/eventos/${d.evA1.id}/conversaciones/${c}/devolver-bot`).set(bearer(t.asesorA1)).expect(204);
      expect((await conv(c)).estado).toBe('bot');
      await api().post(`/api/v1/eventos/${d.evA1.id}/conversaciones/${c}/cerrar`).set(bearer(t.asesorA1)).expect(204);
      expect((await conv(c)).estado).toBe('cerrada');
      const acciones = (await prisma.sistema((tx) => tx.auditoria.findMany({ where: { entidadId: c } }))).map((a) => a.accion);
      expect(acciones).toEqual(expect.arrayContaining(['tomar_control', 'devolver_bot', 'cerrar_conversacion']));
    });

    it('lista y atiende alertas; responder atiende las de la conversación', async () => {
      const c = await simular('ya pague y nada');
      await esperar(async () => (await conv(c)).estado === 'pendiente');
      const lista = await api().get(`/api/v1/eventos/${d.evA1.id}/alertas?estado=abierta`).set(bearer(t.asesorA1)).expect(200);
      const alerta = lista.body.items.find((a: { conversacionId: string }) => a.conversacionId === c);
      expect(alerta).toMatchObject({ tipo: 'pago', conversacion: { contacto: { nombre: 'Lucía Prueba' } } });
      await api().post(`/api/v1/eventos/${d.evA1.id}/conversaciones/${c}/mensajes`).set(bearer(t.asesorA1)).send({ texto: 'Ya lo reviso' }).expect(201);
      expect((await prisma.sistema((tx) => tx.alerta.findUniqueOrThrow({ where: { id: alerta.id } }))).estado).toBe('atendida');
    });
  });

  describe('N8N', () => {
    let servidor: http.Server;
    let url: string;
    let comportamiento: 'responder' | 'fallar' | 'vacio' = 'responder';
    let firmaValida = false;
    let secreto = '';

    beforeAll(async () => {
      servidor = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const esperado = 'sha256=' + createHmac('sha256', secreto).update(`${req.headers['x-ir-timestamp']}.${body}`).digest('hex');
          firmaValida = req.headers['x-ir-signature'] === esperado;
          if (comportamiento === 'fallar') { res.writeHead(500).end(); return; }
          if (comportamiento === 'vacio') { res.writeHead(200).end(); return; }
          const p = JSON.parse(body);
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
            texto: `N8N recibió: ${p.mensaje.texto} (evento ${p.evento_id.slice(0, 4)})`,
            quickReplies: ['Sí', 'No'],
            meta: { intencion: 'precio', confianza: 0.4 },
            acciones: [{ tipo: 'mover_etapa', etapa: 'interesado' }, { tipo: 'crear_cuenta_e_inscribir', datos: { email: 'lucia@correo.com' } }],
          }));
        });
      });
      await new Promise<void>((ok) => servidor.listen(0, ok));
      url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/webhook/instareserve`;
      const r = await modo({ modo: 'n8n', webhookUrl: url, timeoutSegundos: 5 });
      secreto = r.body.n8n.secretoFirma;
    });
    afterAll(() => new Promise((ok) => servidor.close(ok)));

    it('envía el mensaje firmado y aplica respuesta, acciones y alerta de baja confianza', async () => {
      comportamiento = 'responder';
      const c = await simular('cuánto vale?');
      const bot = await esperar(async () => (await mensajesDe(c)).find((m) => m.autor === 'bot'));
      expect(firmaValida).toBe(true);
      expect(bot.texto).toBe(`N8N recibió: cuánto vale? (evento ${d.evA1.id.slice(0, 4)})`);
      expect(bot.meta).toMatchObject({ quickReplies: ['Sí', 'No'], intencion: 'precio' });
      await esperar(async () => (await conv(c)).etapaId === d.etapasA1[1].id);
      await esperar(async () => (await prisma.sistema((tx) => tx.alerta.count({ where: { conversacionId: c, tipo: 'baja_confianza' } }))) > 0);
      const contacto = await prisma.sistema((tx) => tx.contacto.findFirstOrThrow({ where: { conversaciones: { some: { id: c } } } }));
      expect(contacto.email).toBe('lucia@correo.com');
    });

    it('si N8N falla, la conversación pasa a pendiente con alerta "bot caído"', async () => {
      comportamiento = 'fallar';
      const c = await simular('hola?');
      await esperar(async () => (await conv(c)).estado === 'pendiente');
      expect((await prisma.sistema((tx) => tx.alerta.findFirst({ where: { conversacionId: c } })))?.tipo).toBe('bot_caido');
    });

    it('modo asíncrono: N8N responde vacío y luego llama a la API con su API key', async () => {
      comportamiento = 'vacio';
      const c = await simular('respuesta lenta');
      await new Promise((ok) => setTimeout(ok, 300));
      const key = (await api().post('/api/v1/admin/api-keys').set(bearer(t.sa)).send({ nombre: 'N8N prueba' }).expect(201)).body;
      expect(key.clave).toMatch(/^ir_live_/);

      await api().post(`/api/v1/bot/conversaciones/${c}/respuestas`).send({ texto: 'x' }).expect(401);
      const ctx = await api().get(`/api/v1/bot/eventos/${d.evA1.id}/contexto?conversacionId=${c}`).set(bearer(key.clave)).expect(200);
      expect(ctx.body).toMatchObject({ kb_version: 1, conversacion: { estado: 'bot', ventana: 'abierta' } });
      const r = await api().post(`/api/v1/bot/conversaciones/${c}/respuestas`).set(bearer(key.clave)).send({ texto: 'Ya te respondo', claveIdempotencia: `k-${c}` }).expect(200);
      expect(r.body).toMatchObject({ enviado: true, duplicado: false });
      const dup = await api().post(`/api/v1/bot/conversaciones/${c}/respuestas`).set(bearer(key.clave)).send({ texto: 'Ya te respondo', claveIdempotencia: `k-${c}` }).expect(200);
      expect(dup.body.duplicado).toBe(true);

      await api().post(`/api/v1/bot/conversaciones/${c}/alertas`).set(bearer(key.clave)).send({ tipo: 'pago', detalle: 'Pregunta por reembolso', pasarAHumano: true }).expect(201);
      expect((await conv(c)).estado).toBe('pendiente');
      const r409 = await api().post(`/api/v1/bot/conversaciones/${c}/respuestas`).set(bearer(key.clave)).send({ texto: 'tarde' }).expect(409);
      expect(r409.body).toMatchObject({ enviado: false, motivo: 'estado_pendiente' });

      await api().delete(`/api/v1/admin/api-keys/${key.id}`).set(bearer(t.sa)).expect(204);
      await api().get(`/api/v1/bot/eventos/${d.evA1.id}/contexto`).set(bearer(key.clave)).expect(401);
    });

    it('"probar conexión" muestra lo que respondió N8N', async () => {
      comportamiento = 'responder';
      const r = await api().post('/api/v1/admin/integracion/n8n/probar').set(bearer(t.sa)).expect(200);
      expect(r.body).toMatchObject({ ok: true, status: 200, interpretado: { respuestas: [{ texto: expect.stringContaining('N8N recibió') }] } });
    });
  });

  describe('webhook de Meta', () => {
    const appSecret = 'app-secret-de-prueba-1234567890';
    let canalReal: string;
    const pageId = `page-${randomUUID().slice(0, 8)}`;
    const firmar = (body: string) => 'sha256=' + createHmac('sha256', appSecret).update(body).digest('hex');

    beforeAll(async () => {
      await modo({ modo: 'demo' });
      await api().put('/api/v1/admin/integracion/meta').set(bearer(t.sa)).send({ verifyToken: 'verify-token-prueba', appSecret }).expect(200);
      canalReal = (await api().post(`/api/v1/admin/eventos/${d.evA1.id}/canales`).set(bearer(t.sa))
        .send({ tipo: 'facebook', nombre: 'Página real', externalId: pageId, token: 'EAAB-token-de-pagina-de-prueba' }).expect(201)).body.id;
    });

    it('el token de la página nunca se devuelve', async () => {
      const r = await api().get(`/api/v1/admin/eventos/${d.evA1.id}/canales`).set(bearer(t.sa)).expect(200);
      const c = r.body.find((x: { id: string }) => x.id === canalReal);
      expect(c).toMatchObject({ tieneToken: true, simulado: false });
      expect(JSON.stringify(r.body)).not.toContain('EAAB');
    });

    it('verificación de la suscripción', async () => {
      const ok = await api().get('/api/v1/webhooks/meta?hub.mode=subscribe&hub.verify_token=verify-token-prueba&hub.challenge=12345').expect(200);
      expect(ok.text).toBe('12345');
      await api().get('/api/v1/webhooks/meta?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=1').expect(403);
    });

    it('rechaza mensajes con firma inválida y registra los válidos (sin duplicar reenvíos)', async () => {
      const mid = `m_${randomUUID()}`;
      const body = JSON.stringify({ object: 'page', entry: [{ id: pageId, messaging: [{ sender: { id: 'psid-1' }, recipient: { id: pageId }, timestamp: Date.now(), message: { mid, text: 'Hola desde Messenger' } }] }] });
      await api().post('/api/v1/webhooks/meta').set('content-type', 'application/json').set('x-hub-signature-256', 'sha256=falsa').send(body).expect(403);
      await api().post('/api/v1/webhooks/meta').set('content-type', 'application/json').set('x-hub-signature-256', firmar(body)).send(body).expect(200);
      await api().post('/api/v1/webhooks/meta').set('content-type', 'application/json').set('x-hub-signature-256', firmar(body)).send(body).expect(200);
      const ms = await esperar(async () => {
        const x = await prisma.sistema((tx) => tx.mensaje.findMany({ where: { conversacion: { canalId: canalReal } }, orderBy: { createdAt: 'asc' } }));
        return x.some((m) => m.autor === 'bot') && x;
      });
      expect(ms.filter((m) => m.externalId === mid)).toHaveLength(1);
    });
  });

  describe('tiempo real', () => {
    it('la bandeja recibe los eventos de su sala; un usuario de otra empresa no puede unirse', async () => {
      const url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/tiempo-real`;
      const s = io(url, { auth: { token: t.asesorA1 }, transports: ['websocket'] });
      const ajeno = io(url, { auth: { token: t.asesorB }, transports: ['websocket'] });
      try {
        expect(await s.timeout(3000).emitWithAck('unirse', { eventoId: d.evA1.id })).toEqual({ ok: true });
        expect(await ajeno.timeout(3000).emitWithAck('unirse', { eventoId: d.evA1.id })).toEqual({ ok: false });
        const recibidos: Array<{ tipo: string }> = [];
        s.on('evento', (e) => recibidos.push(e));
        await simular('hola en vivo');
        await esperar(async () => recibidos.some((e) => e.tipo === 'mensaje.nuevo') && recibidos.some((e) => e.tipo === 'bot.escribiendo'));
      } finally {
        s.close();
        ajeno.close();
      }
    });

    it('rechaza conexiones sin token válido', async () => {
      const url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/tiempo-real`;
      const s = io(url, { auth: { token: 'falso' }, transports: ['websocket'] });
      await esperar(async () => s.disconnected || null, 3000).finally(() => s.close());
    });
  });

  describe('métricas y portal', () => {
    it('métricas del evento', async () => {
      const r = await api().get(`/api/v1/eventos/${d.evA1.id}/metricas?dias=7`).set(bearer(t.asesorA1)).expect(200);
      expect(r.body.serie).toHaveLength(7);
      expect(r.body.mensajes.recibidos).toBeGreaterThan(0);
      expect(r.body.mensajes.bot).toBeGreaterThan(0);
      expect(r.body.tiempoRespuesta.botMedianaMs).toEqual(expect.any(Number));
      expect(r.body.conversaciones.pctResueltasBot).toEqual(expect.any(Number));
      expect(r.body.alertas).toMatchObject({ palabra_clave: expect.any(Number) });
      expect(r.body.asesores[0]).toMatchObject({ nombre: expect.any(String), mensajes: expect.any(Number) });
    });

    it('consumo global y auditoría global solo para el super-admin', async () => {
      const c = await api().get('/api/v1/admin/consumo').set(bearer(t.sa)).expect(200);
      expect(c.body.find((x: { eventoId: string }) => x.eventoId === d.evA1.id)).toMatchObject({ consumoMes: expect.any(Number), cuotaMes: 3000 });
      await api().get('/api/v1/admin/consumo').set(bearer(t.adminA)).expect(403);
      const a = await api().get('/api/v1/admin/auditoria?limite=50').set(bearer(t.sa)).expect(200);
      expect(a.body.some((x: { accion: string }) => x.accion === 'configurar_n8n')).toBe(true);
    });

    it('un evento nuevo nace con un canal simulado', async () => {
      const ev = await api().post(`/api/v1/admin/empresas/${d.empA.id}/eventos`).set(bearer(t.sa)).send({ nombre: `Evento ${d.s}`, tipo: 'evento' }).expect(201);
      const cs = await api().get(`/api/v1/eventos/${ev.body.id}/simulador/canales`).set(bearer(t.adminA)).expect(200);
      expect(cs.body).toHaveLength(1);
    });
  });
});
