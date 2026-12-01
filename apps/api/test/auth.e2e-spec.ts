import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { bearer, CLAVE, crearApp, escenario, Http, login } from './helpers';

describe('Autenticación', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: Http;
  let d: Awaited<ReturnType<typeof escenario>>;

  beforeAll(async () => {
    ({ app, prisma, http } = await crearApp());
    d = await escenario(prisma);
  });
  afterAll(() => app.close());

  it('health es público', () => http().get('/health').expect(200, { ok: true, db: 'ok' }));

  it('login correcto entrega access + refresh token y el perfil', async () => {
    const r = await login(http, d.adminA.email);
    expect(r.accessToken).toEqual(expect.any(String));
    expect(r.refreshToken.length).toBeGreaterThan(40);
    expect(r.usuario).toMatchObject({ email: d.adminA.email, esSuperadmin: false });
  });

  it('correo inexistente y contraseña errada responden igual (no revela qué correos existen)', async () => {
    const a = await http().post('/api/v1/auth/login').send({ email: d.adminA.email, password: 'otra-clave-123' }).expect(401);
    const b = await http().post('/api/v1/auth/login').send({ email: 'nadie@test.local', password: CLAVE }).expect(401);
    expect(a.body.message).toBe(b.body.message);
  });

  it('el correo no distingue mayúsculas', () => login(http, d.adminA.email.toUpperCase()));

  it('usuario desactivado no puede entrar ni usar un token ya emitido', async () => {
    const u = await prisma.usuario.create({ data: { email: `inactivo-${d.s}@test.local`, nombre: 'X', passwordHash: (await prisma.usuario.findUniqueOrThrow({ where: { id: d.adminA.id } })).passwordHash } });
    await prisma.sistema((tx) => tx.membresia.create({ data: { usuarioId: u.id, empresaId: d.empA.id, rol: 'asesor' } }));
    const { accessToken } = await login(http, u.email);
    await prisma.usuario.update({ where: { id: u.id }, data: { activo: false } });
    await http().get('/api/v1/auth/me').set(bearer(accessToken)).expect(401);
    await http().post('/api/v1/auth/login').send({ email: u.email, password: CLAVE }).expect(401);
  });

  it('rutas protegidas exigen token válido', async () => {
    await http().get('/api/v1/auth/me').expect(401);
    await http().get('/api/v1/auth/me').set(bearer('no.es.un.jwt')).expect(401);
    const { accessToken } = await login(http, d.adminA.email);
    const [h, p] = accessToken.split('.');
    await http().get('/api/v1/auth/me').set(bearer(`${h}.${p}.firmaFalsa`)).expect(401);
  });

  it('me devuelve empresas y eventos visibles', async () => {
    const { accessToken } = await login(http, d.adminA.email);
    const r = await http().get('/api/v1/auth/me').set(bearer(accessToken)).expect(200);
    expect(r.body.empresas).toEqual([{ id: d.empA.id, nombre: d.empA.nombre, rol: 'admin_empresa' }]);
    expect(r.body.eventos.map((e: { id: string }) => e.id).sort()).toEqual([d.evA1.id, d.evA2.id].sort());
  });

  it('refresh rota el token; reutilizar uno viejo revoca toda la familia', async () => {
    const s1 = await login(http, d.asesorA1.email);
    const s2 = (await http().post('/api/v1/auth/refresh').set('x-ir-cliente', 'api').send({ refreshToken: s1.refreshToken }).expect(200)).body;
    expect(s2.refreshToken).not.toBe(s1.refreshToken);
    await http().get('/api/v1/auth/me').set(bearer(s2.accessToken)).expect(200);

    // Alguien reutiliza el token viejo (robado): se rechaza y el nuevo también queda revocado
    await http().post('/api/v1/auth/refresh').set('x-ir-cliente', 'api').send({ refreshToken: s1.refreshToken }).expect(401);
    await http().post('/api/v1/auth/refresh').set('x-ir-cliente', 'api').send({ refreshToken: s2.refreshToken }).expect(401);
  });

  it('logout revoca el refresh token', async () => {
    const s = await login(http, d.asesorA1.email);
    await http().post('/api/v1/auth/logout').send({ refreshToken: s.refreshToken }).expect(204);
    await http().post('/api/v1/auth/refresh').set('x-ir-cliente', 'api').send({ refreshToken: s.refreshToken }).expect(401);
  });

  it('rechaza campos que no están en el DTO', () =>
    http().post('/api/v1/auth/login').send({ email: d.adminA.email, password: CLAVE, esSuperadmin: true }).expect(400));

  it('cada login queda en la auditoría', async () => {
    await login(http, d.asesorB.email);
    const n = await prisma.sistema((tx) => tx.auditoria.count({ where: { accion: 'login', actorId: d.asesorB.id } }));
    expect(n).toBeGreaterThanOrEqual(1);
  });
});
