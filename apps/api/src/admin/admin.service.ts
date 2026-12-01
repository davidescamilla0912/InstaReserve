import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { hashPassword } from '../auth/password';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { slugify } from '../common/slug';
import { ETIQUETAS_BASE, etapasPlantilla, kbPlantilla } from '../eventos/plantillas';
import { PrismaService, Tx } from '../prisma/prisma.service';
import {
  CrearEmpresaDto,
  CrearEventoDto,
  CrearUsuarioEmpresaDto,
  EditarEmpresaDto,
  EditarEventoDto,
  EditarMembresiaDto,
} from './admin.dto';

export interface Actor {
  id: string;
  ip: string | null;
}

/** Solo los campos que cambiaron, para la auditoría. */
function diff<T extends object>(antes: T, patch: Partial<T>) {
  const a: Partial<T> = {};
  const d: Partial<T> = {};
  (Object.keys(patch) as (keyof T)[]).forEach((k) => {
    if (patch[k] !== undefined && patch[k] !== antes[k]) {
      a[k] = antes[k];
      d[k] = patch[k];
    }
  });
  return { antes: a, despues: d, cambio: Object.keys(d).length > 0 };
}

/**
 * Portal del super-admin. Aun siendo super-admin, toda operación sobre
 * UNA empresa corre en enEmpresa(): la RLS impide tocar otra por error.
 * sistema() solo se usa para listados globales.
 */
