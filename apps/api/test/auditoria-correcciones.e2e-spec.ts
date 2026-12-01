import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { MensajesService } from '../src/conversaciones/mensajes.service';
import { MetaEnvioService } from '../src/meta/meta-envio.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { bearer, CLAVE, crearApp, escenario, Http, login } from './helpers';

/** Cada prueba corresponde a un hallazgo de la auditoría que se corrigió. */
describe('Correcciones de la auditoría', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: Http;
  let msgs: MensajesService;
  let d: Awaited<ReturnType<typeof escenario>>;
  const t: Record<string, string> = {};
  let apiKey: string;

  const entra = (texto: string, cliente = `c-${randomUUID()}`, canalId = d.canalA1.id) =>
    msgs.registrarEntrante({ canalId, externalUserId: cliente, nombre: 'Cliente', texto });
  const conv = (id: string) => prisma.sistema((tx) => tx.conversacion.findUniqueOrThrow({ where: { id }, include: { contacto: true } }));

  beforeAll(async () => {
    ({ app, prisma, http } = await crearApp());
    msgs = app.get(MensajesService);
    d = await escenario(prisma);
    for (const k of ['sa', 'adminA', 'asesorA1'] as const) t[k] = (await login(http, d[k].email)).accessToken;
    apiKey = (await http().post('/api/v1/admin/api-keys').set(bearer(t.sa)).send({ nombre: `pruebas ${d.s}` }).expect(201)).body.clave;
  });
  afterAll(() => app.close());

  describe('mensajería', () => {
    it('dos mensajes simultáneos de un cliente nuevo crean una sola conversación', async () => {
      const cliente = `simul-${randomUUID()}`;
      const rs = await Promise.all(['hola', 'foto', 'precio?', 'hey'].map((x) => entra(x, cliente)));
      expect(new Set(rs.map((r) => r.conversacionId)).size).toBe(1);
      expect(await prisma.sistema((tx) => tx.contacto.count({ where: { externalUserId: cliente } }))).toBe(1);
    });

    it('N8N no puede marcar una respuesta automática con HUMAN_AGENT ni meter claves internas', async () => {
      const r = await entra('hola');
      const res = await msgs.registrarRespuestaBot(r.conversacionId, { texto: 'ok', meta: { tag: 'HUMAN_AGENT', errorEnvio: 'x', intencion: 'saludo', confianza: 0.9 } });
      const m = await prisma.sistema((tx) => tx.mensaje.findUniqueOrThrow({ where: { id: (res as { mensajeId: string }).mensajeId } }));
      expect(m.meta).toMatchObject({ intencion: 'saludo', confianza: 0.9 });
      expect(m.meta).not.toHaveProperty('tag');
      expect(m.meta).not.toHaveProperty('errorEnvio');
    });

    it('una respuesta más larga de lo que acepta el canal pasa a una persona con alerta', async () => {
      const r = await entra('cuéntame todo');
      expect(await msgs.registrarRespuestaBot(r.conversacionId, { texto: 'x'.repeat(1500) })).toEqual({ enviado: false, motivo: 'texto_muy_largo' });
      expect((await conv(r.conversacionId)).estado).toBe('pendiente');
      expect(await prisma.sistema((tx) => tx.alerta.findFirst({ where: { conversacionId: r.conversacionId } }))).toMatchObject({ tipo: 'bot_caido' });
    });

    it('al agotar el límite en una ráfaga del bot, la conversación pasa a pendiente sin esperar otro mensaje', async () => {
      await prisma.sistema((tx) => tx.evento.update({ where: { id: d.evA1.id }, data: { limiteMsgsConversacion: 1 } }));
      const r = await entra('hola');
      await msgs.registrarRespuestaBot(r.conversacionId, { texto: 'uno' });
      expect(await msgs.registrarRespuestaBot(r.conversacionId, { texto: 'dos' })).toEqual({ enviado: false, motivo: 'limite_alcanzado' });
      expect((await conv(r.conversacionId)).estado).toBe('pendiente');
      await prisma.sistema((tx) => tx.evento.update({ where: { id: d.evA1.id }, data: { limiteMsgsConversacion: 20 } }));
    });

    it('la clave de idempotencia es por conversación (no choca entre conversaciones)', async () => {
      const a = await entra('a');
      const b = await entra('b');
      const ra = await msgs.registrarRespuestaBot(a.conversacionId, { texto: 'r', claveIdempotencia: 'respuesta-1' });
      const rb = await msgs.registrarRespuestaBot(b.conversacionId, { texto: 'r', claveIdempotencia: 'respuesta-1' });
      expect(ra).toMatchObject({ enviado: true, duplicado: false });
      expect(rb).toMatchObject({ enviado: true, duplicado: false });
    });

    it('los mensajes de canales simulados no consumen la cuota mensual', async () => {
      const sim = await prisma.sistema((tx) => tx.canal.create({ data: { empresaId: d.empA.id, eventoId: d.evA2.id, tipo: 'instagram', nombre: 'Sim', externalId: `sim-q-${d.s}`, simulado: true } }));
      await prisma.sistema((tx) => tx.evento.update({ where: { id: d.evA2.id }, data: { cuotaMsgsMes: 1, estado: 'activo' } }));
      for (let i = 0; i < 3; i++) {
        const r = await entra('hola', `q-${i}`, sim.id);
        expect(r.debeResponderBot).toBe(true);
        await msgs.registrarRespuestaBot(r.conversacionId, { texto: 'ok' });
      }
    });

    it('el trabajo de reenvío envía lo que quedó pendiente', async () => {
      const r = await entra('hola');
      const res = await msgs.registrarRespuestaBot(r.conversacionId, { texto: 'pendiente' });
      const id = (res as { mensajeId: string }).mensajeId;
      await prisma.sistema((tx) => tx.mensaje.update({ where: { id }, data: { createdAt: new Date(Date.now() - 60_000) } }));
      await app.get(MetaEnvioService).reenviarPendientes();
      expect((await prisma.sistema((tx) => tx.mensaje.findUniqueOrThrow({ where: { id } }))).estadoEnvio).toBe('enviado');
    });
  });

  describe('API para N8N', () => {
    it('las acciones se rechazan (409) si un asesor ya tomó el chat', async () => {
      const r = await entra('hola');
      await http().post(`/api/v1/eventos/${d.evA1.id}/conversaciones/${r.conversacionId}/tomar-control`).set(bearer(t.asesorA1)).expect(204);
      await http().post(`/api/v1/bot/conversaciones/${r.conversacionId}/acciones`).set(bearer(apiKey)).send({ tipo: 'mover_etapa', etapa: 'pago' }).expect(409);
    });

    it('tras suprimir un contacto, el bot no puede volver a guardar sus datos', async () => {
      const r = await entra('mi correo es ana@x.co');
      const c = await conv(r.conversacionId);
      await http().post(`/api/v1/eventos/${d.evA1.id}/contactos/${c.contactoId}/suprimir`).set(bearer(t.adminA)).expect(201);
      await prisma.sistema((tx) => tx.conversacion.update({ where: { id: r.conversacionId }, data: { estado: 'bot' } }));
      await http().post(`/api/v1/bot/conversaciones/${r.conversacionId}/acciones`).set(bearer(apiKey)).send({ tipo: 'inscribir', datos: { email: 'ana@x.co' } }).expect(200);
      expect((await conv(r.conversacionId)).contacto.email).toBeNull();
    });

    it('un id de conversación inválido responde 400, no 500', () =>
      http().get(`/api/v1/bot/eventos/${d.evA1.id}/contexto?conversacionId=no-es-uuid`).set(bearer(apiKey)).expect(400));
  });

  describe('empresas suspendidas', () => {
    it('no reciben mensajes ni el bot puede responder por ellas', async () => {
      const r = await msgs.registrarEntrante({ canalId: d.canalB1.id, externalUserId: 'susp', texto: 'hola' });
      await prisma.sistema((tx) => tx.empresa.update({ where: { id: d.empB.id }, data: { estado: 'suspendida' } }));
      await expect(msgs.registrarEntrante({ canalId: d.canalB1.id, externalUserId: 'susp', texto: 'hola?' })).rejects.toThrow();
      await http().get(`/api/v1/bot/eventos/${d.evB1.id}/contexto`).set(bearer(apiKey)).expect(404);
      await http().post(`/api/v1/bot/conversaciones/${r.conversacionId}/respuestas`).set(bearer(apiKey)).send({ texto: 'hola' }).expect(404);
      await prisma.sistema((tx) => tx.empresa.update({ where: { id: d.empB.id }, data: { estado: 'activa' } }));
    });
  });

  describe('Ley 1581', () => {
    it('la exportación incluye memoria, alertas, etiquetas y etapa', async () => {
      const r = await entra('ya pague');
      await prisma.sistema((tx) => tx.conversacion.update({ where: { id: r.conversacionId }, data: { memoria: { correo: 'p@x.co' } } }));
      await prisma.sistema((tx) => tx.alerta.create({ data: { empresaId: d.empA.id, eventoId: d.evA1.id, conversacionId: r.conversacionId, tipo: 'pago', detalle: 'dijo que pagó' } }));
      const c = await conv(r.conversacionId);
      const e = await http().get(`/api/v1/eventos/${d.evA1.id}/contactos/${c.contactoId}/exportar`).set(bearer(t.adminA)).expect(200);
      expect(e.body.conversaciones[0]).toMatchObject({ memoria: { correo: 'p@x.co' }, alertas: [expect.objectContaining({ tipo: 'pago' })], etiquetas: [], etapa: 'nuevo' });
      expect(e.body.conversaciones[0].mensajes[0]).toHaveProperty('adjuntos');
    });
  });

  describe('panel', () => {
    it('el simulador es solo para admins', () =>
      http().post(`/api/v1/eventos/${d.evA1.id}/simulador/mensajes`).set(bearer(t.asesorA1)).send({ canalId: d.canalA1.id, externalUserId: 'abc', texto: 'hola' }).expect(403));

    it('un cursor manipulado responde 400, no 500', () =>
      http().get(`/api/v1/eventos/${d.evA1.id}/conversaciones?cursor=${Buffer.from('2026-01-01T00:00:00Z|x').toString('base64url')}`).set(bearer(t.asesorA1)).expect(400));

    it('la base de conocimiento valida su forma y no pisa una versión publicada por otro', async () => {
      await http().put(`/api/v1/eventos/${d.evA1.id}/kb`).set(bearer(t.adminA)).send({ contenido: { productos: [null] } }).expect(400);
      const v = (await http().put(`/api/v1/eventos/${d.evA1.id}/kb`).set(bearer(t.adminA)).send({ contenido: { horarios: 'A' }, versionBase: 0 }).expect(200)).body.version;
      await http().put(`/api/v1/eventos/${d.evA1.id}/kb`).set(bearer(t.adminA)).send({ contenido: { horarios: 'B' }, versionBase: v - 1 }).expect(409);
      await http().put(`/api/v1/eventos/${d.evA1.id}/kb`).set(bearer(t.adminA)).send({ contenido: { horarios: 'B' }, versionBase: v }).expect(200);
    });

    it('el detalle de un contacto suprimido lo indica (el panel bloquea la respuesta)', async () => {
      const r = await entra('hola');
      const c = await conv(r.conversacionId);
      await http().post(`/api/v1/eventos/${d.evA1.id}/contactos/${c.contactoId}/suprimir`).set(bearer(t.adminA)).expect(201);
      const det = await http().get(`/api/v1/eventos/${d.evA1.id}/conversaciones/${r.conversacionId}`).set(bearer(t.adminA)).expect(200);
      expect(det.body.contacto.suprimido).toBe(true);
    });
  });

  describe('sesiones y usuarios', () => {
    it('el navegador no recibe el refresh token en el JSON (solo en la cookie httpOnly)', async () => {
      const r = await http().post('/api/v1/auth/login').send({ email: d.asesorA1.email, password: CLAVE }).expect(200);
      expect(r.body).not.toHaveProperty('refreshToken');
      expect(r.body).not.toHaveProperty('sesionId');
      expect(String(r.headers['set-cookie'])).toMatch(/ir_refresh=.*HttpOnly/i);
    });

    it('desactivar a un usuario cierra sus sesiones', async () => {
      const u = await prisma.usuario.create({ data: { email: `desact-${d.s}@test.local`, nombre: 'X', passwordHash: (await prisma.usuario.findUniqueOrThrow({ where: { id: d.adminA.id } })).passwordHash } });
      await prisma.sistema((tx) => tx.membresia.create({ data: { usuarioId: u.id, empresaId: d.empA.id, rol: 'asesor' } }));
      const s = await login(http, u.email);
      await http().patch(`/api/v1/admin/usuarios/${u.id}`).set(bearer(t.sa)).send({ activo: false }).expect(200);
      await http().post('/api/v1/auth/refresh').set('x-ir-cliente', 'api').send({ refreshToken: s.refreshToken }).expect(401);
      await http().post('/api/v1/auth/login').send({ email: u.email, password: CLAVE }).expect(401);
      await http().patch(`/api/v1/admin/usuarios/${u.id}`).set(bearer(t.adminA)).send({ activo: true }).expect(403);
    });

    it('cambiar la contraseña cierra las demás sesiones', async () => {
      const u = await prisma.usuario.create({ data: { email: `clave-${d.s}@test.local`, nombre: 'Y', passwordHash: (await prisma.usuario.findUniqueOrThrow({ where: { id: d.adminA.id } })).passwordHash } });
      await prisma.sistema((tx) => tx.membresia.create({ data: { usuarioId: u.id, empresaId: d.empA.id, rol: 'asesor' } }));
      const otra = await login(http, u.email);
      const s = await login(http, u.email);
      await http().post('/api/v1/auth/cambiar-clave').set(bearer(s.accessToken)).send({ actual: 'mala-clave-123', nueva: 'nueva-clave-segura-1' }).expect(401);
      await http().post('/api/v1/auth/cambiar-clave').set(bearer(s.accessToken)).send({ actual: CLAVE, nueva: 'nueva-clave-segura-1' }).expect(200);
      await http().post('/api/v1/auth/refresh').set('x-ir-cliente', 'api').send({ refreshToken: otra.refreshToken }).expect(401);
      await login(http, u.email, 'nueva-clave-segura-1');
    });
  });
});
