import { INestApplication } from '@nestjs/common';
import { AdminService } from '../src/admin/admin.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { bearer, CLAVE, crearApp, escenario, Http, login } from './helpers';

/**
 * Mejoras tras la prueba manual de la fase (a):
 *  1. Límite de login por cuenta + por IP (un equipo en la misma oficina no se bloquea entre sí)
 *  2. Mensajes de límite en español
 *  3. Login con empresa suspendida explica el motivo
 *  4. Papelera de empresas (30 días) en vez de borrado inmediato
 */
describe('Mejoras de la fase (a)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: Http;
  let d: Awaited<ReturnType<typeof escenario>>;
  let sa: string;

  beforeAll(async () => {
    ({ app, prisma, http } = await crearApp());
    d = await escenario(prisma);
    sa = (await login(http, d.sa.email)).accessToken;
  });
  afterAll(async () => {
    process.env.THROTTLE_LOGIN_LIMIT = '1000';
    process.env.THROTTLE_LOGIN_IP_LIMIT = '1000';
    process.env.THROTTLE_LOGIN_EMAIL_LIMIT = '1000';
    await app.close();
  });

  describe('1 y 2. Límite de login', () => {
    // Cada prueba simula su propia IP (X-Forwarded-For, como detrás del balanceador de AWS)
    // para que un bloqueo no afecte a las demás pruebas.
    const intento = (email: string, password = 'clave-equivocada', ip = '10.0.0.1') =>
      http().post('/api/v1/auth/login').set('X-Forwarded-For', ip).send({ email, password });

    it('bloquea una cuenta tras 3 intentos sin afectar a sus compañeros de oficina', async () => {
      process.env.THROTTLE_LOGIN_LIMIT = '3';
      process.env.THROTTLE_LOGIN_IP_LIMIT = '1000';
      for (let i = 0; i < 3; i++) await intento(d.asesorA1.email).expect(401);
      const r = await intento(d.asesorA1.email).expect(429);
      expect(r.body.message).toBe('Demasiados intentos de inicio de sesión. Espera un minuto e inténtalo de nuevo.');
      expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
      // Misma IP, otra cuenta: sigue pudiendo entrar
      await intento(d.adminA.email, CLAVE).expect(200);
    });

    it('frena a quien prueba muchas cuentas desde la misma IP', async () => {
      process.env.THROTTLE_LOGIN_LIMIT = '1000';
      process.env.THROTTLE_LOGIN_IP_LIMIT = '6';
      let bloqueado = false;
      for (let i = 0; i < 8 && !bloqueado; i++) bloqueado = (await intento(`spray-${i}-${d.s}@test.local`, 'x', '10.0.0.2')).status === 429;
      expect(bloqueado).toBe(true);
      process.env.THROTTLE_LOGIN_IP_LIMIT = '1000';
    });

    it('el límite general también responde en español', async () => {
      let r;
      for (let i = 0; i < 35; i++) {
        r = await http().post('/api/v1/auth/refresh').set('X-Forwarded-For', '10.0.0.3').send({ refreshToken: 'x'.repeat(40) });
        if (r.status === 429) break;
      }
      expect(r!.status).toBe(429);
      expect(r!.body.message).toMatch(/^Demasiadas peticiones/);
    });
  });

  describe('3. Empresa suspendida', () => {
    it('el login explica el motivo (solo si la contraseña es correcta)', async () => {
      process.env.THROTTLE_LOGIN_LIMIT = '1000';
      process.env.THROTTLE_LOGIN_IP_LIMIT = '1000';
      const sesion = await login(http, d.asesorB.email);
      await prisma.sistema((tx) => tx.empresa.update({ where: { id: d.empB.id }, data: { estado: 'suspendida' } }));

      const r = await http().post('/api/v1/auth/login').send({ email: d.asesorB.email, password: CLAVE }).expect(403);
      expect(r.body.message).toBe('Tu empresa está suspendida. Contacta al administrador de InstaReserve.');
      // Con contraseña errada no se revela nada sobre la empresa
      const mala = await http().post('/api/v1/auth/login').send({ email: d.asesorB.email, password: 'otra-clave-1' }).expect(401);
      expect(mala.body.message).toBe('Correo o contraseña incorrectos');
      // Una sesión abierta antes de la suspensión ya no se puede renovar
      await http().post('/api/v1/auth/refresh').send({ refreshToken: sesion.refreshToken }).expect(403);

      await prisma.sistema((tx) => tx.empresa.update({ where: { id: d.empB.id }, data: { estado: 'activa' } }));
      await login(http, d.asesorB.email);
    });

    it('un usuario sin ninguna empresa recibe un mensaje claro', async () => {
      const huerfano = await prisma.usuario.create({
        data: { email: `sin-empresa-${d.s}@test.local`, nombre: 'Sin empresa', passwordHash: (await prisma.usuario.findUniqueOrThrow({ where: { id: d.adminA.id } })).passwordHash },
      });
      const r = await http().post('/api/v1/auth/login').send({ email: huerfano.email, password: CLAVE }).expect(403);
      expect(r.body.message).toMatch(/no tiene acceso a ninguna empresa/);
    });

    it('el super-admin siempre puede entrar', () => login(http, d.sa.email));
  });

  describe('4. Papelera de empresas', () => {
    let empresaId: string;
    let eventoId: string;
    let asesor: string;
    const email = () => `papelera-${d.s}@test.local`;

    beforeAll(async () => {
      empresaId = (await http().post('/api/v1/admin/empresas').set(bearer(sa)).send({ nombre: `Papelera ${d.s}` }).expect(201)).body.id;
      eventoId = (await http().post(`/api/v1/admin/empresas/${empresaId}/eventos`).set(bearer(sa)).send({ nombre: 'Evento X', tipo: 'evento' }).expect(201)).body.id;
      await http().post(`/api/v1/admin/empresas/${empresaId}/usuarios`).set(bearer(sa))
        .send({ email: email(), nombre: 'Asesor Papelera', password: 'clave-papelera-123', rol: 'asesor', eventos: [eventoId] }).expect(201);
      asesor = (await login(http, email(), 'clave-papelera-123')).accessToken;
    });

    const enLista = async (papelera: boolean) =>
      (await http().get(`/api/v1/admin/empresas?papelera=${papelera}`).set(bearer(sa)).expect(200)).body as Array<{ id: string; borradoDefinitivoAt?: string }>;

    it('eliminar la envía a la papelera: desaparece al instante pero no se borra', async () => {
      await http().delete(`/api/v1/admin/empresas/${empresaId}`).set(bearer(sa)).expect(204);
      expect((await enLista(false)).some((e) => e.id === empresaId)).toBe(false);
      const enPapelera = (await enLista(true)).find((e) => e.id === empresaId);
      expect(enPapelera).toBeDefined();
      const dias = (new Date(enPapelera!.borradoDefinitivoAt!).getTime() - Date.now()) / 86_400_000;
      expect(Math.round(dias)).toBe(30);
      // Sus usuarios ya no ven nada ni pueden entrar; los datos siguen en la base
      await http().get(`/api/v1/eventos/${eventoId}`).set(bearer(asesor)).expect(404);
      await http().post('/api/v1/auth/login').send({ email: email(), password: 'clave-papelera-123' }).expect(403);
      expect(await prisma.sistema((tx) => tx.evento.count({ where: { id: eventoId } }))).toBe(1);
    });

    it('en la papelera no se puede editar ni crearle cosas', async () => {
      await http().patch(`/api/v1/admin/empresas/${empresaId}`).set(bearer(sa)).send({ nombre: 'Otro' }).expect(409);
      await http().post(`/api/v1/admin/empresas/${empresaId}/eventos`).set(bearer(sa)).send({ nombre: 'Evento nuevo', tipo: 'evento' }).expect(409);
      await http().get(`/api/v1/eventos/${eventoId}`).set(bearer(sa)).expect(404);
    });

    it('restaurar devuelve todo como estaba', async () => {
      await http().post(`/api/v1/admin/empresas/${empresaId}/restaurar`).set(bearer(sa)).expect(200);
      const r = await login(http, email(), 'clave-papelera-123');
      await http().get(`/api/v1/eventos/${eventoId}`).set(bearer(r.accessToken)).expect(200);
    });

    it('el borrado definitivo solo es posible desde la papelera', async () => {
      await http().delete(`/api/v1/admin/empresas/${empresaId}/definitivo`).set(bearer(sa)).expect(409);
      await http().post(`/api/v1/admin/empresas/${empresaId}/restaurar`).set(bearer(sa)).expect(409);
    });

    it('la purga automática borra lo que lleva más de 30 días en la papelera', async () => {
      await http().delete(`/api/v1/admin/empresas/${empresaId}`).set(bearer(sa)).expect(204);
      const purga = app.get(AdminService);
      expect(await purga.purgarPapelera(30)).toBe(0); // recién eliminada: se conserva

      await prisma.sistema((tx) => tx.empresa.update({ where: { id: empresaId }, data: { eliminadaAt: new Date(Date.now() - 31 * 86_400_000) } }));
      expect(await purga.purgarPapelera(30)).toBeGreaterThanOrEqual(1);
      expect(await prisma.sistema((tx) => tx.empresa.count({ where: { id: empresaId } }))).toBe(0);
      const aud = await prisma.sistema((tx) => tx.auditoria.findFirst({ where: { empresaId, accion: 'eliminar_empresa_definitivo' } }));
      expect(aud).toMatchObject({ actorTipo: 'sistema' });
      expect(aud!.detalle).toMatch(/Purga automática/);
    });

    it('todo el ciclo quedó en la auditoría', async () => {
      const acciones = (await prisma.sistema((tx) => tx.auditoria.findMany({ where: { empresaId }, select: { accion: true } }))).map((a) => a.accion);
      expect(acciones).toEqual(expect.arrayContaining(['enviar_a_papelera', 'restaurar_empresa', 'eliminar_empresa_definitivo']));
    });
  });
});
