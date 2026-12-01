import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { bearer, crearApp, escenario, Http, login } from './helpers';

/** Aislamiento entre empresas y permisos por rol, vistos desde la API. */
describe('Aislamiento y roles', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: Http;
  let d: Awaited<ReturnType<typeof escenario>>;
  const t: Record<string, string> = {};

  beforeAll(async () => {
    ({ app, prisma, http } = await crearApp());
    d = await escenario(prisma);
    for (const k of ['sa', 'adminA', 'asesorA1', 'asesorB'] as const) t[k] = (await login(http, d[k].email)).accessToken;
  });
  afterAll(() => app.close());

  const ids = (body: Array<{ id: string }>) => body.map((e) => e.id).sort();

  describe('asesor', () => {
    it('solo lista los eventos que tiene asignados', async () => {
      const r = await http().get('/api/v1/eventos').set(bearer(t.asesorA1)).expect(200);
      expect(ids(r.body)).toEqual([d.evA1.id]);
    });

    it('ve el detalle de su evento con su rol', async () => {
      const r = await http().get(`/api/v1/eventos/${d.evA1.id}`).set(bearer(t.asesorA1)).expect(200);
      expect(r.body).toMatchObject({ id: d.evA1.id, miRol: 'asesor', empresa: { id: d.empA.id } });
    });

    it('recibe 404 para un evento de su empresa que no tiene asignado', () =>
      http().get(`/api/v1/eventos/${d.evA2.id}`).set(bearer(t.asesorA1)).expect(404));

    it('recibe 404 (no 403) para un evento de otra empresa: no revela que existe', () =>
      http().get(`/api/v1/eventos/${d.evB1.id}`).set(bearer(t.asesorA1)).expect(404));

    it('no puede ver la auditoría (solo admins)', () =>
      http().get(`/api/v1/eventos/${d.evA1.id}/auditoria`).set(bearer(t.asesorA1)).expect(403));

    it('no entra al portal super-admin', () => http().get('/api/v1/admin/empresas').set(bearer(t.asesorA1)).expect(403));
  });

  describe('admin de empresa', () => {
    it('ve todos los eventos de su empresa y ninguno de otra', async () => {
      const r = await http().get('/api/v1/eventos').set(bearer(t.adminA)).expect(200);
      expect(ids(r.body)).toEqual([d.evA1.id, d.evA2.id].sort());
      await http().get(`/api/v1/eventos/${d.evB1.id}`).set(bearer(t.adminA)).expect(404);
    });

    it('ve la auditoría de sus eventos', () => http().get(`/api/v1/eventos/${d.evA1.id}/auditoria`).set(bearer(t.adminA)).expect(200));

    it('no entra al portal super-admin', () => http().get('/api/v1/admin/empresas').set(bearer(t.adminA)).expect(403));
  });

  it('un id malformado responde 400', () => http().get('/api/v1/eventos/no-es-uuid').set(bearer(t.adminA)).expect(400));

  describe('super-admin: empresa → evento → usuario', () => {
    let empresaId: string;
    let eventoId: string;
    let nuevoUsuarioId: string;
    const email = () => `nuevo-asesor-${d.s}@test.local`;

    it('crea una empresa con etiquetas base', async () => {
      const r = await http().post('/api/v1/admin/empresas').set(bearer(t.sa)).send({ nombre: `Escuela ${d.s}`, nit: '900.1' }).expect(201);
      empresaId = r.body.id;
      const etiquetas = await prisma.enEmpresa(empresaId, (tx) => tx.etiqueta.count());
      expect(etiquetas).toBeGreaterThan(0);
    });

    it('crea un evento con pipeline y base de conocimiento v1', async () => {
      const r = await http().post(`/api/v1/admin/empresas/${empresaId}/eventos`).set(bearer(t.sa)).send({ nombre: 'Curso de Fotografía', tipo: 'academia' }).expect(201);
      eventoId = r.body.id;
      expect(r.body).toMatchObject({ slug: 'curso-de-fotografia', kbVersionActiva: 1, estado: 'borrador' });
      expect(r.body.etapas).toHaveLength(6);
      const kb = await prisma.enEmpresa(empresaId, (tx) => tx.kbVersion.findMany({ where: { eventoId } }));
      expect(kb).toHaveLength(1);
    });

    it('el slug no se repite dentro de la empresa', async () => {
      const r = await http().post(`/api/v1/admin/empresas/${empresaId}/eventos`).set(bearer(t.sa)).send({ nombre: 'Curso de Fotografía', tipo: 'academia' }).expect(201);
      expect(r.body.slug).toBe('curso-de-fotografia-2');
    });

    it('no deja asignar a un asesor eventos de otra empresa', () =>
      http().post(`/api/v1/admin/empresas/${empresaId}/usuarios`).set(bearer(t.sa))
        .send({ email: email(), nombre: 'Nuevo', password: 'una-clave-larga-1', rol: 'asesor', eventos: [d.evB1.id] })
        .expect(400));

    it('un usuario nuevo exige contraseña', () =>
      http().post(`/api/v1/admin/empresas/${empresaId}/usuarios`).set(bearer(t.sa))
        .send({ email: email(), nombre: 'Nuevo', rol: 'asesor', eventos: [eventoId] })
        .expect(400));

    it('agrega un asesor y este solo ve su evento', async () => {
      const r = await http().post(`/api/v1/admin/empresas/${empresaId}/usuarios`).set(bearer(t.sa))
        .send({ email: email(), nombre: 'Nuevo Asesor', password: 'una-clave-larga-1', rol: 'asesor', eventos: [eventoId] })
        .expect(201);
      nuevoUsuarioId = r.body.id;
      expect(r.body).not.toHaveProperty('passwordHash');
      const { accessToken } = await login(http, email(), 'una-clave-larga-1');
      const ev = await http().get('/api/v1/eventos').set(bearer(accessToken)).expect(200);
      expect(ids(ev.body)).toEqual([eventoId]);
    });

    it('la misma membresía dos veces responde 409', () =>
      http().post(`/api/v1/admin/empresas/${empresaId}/usuarios`).set(bearer(t.sa))
        .send({ email: email(), nombre: 'Nuevo Asesor', rol: 'asesor' })
        .expect(409));

    it('quitarle el evento al asesor tiene efecto inmediato', async () => {
      const { accessToken } = await login(http, email(), 'una-clave-larga-1');
      await http().get(`/api/v1/eventos/${eventoId}`).set(bearer(accessToken)).expect(200);
      await http().patch(`/api/v1/admin/empresas/${empresaId}/usuarios/${nuevoUsuarioId}`).set(bearer(t.sa)).send({ eventos: [] }).expect(200);
      await http().get(`/api/v1/eventos/${eventoId}`).set(bearer(accessToken)).expect(404);
    });

    it('suspender la empresa corta el acceso de sus usuarios', async () => {
      const { accessToken } = await login(http, email(), 'una-clave-larga-1');
      await http().patch(`/api/v1/admin/empresas/${empresaId}/usuarios/${nuevoUsuarioId}`).set(bearer(t.sa)).send({ rol: 'admin_empresa' }).expect(200);
      await http().get(`/api/v1/eventos/${eventoId}`).set(bearer(accessToken)).expect(200);
      await http().patch(`/api/v1/admin/empresas/${empresaId}`).set(bearer(t.sa)).send({ estado: 'suspendida' }).expect(200);
      await http().get(`/api/v1/eventos/${eventoId}`).set(bearer(accessToken)).expect(404);
    });

    it('todo quedó en la auditoría con quién lo hizo', async () => {
      const acciones = await prisma.enEmpresa(empresaId, (tx) => tx.auditoria.findMany({ where: { empresaId }, select: { accion: true, actorId: true } }));
      expect(acciones.map((a) => a.accion)).toEqual(expect.arrayContaining(['crear_empresa', 'crear_evento', 'agregar_usuario', 'editar_permisos', 'editar_empresa']));
      expect(new Set(acciones.map((a) => a.actorId))).toEqual(new Set([d.sa.id]));
    });

    it('eliminar definitivamente (desde la papelera) borra sus datos pero conserva la auditoría', async () => {
      await http().delete(`/api/v1/admin/empresas/${empresaId}`).set(bearer(t.sa)).expect(204);
      await http().delete(`/api/v1/admin/empresas/${empresaId}/definitivo`).set(bearer(t.sa)).expect(204);
      await http().get(`/api/v1/admin/empresas/${empresaId}`).set(bearer(t.sa)).expect(404);
      const n = await prisma.sistema((tx) => tx.auditoria.count({ where: { empresaId, accion: 'eliminar_empresa_definitivo' } }));
      expect(n).toBe(1);
    });
  });
});
