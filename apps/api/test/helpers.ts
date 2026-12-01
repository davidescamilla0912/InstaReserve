import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configurarApp } from '../src/app.setup';
import { hashPassword } from '../src/auth/password';
import { PrismaService } from '../src/prisma/prisma.service';

export const CLAVE = 'clave-de-prueba-123';

export async function crearApp() {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app: INestApplication = mod.createNestApplication({ rawBody: true });
  configurarApp(app);
  await app.init();
  const prisma = app.get(PrismaService);
  const http = () => request(app.getHttpServer());
  return { app, prisma, http };
}

export type Http = Awaited<ReturnType<typeof crearApp>>['http'];

/**
 * Dos empresas aisladas:
 *   A: eventos A1 y A2 · adminA (admin_empresa) · asesorA1 (solo A1)
 *   B: evento B1 · asesorB (solo B1)
 * Más un super-admin. Sufijo aleatorio: cada archivo de pruebas tiene sus propios datos.
 */
export async function escenario(prisma: PrismaService) {
  const s = randomUUID().slice(0, 8);
  const passwordHash = await hashPassword(CLAVE);
  return prisma.sistema(async (tx) => {
    const usuario = (nombre: string, esSuperadmin = false) =>
      tx.usuario.create({ data: { email: `${nombre}-${s}@test.local`, nombre, passwordHash, esSuperadmin } });
    const empA = await tx.empresa.create({ data: { nombre: `Empresa A ${s}` } });
    const empB = await tx.empresa.create({ data: { nombre: `Empresa B ${s}` } });
    const evento = (empresaId: string, nombre: string) =>
      tx.evento.create({ data: { empresaId, nombre, slug: `${nombre.toLowerCase()}-${s}`, tipo: 'academia', estado: 'activo' } });
    const evA1 = await evento(empA.id, 'A1');
    const evA2 = await evento(empA.id, 'A2');
    const evB1 = await evento(empB.id, 'B1');
    const sa = await usuario('superadmin', true);
    const adminA = await usuario('admin-a');
    const asesorA1 = await usuario('asesor-a1');
    const asesorB = await usuario('asesor-b');
    await tx.membresia.createMany({
      data: [
        { usuarioId: adminA.id, empresaId: empA.id, rol: 'admin_empresa' },
        { usuarioId: asesorA1.id, empresaId: empA.id, rol: 'asesor' },
        { usuarioId: asesorB.id, empresaId: empB.id, rol: 'asesor' },
      ],
    });
    await tx.usuarioEvento.createMany({
      data: [
        { usuarioId: asesorA1.id, eventoId: evA1.id, empresaId: empA.id },
        { usuarioId: asesorB.id, eventoId: evB1.id, empresaId: empB.id },
      ],
    });
    const canal = (ev: { id: string; empresaId: string }, nombre: string) =>
      tx.canal.create({ data: { empresaId: ev.empresaId, eventoId: ev.id, tipo: 'instagram', externalId: `${nombre}-${s}`, nombre: `@${nombre}` } });
    const canalA1 = await canal(evA1, 'canal-a1');
    const canalA2 = await canal(evA2, 'canal-a2');
    const canalB1 = await canal(evB1, 'canal-b1');
    const etapas = async (ev: { id: string; empresaId: string }) => {
      for (const [orden, clave] of ['nuevo', 'interesado', 'pago'].entries()) {
        await tx.pipelineEtapa.create({ data: { empresaId: ev.empresaId, eventoId: ev.id, clave, nombre: clave, orden, esConversion: clave === 'pago' } });
      }
      return tx.pipelineEtapa.findMany({ where: { eventoId: ev.id }, orderBy: { orden: 'asc' } });
    };
    const etapasA1 = await etapas(evA1);
    const etapasB1 = await etapas(evB1);
    return { s, empA, empB, evA1, evA2, evB1, sa, adminA, asesorA1, asesorB, canalA1, canalA2, canalB1, etapasA1, etapasB1 };
  });
}

export async function login(http: Http, email: string, password = CLAVE) {
  // x-ir-cliente: api → la respuesta incluye el refresh token (los navegadores solo lo reciben en la cookie)
  const r = await http().post('/api/v1/auth/login').set('x-ir-cliente', 'api').send({ email, password }).expect(200);
  return r.body as { accessToken: string; refreshToken: string; usuario: { id: string } };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
