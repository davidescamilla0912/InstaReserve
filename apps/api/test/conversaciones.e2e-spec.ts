import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { MensajesService } from '../src/conversaciones/mensajes.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { bearer, crearApp, escenario, Http, login } from './helpers';

/** Fase (b): conversaciones, mensajes, etiquetas y contactos. */
describe('Conversaciones y mensajes', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: Http;
  let msgs: MensajesService;
  let d: Awaited<ReturnType<typeof escenario>>;
  const t: Record<string, string> = {};

  beforeAll(async () => {
    ({ app, prisma, http } = await crearApp());
    msgs = app.get(MensajesService);
    d = await escenario(prisma);
    for (const k of ['sa', 'adminA', 'asesorA1', 'asesorB'] as const) t[k] = (await login(http, d[k].email)).accessToken;
  });
  afterAll(() => app.close());

  const url = (ev: string, resto = '') => `/api/v1/eventos/${ev}/conversaciones${resto}`;
  /** Simula un mensaje de Meta. */
  const entra = (texto: string, cliente = `cli-${randomUUID()}`, extra: Record<string, unknown> = {}) =>
    msgs.registrarEntrante({ canalId: d.canalA1.id, externalUserId: cliente, nombre: 'Cliente Prueba', texto, ...extra });
  const conv = (id: string) => prisma.sistema((tx) => tx.conversacion.findUniqueOrThrow({ where: { id } }));

  describe('registro de mensajes entrantes', () => {
    it('crea contacto y conversación en estado bot, en la primera etapa, y pide respuesta al bot', async () => {
      const r = await entra('Hola, ¿cuánto vale?');
      expect(r).toMatchObject({ duplicado: false, empresaId: d.empA.id, eventoId: d.evA1.id, debeResponderBot: true });
      const c = await conv(r.conversacionId);
      expect(c).toMatchObject({ estado: 'bot', noLeidos: 1, etapaId: d.etapasA1[0].id });
    });

    it('el mismo mensaje de Meta dos veces no se duplica', async () => {
      const mid = `mid-${randomUUID()}`;
      const a = await entra('hola', 'cli-dup', { externalMessageId: mid });
      const b = await entra('hola', 'cli-dup', { externalMessageId: mid });
      expect(b).toMatchObject({ duplicado: true, mensajeId: a.mensajeId, debeResponderBot: false });
      expect((await conv(a.conversacionId)).noLeidos).toBe(1);
    });

    it('el mismo cliente sigue en la misma conversación', async () => {
      const a = await entra('uno', 'cli-mismo');
      const b = await entra('dos', 'cli-mismo');
      expect(b.conversacionId).toBe(a.conversacionId);
    });

    it('un canal desconectado no recibe mensajes', async () => {
      await prisma.sistema((tx) => tx.canal.update({ where: { id: d.canalA2.id }, data: { estado: 'desconectado' } }));
      await expect(msgs.registrarEntrante({ canalId: d.canalA2.id, externalUserId: 'x', texto: 'hola' })).rejects.toThrow('Canal no conectado');
      await prisma.sistema((tx) => tx.canal.update({ where: { id: d.canalA2.id }, data: { estado: 'conectado' } }));
    });
  });

  describe('respuestas del bot', () => {
    it('se registran, cuentan para el límite y quedan en la auditoría sin el texto', async () => {
      const r = await entra('precio?');
      const res = await msgs.registrarRespuestaBot(r.conversacionId, { texto: 'Vale $100', meta: { intencion: 'precio', confianza: 0.9 } });
      expect(res).toMatchObject({ enviado: true, duplicado: false });
      expect((await conv(r.conversacionId)).msgsBotCount).toBe(1);
      const aud = await prisma.sistema((tx) => tx.auditoria.findFirst({ where: { accion: 'respuesta_bot', entidadId: (res as { mensajeId: string }).mensajeId } }));
      expect(aud?.despues).toMatchObject({ intencion: 'precio', confianza: 0.9 });
      expect(JSON.stringify({ ...aud, id: String(aud?.id) })).not.toContain('Vale $100');
    });

    it('un reintento de N8N con la misma clave no duplica la respuesta', async () => {
      const r = await entra('hola');
      const clave = randomUUID();
      const a = await msgs.registrarRespuestaBot(r.conversacionId, { texto: 'Hola!', claveIdempotencia: clave });
      const b = await msgs.registrarRespuestaBot(r.conversacionId, { texto: 'Hola!', claveIdempotencia: clave });
      expect(b).toMatchObject({ enviado: true, duplicado: true, mensajeId: (a as { mensajeId: string }).mensajeId });
      expect((await conv(r.conversacionId)).msgsBotCount).toBe(1);
    });

    it('al llegar al límite, la conversación pasa a pendiente con una alerta', async () => {
      await prisma.sistema((tx) => tx.evento.update({ where: { id: d.evA1.id }, data: { limiteMsgsConversacion: 2 } }));
      const cliente = `cli-lim-${randomUUID()}`;
      for (const texto of ['a', 'b']) {
        const r = await entra(texto, cliente);
        await msgs.registrarRespuestaBot(r.conversacionId, { texto: 'ok' });
      }
      const r = await entra('c', cliente);
      expect(r).toMatchObject({ debeResponderBot: false, motivoSinBot: 'limite_conversacion' });
      expect((await conv(r.conversacionId)).estado).toBe('pendiente');
      const alertas = await prisma.sistema((tx) => tx.alerta.findMany({ where: { conversacionId: r.conversacionId } }));
      expect(alertas.map((a) => a.tipo)).toEqual(['limite']);
      await prisma.sistema((tx) => tx.evento.update({ where: { id: d.evA1.id }, data: { limiteMsgsConversacion: 20 } }));
    });

    it('fuera de la ventana de 24 h el bot no puede responder', async () => {
      const r = await entra('hola');
      await prisma.sistema((tx) => tx.conversacion.update({ where: { id: r.conversacionId }, data: { ultimoEntranteAt: new Date(Date.now() - 25 * 3600e3) } }));
      expect(await msgs.registrarRespuestaBot(r.conversacionId, { texto: 'tarde' })).toEqual({ enviado: false, motivo: 'fuera_de_ventana' });
    });
  });

  describe('el asesor escribe → toma el control automáticamente', () => {
    let convId: string;

    beforeAll(async () => {
      convId = (await entra('Quiero hablar con alguien')).conversacionId;
    });

    it('responder un chat del bot lo pasa a humano y lo asigna a quien escribe', async () => {
      const r = await http().post(url(d.evA1.id, `/${convId}/mensajes`)).set(bearer(t.asesorA1)).send({ texto: '  Hola, te ayudo yo  ' }).expect(201);
      expect(r.body).toMatchObject({ autor: 'asesor', texto: 'Hola, te ayudo yo', estadoEnvio: 'pendiente', usuario: { id: d.asesorA1.id } });
      const c = await conv(convId);
      expect(c).toMatchObject({ estado: 'humano', asignadoAId: d.asesorA1.id, huboHumano: true, noLeidos: 0 });
      const aud = await prisma.sistema((tx) => tx.auditoria.findFirst({ where: { accion: 'tomar_control', entidadId: convId } }));
      expect(aud).toMatchObject({ actorId: d.asesorA1.id, detalle: 'Automático al escribir' });
    });

    it('la respuesta tardía del bot se descarta (409) y queda registrada', async () => {
      expect(await msgs.registrarRespuestaBot(convId, { texto: 'respuesta tardía' })).toEqual({ enviado: false, motivo: 'estado_humano' });
      const hist = await http().get(url(d.evA1.id, `/${convId}/mensajes`)).set(bearer(t.asesorA1)).expect(200);
      expect(hist.body.items.map((m: { autor: string }) => m.autor)).toEqual(['contacto', 'sistema', 'asesor', 'sistema']);
      expect(hist.body.items[3].texto).toMatch(/descartada/);
    });

    it('si el cliente escribe mientras lo atiende una persona, el bot no responde', async () => {
      const cliente = (await prisma.sistema((tx) => tx.contacto.findFirstOrThrow({ where: { conversaciones: { some: { id: convId } } } }))).externalUserId;
      const r = await entra('gracias', cliente);
      expect(r).toMatchObject({ conversacionId: convId, debeResponderBot: false, motivoSinBot: 'estado_humano' });
      expect((await conv(convId)).pendienteDesde).not.toBeNull();
    });

    it('otro asesor que escribe se queda con la conversación', async () => {
      await http().post(url(d.evA1.id, `/${convId}/mensajes`)).set(bearer(t.adminA)).send({ texto: 'Sigo yo' }).expect(201);
      expect((await conv(convId)).asignadoAId).toBe(d.adminA.id);
    });

    it('entre 24 h y 7 días la respuesta sale con la etiqueta HUMAN_AGENT; después de 7 días se bloquea', async () => {
      const c = (await entra('hola')).conversacionId;
      await prisma.sistema((tx) => tx.conversacion.update({ where: { id: c }, data: { ultimoEntranteAt: new Date(Date.now() - 2 * 86_400_000) } }));
      const r = await http().post(url(d.evA1.id, `/${c}/mensajes`)).set(bearer(t.asesorA1)).send({ texto: 'Perdón la demora' }).expect(201);
      expect(r.body.meta).toEqual({ tag: 'HUMAN_AGENT' });
      await prisma.sistema((tx) => tx.conversacion.update({ where: { id: c }, data: { ultimoEntranteAt: new Date(Date.now() - 8 * 86_400_000) } }));
      await http().post(url(d.evA1.id, `/${c}/mensajes`)).set(bearer(t.asesorA1)).send({ texto: 'hola?' }).expect(422);
    });

    it('respeta el límite de caracteres de Instagram', async () => {
      const c = (await entra('hola')).conversacionId;
      await http().post(url(d.evA1.id, `/${c}/mensajes`)).set(bearer(t.asesorA1)).send({ texto: 'x'.repeat(1001) }).expect(400);
    });
  });

  describe('bandeja', () => {
    it('lista con conteos por estado, último mensaje y no leídos', async () => {
      const r = await http().get(url(d.evA1.id)).set(bearer(t.asesorA1)).expect(200);
      expect(r.body.items.length).toBeGreaterThan(0);
      expect(r.body.conteos).toEqual({ bot: expect.any(Number), humano: expect.any(Number), pendiente: expect.any(Number), cerrada: expect.any(Number) });
      expect(r.body.items[0]).toMatchObject({ contacto: { nombre: 'Cliente Prueba' }, canal: { tipo: 'instagram' }, ultimoMensaje: expect.any(Object) });
    });

    it('pagina con cursor sin repetir ni saltarse conversaciones', async () => {
      const vistos: string[] = [];
      let cursor: string | null = null;
      do {
        const q: string = cursor ? `?limite=3&cursor=${cursor}` : '?limite=3';
        const r = await http().get(url(d.evA1.id, q)).set(bearer(t.asesorA1)).expect(200);
        vistos.push(...r.body.items.map((i: { id: string }) => i.id));
        cursor = r.body.siguienteCursor;
      } while (cursor);
      const total = await prisma.sistema((tx) => tx.conversacion.count({ where: { eventoId: d.evA1.id } }));
      expect(vistos).toHaveLength(total);
      expect(new Set(vistos).size).toBe(total);
    });

    it('filtra por estado, por "mías" y busca en el texto', async () => {
      const humanos = await http().get(url(d.evA1.id, '?estado=humano')).set(bearer(t.asesorA1)).expect(200);
      expect(humanos.body.items.every((i: { estado: string }) => i.estado === 'humano')).toBe(true);
      const mias = await http().get(url(d.evA1.id, '?mias=true')).set(bearer(t.asesorA1)).expect(200);
      expect(mias.body.items.every((i: { asignadoA: { id: string } }) => i.asignadoA?.id === d.asesorA1.id)).toBe(true);
      const palabra = `palabraunica${randomUUID().slice(0, 6)}`;
      const r = await entra(`Tengo una duda sobre ${palabra}`);
      const busq = await http().get(url(d.evA1.id, `?q=${palabra.toUpperCase()}`)).set(bearer(t.asesorA1)).expect(200);
      expect(busq.body.items.map((i: { id: string }) => i.id)).toEqual([r.conversacionId]);
    });

    it('marcar como leído pone el contador en cero', async () => {
      const r = await entra('nuevo');
      await http().post(url(d.evA1.id, `/${r.conversacionId}/leido`)).set(bearer(t.asesorA1)).expect(204);
      expect((await conv(r.conversacionId)).noLeidos).toBe(0);
    });

    it('detalle con ventana de Meta y límite', async () => {
      const r = await entra('hola');
      const det = await http().get(url(d.evA1.id, `/${r.conversacionId}`)).set(bearer(t.asesorA1)).expect(200);
      expect(det.body).toMatchObject({ ventana: { estado: 'abierta' }, limite: { usados: 0, maximo: 20, restantes: 20 }, etapa: { clave: 'nuevo' } });
    });
  });

  describe('aislamiento', () => {
    let convA1: string;
    beforeAll(async () => {
      convA1 = (await entra('secreto de A1')).conversacionId;
    });

    it('un asesor de otra empresa no ve ni escribe en la conversación', async () => {
      await http().get(url(d.evA1.id, `/${convA1}`)).set(bearer(t.asesorB)).expect(404);
      await http().post(url(d.evA1.id, `/${convA1}/mensajes`)).set(bearer(t.asesorB)).send({ texto: 'hola' }).expect(404);
    });

    it('pedir una conversación de A1 a través de otro evento responde 404', async () => {
      await http().get(url(d.evB1.id, `/${convA1}`)).set(bearer(t.asesorB)).expect(404);
      await http().get(url(d.evA2.id, `/${convA1}`)).set(bearer(t.adminA)).expect(404);
    });

    it('la bandeja de B no muestra nada de A', async () => {
      await msgs.registrarEntrante({ canalId: d.canalB1.id, externalUserId: 'cli-b', texto: 'hola B' });
      const r = await http().get(url(d.evB1.id)).set(bearer(t.asesorB)).expect(200);
      expect(r.body.items.every((i: { canal: { id: string } }) => i.canal.id === d.canalB1.id)).toBe(true);
    });
  });

  describe('pipeline y asignación', () => {
    let c: string;
    beforeAll(async () => {
      c = (await entra('me interesa')).conversacionId;
    });

    it('mueve la conversación de etapa y lo audita', async () => {
      const r = await http().patch(url(d.evA1.id, `/${c}`)).set(bearer(t.asesorA1)).send({ etapaId: d.etapasA1[1].id }).expect(200);
      expect(r.body.etapa).toMatchObject({ clave: 'interesado' });
      const aud = await prisma.sistema((tx) => tx.auditoria.findFirst({ where: { accion: 'editar_conversacion', entidadId: c } }));
      expect(aud?.despues).toMatchObject({ etapa: 'interesado' });
    });

    it('no acepta etapas de otro evento', () =>
      http().patch(url(d.evA1.id, `/${c}`)).set(bearer(t.asesorA1)).send({ etapaId: d.etapasB1[1].id }).expect(400));

    it('un asesor puede asignarse a sí mismo pero no a otros', async () => {
      await http().patch(url(d.evA1.id, `/${c}`)).set(bearer(t.asesorA1)).send({ asignadoAId: d.asesorA1.id }).expect(200);
      await http().patch(url(d.evA1.id, `/${c}`)).set(bearer(t.asesorA1)).send({ asignadoAId: d.adminA.id }).expect(403);
    });

    it('el admin asigna a quien tenga acceso al evento y no a otros', async () => {
      await http().patch(url(d.evA1.id, `/${c}`)).set(bearer(t.adminA)).send({ asignadoAId: d.adminA.id }).expect(200);
      await http().patch(url(d.evA1.id, `/${c}`)).set(bearer(t.adminA)).send({ asignadoAId: d.asesorB.id }).expect(400);
      await http().patch(url(d.evA1.id, `/${c}`)).set(bearer(t.adminA)).send({ asignadoAId: null }).expect(200);
    });
  });

  describe('etiquetas de la empresa', () => {
    let etiquetaId: string;

    it('el admin crea etiquetas; el asesor no', async () => {
      const r = await http().post(`/api/v1/eventos/${d.evA1.id}/etiquetas`).set(bearer(t.adminA)).send({ nombre: 'Becado', color: '#00aa55' }).expect(201);
      etiquetaId = r.body.id;
      await http().post(`/api/v1/eventos/${d.evA1.id}/etiquetas`).set(bearer(t.asesorA1)).send({ nombre: 'Otra', color: '#000000' }).expect(403);
      await http().post(`/api/v1/eventos/${d.evA1.id}/etiquetas`).set(bearer(t.adminA)).send({ nombre: 'Becado', color: '#111111' }).expect(409);
    });

    it('son de la empresa: las ve otro evento de A pero no la empresa B', async () => {
      const a2 = await http().get(`/api/v1/eventos/${d.evA2.id}/etiquetas`).set(bearer(t.adminA)).expect(200);
      expect(a2.body.map((e: { id: string }) => e.id)).toContain(etiquetaId);
      const b = await http().get(`/api/v1/eventos/${d.evB1.id}/etiquetas`).set(bearer(t.asesorB)).expect(200);
      expect(b.body.map((e: { id: string }) => e.id)).not.toContain(etiquetaId);
    });

    it('el asesor pone y quita etiquetas, y se puede filtrar por ellas', async () => {
      const c = (await entra('beca?')).conversacionId;
      await http().put(url(d.evA1.id, `/${c}/etiquetas/${etiquetaId}`)).set(bearer(t.asesorA1)).expect(204);
      const r = await http().get(url(d.evA1.id, `?etiquetaId=${etiquetaId}`)).set(bearer(t.asesorA1)).expect(200);
      expect(r.body.items.map((i: { id: string }) => i.id)).toEqual([c]);
      expect(r.body.items[0].etiquetas[0]).toMatchObject({ nombre: 'Becado' });
      await http().delete(url(d.evA1.id, `/${c}/etiquetas/${etiquetaId}`)).set(bearer(t.asesorA1)).expect(204);
    });

    it('no se puede poner una etiqueta de otra empresa', async () => {
      const ajena = await prisma.sistema((tx) => tx.etiqueta.create({ data: { empresaId: d.empB.id, nombre: `Ajena ${d.s}`, color: '#ff0000' } }));
      const c = (await entra('x')).conversacionId;
      await http().put(url(d.evA1.id, `/${c}/etiquetas/${ajena.id}`)).set(bearer(t.asesorA1)).expect(400);
    });
  });

  describe('contactos y Ley 1581', () => {
    let convId: string;
    let contactoId: string;
    const cliente = `cli-1581-${randomUUID()}`;

    beforeAll(async () => {
      convId = (await entra('Mi correo es ana@correo.com', cliente)).conversacionId;
      await msgs.registrarRespuestaBot(convId, { texto: 'Gracias Ana, te escribimos a ana@correo.com' });
      contactoId = (await conv(convId)).contactoId;
    });

    it('asesores y admins editan los datos del contacto', async () => {
      const r = await http().patch(`/api/v1/eventos/${d.evA1.id}/contactos/${contactoId}`).set(bearer(t.asesorA1))
        .send({ nombre: 'Ana Ruiz', email: 'ana@correo.com', telefono: '+57 300 123 4567' }).expect(200);
      expect(r.body).toMatchObject({ nombre: 'Ana Ruiz', email: 'ana@correo.com' });
      await http().patch(`/api/v1/eventos/${d.evA1.id}/contactos/${contactoId}`).set(bearer(t.asesorA1)).send({ email: 'no-es-correo' }).expect(400);
    });

    it('solo el admin exporta los datos, y la exportación queda auditada', async () => {
      await http().get(`/api/v1/eventos/${d.evA1.id}/contactos/${contactoId}/exportar`).set(bearer(t.asesorA1)).expect(403);
      const r = await http().get(`/api/v1/eventos/${d.evA1.id}/contactos/${contactoId}/exportar`).set(bearer(t.adminA)).expect(200);
      expect(r.body.contacto).toMatchObject({ nombre: 'Ana Ruiz', email: 'ana@correo.com' });
      expect(r.body.conversaciones[0].mensajes.map((m: { autor: string }) => m.autor)).toEqual(['contacto', 'bot']);
    });

    it('solo el admin suprime; se borran datos y contenido pero no la estructura', async () => {
      await http().post(`/api/v1/eventos/${d.evA1.id}/contactos/${contactoId}/suprimir`).set(bearer(t.asesorA1)).expect(403);
      const r = await http().post(`/api/v1/eventos/${d.evA1.id}/contactos/${contactoId}/suprimir`).set(bearer(t.adminA)).expect(201);
      expect(r.body.mensajesAnonimizados).toBe(2);

      const c = await prisma.sistema((tx) => tx.contacto.findUniqueOrThrow({ where: { id: contactoId } }));
      expect(c).toMatchObject({ nombre: null, email: null, telefono: null, username: null });
      expect(c.suprimidoAt).not.toBeNull();
      const textos = await prisma.sistema((tx) => tx.mensaje.findMany({ where: { conversacionId: convId, autor: { not: 'sistema' } }, select: { texto: true } }));
      expect(JSON.stringify(textos)).not.toContain('ana@correo.com');
      expect(await prisma.sistema((tx) => tx.mensaje.count({ where: { conversacionId: convId } }))).toBeGreaterThanOrEqual(2);
      // Ni la auditoría guardó el correo
      const aud = await prisma.sistema((tx) => tx.auditoria.findMany({ where: { eventoId: d.evA1.id } }));
      expect(JSON.stringify(aud, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).not.toContain('ana@correo.com');
    });

    it('a un contacto suprimido no se le puede escribir', () =>
      http().post(url(d.evA1.id, `/${convId}/mensajes`)).set(bearer(t.adminA)).send({ texto: 'hola' }).expect(422));

    it('si la persona vuelve a escribir, empieza de cero como contacto nuevo', async () => {
      const r = await entra('hola de nuevo', cliente);
      expect(r.conversacionId).not.toBe(convId);
      expect((await conv(r.conversacionId)).contactoId).not.toBe(contactoId);
    });
  });

  it('reabre una conversación cerrada cuando el cliente vuelve a escribir', async () => {
    const cliente = `cli-cerrada-${randomUUID()}`;
    const a = await entra('hola', cliente);
    await prisma.sistema((tx) => tx.conversacion.update({ where: { id: a.conversacionId }, data: { estado: 'cerrada' } }));
    const b = await entra('volví', cliente);
    expect(b).toMatchObject({ conversacionId: a.conversacionId, debeResponderBot: true });
    expect((await conv(a.conversacionId)).estado).toBe('bot');
  });
});