@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /* ------------------------------------------------------------ empresas */

  /** papelera=false: empresas vigentes · papelera=true: eliminadas, con la fecha de borrado definitivo. */
  async listarEmpresas(papelera = false, diasPapelera = 30) {
    const empresas = await this.prisma.sistema((tx) =>
      tx.empresa.findMany({
        where: { eliminadaAt: papelera ? { not: null } : null },
        orderBy: papelera ? { eliminadaAt: 'desc' } : { nombre: 'asc' },
        include: { _count: { select: { eventos: true, membresias: true } } },
      }),
    );
    if (!papelera) return empresas;
    return empresas.map((e) => ({ ...e, borradoDefinitivoAt: new Date(e.eliminadaAt!.getTime() + diasPapelera * 86_400_000) }));
  }

  crearEmpresa(dto: CrearEmpresaDto, actor: Actor) {
    const id = randomUUID();
    return this.prisma.enEmpresa(id, async (tx) => {
      const empresa = await tx.empresa.create({ data: { id, ...dto } });
      await tx.etiqueta.createMany({ data: ETIQUETAS_BASE.map((e) => ({ ...e, empresaId: id })) });
      await this.auditoria.registrar(tx, {
        empresaId: id, actorId: actor.id, ip: actor.ip, accion: 'crear_empresa', entidad: 'empresa', entidadId: id, despues: dto,
      });
      return empresa;
    });
  }

  detalleEmpresa(empresaId: string) {
    return this.prisma.enEmpresa(empresaId, async (tx) => {
      const empresa = await tx.empresa.findUnique({
        where: { id: empresaId },
        include: { eventos: { orderBy: { nombre: 'asc' } }, _count: { select: { membresias: true } } },
      });
      if (!empresa) throw new NotFoundException('Empresa no encontrada');
      return empresa;
    });
  }

  editarEmpresa(empresaId: string, dto: EditarEmpresaDto, actor: Actor) {
    return this.prisma.enEmpresa(empresaId, async (tx) => {
      const actual = await this.empresaVigente(tx, empresaId);
      const d = diff(actual, dto);
      const empresa = await tx.empresa.update({ where: { id: empresaId }, data: dto });
      if (d.cambio) {
        await this.auditoria.registrar(tx, {
          empresaId, actorId: actor.id, ip: actor.ip, accion: 'editar_empresa', entidad: 'empresa', entidadId: empresaId, antes: d.antes, despues: d.despues,
        });
      }
      return empresa;
    });
  }

  /**
   * "Eliminar" envía la empresa a la papelera: desaparece al instante para todos
   * (usuarios, paneles, N8N) pero sus datos se conservan PAPELERA_DIAS por si fue un error.
   */
  enviarAPapelera(empresaId: string, actor: Actor) {
    return this.prisma.enEmpresa(empresaId, async (tx) => {
      const actual = await this.empresaVigente(tx, empresaId);
      await tx.empresa.update({ where: { id: empresaId }, data: { eliminadaAt: new Date() } });
      await this.auditoria.registrar(tx, {
        empresaId, actorId: actor.id, ip: actor.ip, accion: 'enviar_a_papelera', entidad: 'empresa', entidadId: empresaId, antes: { nombre: actual.nombre },
      });
    });
  }

  restaurarEmpresa(empresaId: string, actor: Actor) {
    return this.prisma.enEmpresa(empresaId, async (tx) => {
      const actual = await tx.empresa.findUnique({ where: { id: empresaId } });
      if (!actual) throw new NotFoundException('Empresa no encontrada');
      if (!actual.eliminadaAt) throw new ConflictException('La empresa no está en la papelera');
      const empresa = await tx.empresa.update({ where: { id: empresaId }, data: { eliminadaAt: null } });
      await this.auditoria.registrar(tx, {
        empresaId, actorId: actor.id, ip: actor.ip, accion: 'restaurar_empresa', entidad: 'empresa', entidadId: empresaId,
      });
      return empresa;
    });
  }

  /** Borrado definitivo en cascada; solo desde la papelera. La auditoría (sin FK) conserva el registro. */
  eliminarDefinitivo(empresaId: string, actor: Actor) {
    return this.prisma.enEmpresa(empresaId, async (tx) => {
      const actual = await tx.empresa.findUnique({ where: { id: empresaId } });
      if (!actual) throw new NotFoundException('Empresa no encontrada');
      if (!actual.eliminadaAt) throw new ConflictException('Primero envía la empresa a la papelera');
      await tx.empresa.delete({ where: { id: empresaId } });
      await this.auditoria.registrar(tx, {
        empresaId, actorId: actor.id, ip: actor.ip, accion: 'eliminar_empresa_definitivo', entidad: 'empresa', entidadId: empresaId,
        antes: { nombre: actual.nombre, nit: actual.nit },
      });
    });
  }

  /**
   * Borra definitivamente lo que lleva más de `dias` en la papelera.
   * El candado consultivo evita que dos instancias de la API purguen a la vez.
   */
  purgarPapelera(dias: number): Promise<number> {
    return this.prisma.sistema(async (tx) => {
      const [{ ok }] = await tx.$queryRaw<Array<{ ok: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtext('purgar_papelera')) AS ok`;
      if (!ok) return 0;
      const limite = new Date(Date.now() - dias * 86_400_000);
      const vencidas = await tx.empresa.findMany({ where: { eliminadaAt: { lt: limite } }, select: { id: true, nombre: true, nit: true } });
      for (const e of vencidas) {
        await tx.empresa.delete({ where: { id: e.id } });
        await this.auditoria.registrar(tx, {
          empresaId: e.id, actorTipo: 'sistema', accion: 'eliminar_empresa_definitivo', entidad: 'empresa', entidadId: e.id,
          antes: { nombre: e.nombre, nit: e.nit }, detalle: `Purga automática: más de ${dias} días en la papelera`,
        });
      }
      return vencidas.length;
    });
  }

  /* ------------------------------------------------------------- eventos */

  crearEvento(empresaId: string, dto: CrearEventoDto, actor: Actor) {
    return this.prisma.enEmpresa(empresaId, async (tx) => {
      await this.empresaVigente(tx, empresaId);

      const slug = await this.slugLibre(tx, empresaId, dto.nombre);
      const evento = await tx.evento.create({
        data: {
          ...dto,
          empresaId,
          slug,
          kbVersionActiva: 1,
          etapas: { create: etapasPlantilla(dto.tipo).map((e) => ({ ...e, empresaId })) },
          canales: { create: { empresaId, tipo: 'instagram', nombre: 'Simulador', externalId: `sim-${randomUUID()}`, simulado: true } },
          kbVersiones: {
            create: {
              empresaId,
              version: 1,
              contenido: kbPlantilla(dto.nombre, dto.tipo) as Prisma.InputJsonValue,
              creadoPorId: actor.id,
              publicadaAt: new Date(),
            },
          },
        },
        include: { etapas: { orderBy: { orden: 'asc' } } },
      });
      await this.auditoria.registrar(tx, {
        empresaId, eventoId: evento.id, actorId: actor.id, ip: actor.ip, accion: 'crear_evento', entidad: 'evento', entidadId: evento.id, despues: dto,
      });
      return evento;
    });
  }

  async editarEvento(eventoId: string, dto: EditarEventoDto, actor: Actor) {
    const empresaId = await this.empresaDeEvento(eventoId);
    return this.prisma.enEmpresa(empresaId, async (tx) => {
      await this.empresaVigente(tx, empresaId);
      const actual = await tx.evento.findUniqueOrThrow({ where: { id: eventoId } });
      const d = diff(actual, dto);
      const evento = await tx.evento.update({ where: { id: eventoId }, data: dto });
      if (d.cambio) {
        await this.auditoria.registrar(tx, {
          empresaId, eventoId, actorId: actor.id, ip: actor.ip, accion: 'editar_evento', entidad: 'evento', entidadId: eventoId, antes: d.antes, despues: d.despues,
        });
      }
      return evento;
    });
  }

  async eliminarEvento(eventoId: string, actor: Actor) {
    const empresaId = await this.empresaDeEvento(eventoId);
    return this.prisma.enEmpresa(empresaId, async (tx) => {
      await this.empresaVigente(tx, empresaId);
      const actual = await tx.evento.delete({ where: { id: eventoId } });
      await this.auditoria.registrar(tx, {
        empresaId, eventoId, actorId: actor.id, ip: actor.ip, accion: 'eliminar_evento', entidad: 'evento', entidadId: eventoId, antes: { nombre: actual.nombre },
      });
    });
  }

  /* ------------------------------------------------------------ usuarios */

  listarUsuarios(empresaId: string) {
    return this.prisma.enEmpresa(empresaId, async (tx) => {
      const [ms, asignados] = await Promise.all([
        tx.membresia.findMany({
          where: { empresaId },
          include: { usuario: { select: { id: true, email: true, nombre: true, activo: true, ultimoLoginAt: true } } },
          orderBy: { createdAt: 'asc' },
        }),
        tx.usuarioEvento.findMany({ where: { empresaId } }),
      ]);
      return ms.map((m) => ({
        ...m.usuario,
        rol: m.rol,
        eventos: asignados.filter((a) => a.usuarioId === m.usuarioId).map((a) => a.eventoId),
      }));
    });
  }

  agregarUsuario(empresaId: string, dto: CrearUsuarioEmpresaDto, actor: Actor) {
    return this.prisma.enEmpresa(empresaId, async (tx) => {
      await this.empresaVigente(tx, empresaId);
      const eventos = dto.rol === 'asesor' ? await this.validarEventos(tx, empresaId, dto.eventos ?? []) : [];

      let usuario = await tx.usuario.findUnique({ where: { email: dto.email } });
      const nuevo = !usuario;
      if (!usuario) {
        if (!dto.password) throw new BadRequestException('password es obligatoria para un usuario nuevo (mínimo 12 caracteres)');
        usuario = await tx.usuario.create({ data: { email: dto.email, nombre: dto.nombre, passwordHash: await hashPassword(dto.password) } });
      }
      const existe = await tx.membresia.findUnique({ where: { usuarioId_empresaId: { usuarioId: usuario.id, empresaId } } });
      if (existe) throw new ConflictException('Ese usuario ya pertenece a la empresa');

      await tx.membresia.create({ data: { usuarioId: usuario.id, empresaId, rol: dto.rol } });
      if (eventos.length) await tx.usuarioEvento.createMany({ data: eventos.map((eventoId) => ({ usuarioId: usuario!.id, eventoId, empresaId })) });
      await this.auditoria.registrar(tx, {
        empresaId, actorId: actor.id, ip: actor.ip, accion: 'agregar_usuario', entidad: 'usuario', entidadId: usuario.id,
        despues: { email: usuario.email, rol: dto.rol, eventos, usuarioNuevo: nuevo },
      });
      return { id: usuario.id, email: usuario.email, nombre: usuario.nombre, rol: dto.rol, eventos, usuarioNuevo: nuevo };
    });
  }

  editarMembresia(empresaId: string, usuarioId: string, dto: EditarMembresiaDto, actor: Actor) {
    return this.prisma.enEmpresa(empresaId, async (tx) => {
      await this.empresaVigente(tx, empresaId);
      const m = await tx.membresia.findUnique({ where: { usuarioId_empresaId: { usuarioId, empresaId } } });
      if (!m) throw new NotFoundException('El usuario no pertenece a la empresa');
      const rol = dto.rol ?? m.rol;
      const antes = (await tx.usuarioEvento.findMany({ where: { usuarioId, empresaId } })).map((a) => a.eventoId);
      // Un admin de empresa ve todos los eventos: las asignaciones solo aplican a asesores
      const eventos = rol === 'asesor' ? (dto.eventos ? await this.validarEventos(tx, empresaId, dto.eventos) : antes) : [];

      await tx.membresia.update({ where: { usuarioId_empresaId: { usuarioId, empresaId } }, data: { rol } });
      await tx.usuarioEvento.deleteMany({ where: { usuarioId, empresaId } });
      if (eventos.length) await tx.usuarioEvento.createMany({ data: eventos.map((eventoId) => ({ usuarioId, eventoId, empresaId })) });
      await this.auditoria.registrar(tx, {
        empresaId, actorId: actor.id, ip: actor.ip, accion: 'editar_permisos', entidad: 'usuario', entidadId: usuarioId,
        antes: { rol: m.rol, eventos: antes }, despues: { rol, eventos },
      });
      return { usuarioId, rol, eventos };
    });
  }

  quitarUsuario(empresaId: string, usuarioId: string, actor: Actor) {
    return this.prisma.enEmpresa(empresaId, async (tx) => {
      await this.empresaVigente(tx, empresaId);
      const m = await tx.membresia.findUnique({ where: { usuarioId_empresaId: { usuarioId, empresaId } } });
      if (!m) throw new NotFoundException('El usuario no pertenece a la empresa');
      await tx.usuarioEvento.deleteMany({ where: { usuarioId, empresaId } });
      await tx.membresia.delete({ where: { usuarioId_empresaId: { usuarioId, empresaId } } });
      await this.auditoria.registrar(tx, {
        empresaId, actorId: actor.id, ip: actor.ip, accion: 'quitar_usuario', entidad: 'usuario', entidadId: usuarioId, antes: { rol: m.rol },
      });
    });
  }

  /** Desactivar a alguien corta su acceso de inmediato: se cierran todas sus sesiones abiertas. */
  async cambiarActivo(usuarioId: string, activo: boolean, actor: Actor) {
    if (usuarioId === actor.id && !activo) throw new BadRequestException('No puedes desactivarte a ti mismo');
    return this.prisma.sistema(async (tx) => {
      const u = await tx.usuario.findUnique({ where: { id: usuarioId }, select: { id: true, activo: true, nombre: true } });
      if (!u) throw new NotFoundException('Usuario no encontrado');
      await tx.usuario.update({ where: { id: usuarioId }, data: { activo } });
      if (!activo) await tx.sesion.updateMany({ where: { usuarioId, revocadaAt: null }, data: { revocadaAt: new Date() } });
      await this.auditoria.registrar(tx, {
        actorId: actor.id, ip: actor.ip, accion: activo ? 'activar_usuario' : 'desactivar_usuario', entidad: 'usuario', entidadId: usuarioId,
        antes: { activo: u.activo }, despues: { activo },
      });
      return { id: usuarioId, activo };
    });
  }

  /* ------------------------------------------------------------- helpers */

  /** La empresa debe existir y no estar en la papelera para poder modificarla. */
  private async empresaVigente(tx: Tx, empresaId: string) {
    const e = await tx.empresa.findUnique({ where: { id: empresaId } });
    if (!e) throw new NotFoundException('Empresa no encontrada');
    if (e.eliminadaAt) throw new ConflictException('La empresa está en la papelera: restáurala primero');
    return e;
  }

  private async empresaDeEvento(eventoId: string): Promise<string> {
    const ev = await this.prisma.sistema((tx) => tx.evento.findUnique({ where: { id: eventoId }, select: { empresaId: true } }));
    if (!ev) throw new NotFoundException('Evento no encontrado');
    return ev.empresaId;
  }

  /** Bajo RLS, un evento de otra empresa simplemente no aparece: count no cuadra → 400. */
  private async validarEventos(tx: Tx, empresaId: string, ids: string[]): Promise<string[]> {
    const unicos = [...new Set(ids)];
    if (!unicos.length) return [];
    const n = await tx.evento.count({ where: { id: { in: unicos }, empresaId } });
    if (n !== unicos.length) throw new BadRequestException('Hay eventos que no pertenecen a esta empresa');
    return unicos;
  }

  private async slugLibre(tx: Tx, empresaId: string, nombre: string): Promise<string> {
    const base = slugify(nombre);
    const usados = new Set(
      (await tx.evento.findMany({ where: { empresaId, slug: { startsWith: base } }, select: { slug: true } })).map((e) => e.slug),
    );
    let slug = base;
    for (let n = 2; usados.has(slug); n++) slug = `${base}-${n}`;
    return slug;
  }
}
