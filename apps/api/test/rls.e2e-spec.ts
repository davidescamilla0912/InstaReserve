import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { crearApp, escenario } from './helpers';

/**
 * Segunda barrera: aunque el código olvide filtrar por empresa,
 * PostgreSQL no devuelve ni modifica filas de otra empresa.
 */
describe('Row Level Security', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let d: Awaited<ReturnType<typeof escenario>>;

  beforeAll(async () => {
    ({ app, prisma } = await crearApp());
    d = await escenario(prisma);
  });
  afterAll(() => app.close());

  const todos = () => ({ where: { id: { in: [d.evA1.id, d.evA2.id, d.evB1.id] } } });

  it('la API se conecta con un rol sin superusuario ni BYPASSRLS', async () => {
    const [r] = await prisma.$queryRaw<Array<{ usuario: string; rolsuper: boolean; rolbypassrls: boolean }>>`
      SELECT current_user AS usuario, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(r).toEqual({ usuario: 'ir_app', rolsuper: false, rolbypassrls: false });
  });

  it('sin contexto de empresa, las tablas de negocio devuelven 0 filas', async () => {
    expect(await prisma.evento.findMany(todos())).toHaveLength(0);
    expect(await prisma.empresa.count()).toBe(0);
  });

  it('enEmpresa(A) solo ve filas de A aunque la consulta no filtre', async () => {
    const eventos = await prisma.enEmpresa(d.empA.id, (tx) => tx.evento.findMany(todos()));
    expect(eventos.map((e) => e.id).sort()).toEqual([d.evA1.id, d.evA2.id].sort());
  });

  it('enEmpresa(A) no puede modificar filas de B', async () => {
    const r = await prisma.enEmpresa(d.empA.id, (tx) => tx.evento.updateMany({ where: { id: d.evB1.id }, data: { nombre: 'hackeado' } }));
    expect(r.count).toBe(0);
    const b1 = await prisma.sistema((tx) => tx.evento.findUniqueOrThrow({ where: { id: d.evB1.id } }));
    expect(b1.nombre).toBe('B1');
  });

  it('enEmpresa(A) no puede insertar filas a nombre de B', async () => {
    await expect(
      prisma.enEmpresa(d.empA.id, (tx) =>
        tx.evento.create({ data: { empresaId: d.empB.id, nombre: 'intruso', slug: `intruso-${d.s}`, tipo: 'evento' } }),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('el contexto de empresa no se filtra a la siguiente transacción (SET LOCAL)', async () => {
    await prisma.enEmpresa(d.empA.id, (tx) => tx.evento.count());
    expect(await prisma.evento.count()).toBe(0);
  });

  it('la auditoría es de solo inserción para la API', async () => {
    await expect(prisma.sistema((tx) => tx.auditoria.updateMany({ data: { accion: 'borrado' } }))).rejects.toThrow(/permission denied/);
    await expect(prisma.sistema((tx) => tx.auditoria.deleteMany())).rejects.toThrow(/permission denied/);
  });
});
