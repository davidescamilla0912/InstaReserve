'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Boton, Campo, Encabezado, Entrada, EstadoEvento, Modal, Selector, Spinner, Tabla, Tarjeta, useAviso } from '@/components/ui';
import { ApiError, del, get, patch, post } from '@/lib/api';
import { fechaHora, ROL } from '@/lib/formato';
import { useSesion } from '@/lib/sesion';

interface Evento { id: string; nombre: string; tipo: string; estado: string; limiteMsgsConversacion: number; cuotaMsgsMes: number }
interface Empresa { id: string; nombre: string; nit: string | null; estado: 'activa' | 'suspendida'; plan: string; color: string; eliminadaAt: string | null; eventos: Evento[] }
interface Usuario { id: string; email: string; nombre: string; activo: boolean; ultimoLoginAt: string | null; rol: 'admin_empresa' | 'asesor'; eventos: string[] }

export default function EmpresaDetalle() {
  const { empresaId } = useParams<{ empresaId: string }>();
  const router = useRouter();
  const avisar = useAviso();
  const { recargar } = useSesion();
  const [empresa, setEmpresa] = useState<Empresa | null>(null);
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [datos, setDatos] = useState({ nombre: '', nit: '', plan: 'pro', color: '#6d3cf5', estado: 'activa' });
  const [modalEvento, setModalEvento] = useState(false);
  const [nuevoEvento, setNuevoEvento] = useState({ nombre: '', tipo: 'academia' });
  const [modalUsuario, setModalUsuario] = useState<Usuario | 'nuevo' | null>(null);
  const [formU, setFormU] = useState({ nombre: '', email: '', password: '', rol: 'asesor', eventos: [] as string[] });

  const cargar = useCallback(async () => {
    const [e, u] = await Promise.all([get<Empresa>(`/admin/empresas/${empresaId}`), get<Usuario[]>(`/admin/empresas/${empresaId}/usuarios`)]);
    setEmpresa(e);
    setUsuarios(u);
    setDatos({ nombre: e.nombre, nit: e.nit ?? '', plan: e.plan, color: e.color, estado: e.estado });
  }, [empresaId]);
  useEffect(() => void cargar().catch((e: ApiError) => avisar(e.message, true)), [cargar, avisar]);

  const hacer = async (f: () => Promise<unknown>, ok: string) => {
    try {
      await f();
      avisar(ok);
      await Promise.all([cargar(), recargar()]);
      return true;
    } catch (e) {
      avisar((e as ApiError).message, true);
      return false;
    }
  };

  const [enviando, setEnviando] = useState(false);
  async function crearEvento(e: FormEvent) {
    e.preventDefault();
    if (enviando) return;
    setEnviando(true);
    try {
      const r = await post<{ id: string }>(`/admin/empresas/${empresaId}/eventos`, nuevoEvento);
      await recargar();
      avisar('Evento creado con su base de conocimiento, pipeline y un canal simulado');
      router.push(`/admin/eventos/${r.id}`);
    } catch (err) {
      avisar((err as ApiError).message, true);
    } finally {
      setEnviando(false);
    }
  }

  function abrirUsuario(u: Usuario | 'nuevo') {
    setFormU(u === 'nuevo' ? { nombre: '', email: '', password: '', rol: 'asesor', eventos: [] } : { nombre: u.nombre, email: u.email, password: '', rol: u.rol, eventos: u.eventos });
    setModalUsuario(u);
  }

  async function guardarUsuario(e: FormEvent) {
    e.preventDefault();
    if (enviando) return;
    setEnviando(true);
    const eventos = formU.rol === 'asesor' ? formU.eventos : [];
    const ok = modalUsuario === 'nuevo'
      ? await hacer(() => post(`/admin/empresas/${empresaId}/usuarios`, { nombre: formU.nombre, email: formU.email, password: formU.password || undefined, rol: formU.rol, eventos }), 'Usuario agregado')
      : await hacer(() => patch(`/admin/empresas/${empresaId}/usuarios/${(modalUsuario as Usuario).id}`, { rol: formU.rol, eventos }), 'Permisos actualizados');
    setEnviando(false);
    if (ok) setModalUsuario(null);
  }

  if (!empresa) return <Spinner />;
  const nombreEvento = (id: string) => empresa.eventos.find((e) => e.id === id)?.nombre ?? '';

  return (
    <>
      <Encabezado titulo={empresa.nombre} migas={<><Link href="/admin" className="hover:underline">Empresas</Link> / {empresa.nombre}</>}
        descripcion={<>Todo lo de esta empresa está aislado por <code className="rounded bg-white px-1.5 text-xs">empresa_id</code>.</>}
        acciones={<Boton variante="marca" onClick={() => setModalEvento(true)}>+ Nuevo evento</Boton>} />

      <h2 className="mb-3 font-display text-lg font-bold">Eventos</h2>
      <Tabla columnas={['Evento', 'Tipo', 'Estado', 'Límite / conversación', 'Cuota mensual', '']}>
        {empresa.eventos.length === 0 && <tr><td colSpan={6} className="text-tenue">Sin eventos todavía</td></tr>}
        {empresa.eventos.map((e) => (
          <tr key={e.id}>
            <td className="font-semibold">{e.nombre}</td>
            <td>{e.tipo === 'academia' ? 'Academia' : 'Evento'}</td>
            <td><EstadoEvento estado={e.estado} /></td>
            <td>{e.limiteMsgsConversacion}</td>
            <td>{e.cuotaMsgsMes.toLocaleString('es-CO')}</td>
            <td className="whitespace-nowrap text-right">
              <Link href={`/admin/eventos/${e.id}`} className="mr-2 inline-flex h-8 items-center rounded-lg border border-linea px-3 text-[12.5px] font-semibold hover:border-neutral-400">Configurar</Link>
              <Link href={`/e/${e.id}/bandeja`} className="inline-flex h-8 items-center rounded-lg bg-neutral-900 px-3 text-[12.5px] font-semibold text-white">Abrir panel</Link>
            </td>
          </tr>
        ))}
      </Tabla>

      <div className="mb-3 mt-8 flex items-center justify-between"><h2 className="font-display text-lg font-bold">Usuarios</h2><Boton tam="sm" variante="fantasma" onClick={() => abrirUsuario('nuevo')}>+ Agregar usuario</Boton></div>
      <Tabla columnas={['Nombre', 'Correo', 'Rol', 'Eventos que ve', 'Último acceso', '']}>
        {usuarios.length === 0 && <tr><td colSpan={6} className="text-tenue">Sin usuarios</td></tr>}
        {usuarios.map((u) => (
          <tr key={u.id}>
            <td className="font-semibold">{u.nombre}{!u.activo && <span className="ml-2 rounded bg-peligro-suave px-1.5 py-0.5 text-[11px] text-peligro">desactivado</span>}</td>
            <td>{u.email}</td>
            <td>{ROL[u.rol]}</td>
            <td className="text-[13px]">{u.rol === 'admin_empresa' ? <span className="text-tenue">Todos</span> : u.eventos.map(nombreEvento).join(', ') || <span className="text-tenue">ninguno</span>}</td>
            <td className="text-[12.5px] text-tenue">{u.ultimoLoginAt ? fechaHora(u.ultimoLoginAt) : 'Nunca'}</td>
            <td className="whitespace-nowrap text-right">
              <Boton tam="sm" variante="fantasma" onClick={() => abrirUsuario(u)}>Editar</Boton>{' '}
              <Boton tam="sm" variante="fantasma" onClick={() => (u.activo ? window.confirm(`${u.nombre} no podrá entrar a la plataforma y se cerrarán sus sesiones. ¿Desactivar?`) : true) && hacer(() => patch(`/admin/usuarios/${u.id}`, { activo: !u.activo }), u.activo ? 'Usuario desactivado' : 'Usuario activado')}>{u.activo ? 'Desactivar' : 'Activar'}</Boton>{' '}
              <Boton tam="sm" variante="peligro" onClick={() => window.confirm(`${u.nombre} dejará de tener acceso a ${empresa.nombre}. ¿Continuar?`) && hacer(() => del(`/admin/empresas/${empresaId}/usuarios/${u.id}`), 'Usuario quitado')}>Quitar</Boton>
            </td>
          </tr>
        ))}
      </Tabla>

      <Tarjeta className="mt-8" titulo="Datos de la empresa">
        <form className="grid gap-3 md:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void hacer(() => patch(`/admin/empresas/${empresaId}`, { ...datos, nit: datos.nit || undefined }), 'Empresa guardada'); }}>
          <Campo etiqueta="Nombre"><Entrada required value={datos.nombre} onChange={(e) => setDatos({ ...datos, nombre: e.target.value })} /></Campo>
          <Campo etiqueta="NIT"><Entrada value={datos.nit} onChange={(e) => setDatos({ ...datos, nit: e.target.value })} /></Campo>
          <Campo etiqueta="Plan"><Selector value={datos.plan} onChange={(e) => setDatos({ ...datos, plan: e.target.value })}>{['starter', 'pro', 'business'].map((p) => <option key={p}>{p}</option>)}</Selector></Campo>
          <Campo etiqueta="Estado" ayuda="Suspendida: sus usuarios no pueden entrar."><Selector value={datos.estado} onChange={(e) => setDatos({ ...datos, estado: e.target.value })}><option value="activa">activa</option><option value="suspendida">suspendida</option></Selector></Campo>
          <Campo etiqueta="Color"><input type="color" value={datos.color} onChange={(e) => setDatos({ ...datos, color: e.target.value })} className="h-10 w-full cursor-pointer rounded-lg border border-neutral-300 p-1" /></Campo>
          <div className="flex items-end justify-between gap-2 md:col-span-3">
            <Boton type="button" variante="peligro" onClick={() => window.confirm(`"${empresa.nombre}" irá a la papelera: desaparece para todos de inmediato y se borra definitivamente en 30 días. ¿Continuar?`) && hacer(() => del(`/admin/empresas/${empresaId}`), 'Empresa enviada a la papelera').then((ok) => ok && router.push('/admin'))}>Enviar a la papelera</Boton>
            <Boton type="submit">Guardar</Boton>
          </div>
        </form>
      </Tarjeta>

      <Modal abierto={modalEvento} titulo="Nuevo evento" onCerrar={() => setModalEvento(false)}>
        <form onSubmit={crearEvento} className="flex flex-col gap-3">
          <p className="text-[13px] text-tenue">Nace con base de conocimiento de plantilla, pipeline y un canal simulado para probarlo de inmediato.</p>
          <Campo etiqueta="Nombre"><Entrada required minLength={2} value={nuevoEvento.nombre} onChange={(e) => setNuevoEvento({ ...nuevoEvento, nombre: e.target.value })} placeholder="Ej. Curso de Fotografía 2027" autoFocus /></Campo>
          <Campo etiqueta="Tipo"><Selector value={nuevoEvento.tipo} onChange={(e) => setNuevoEvento({ ...nuevoEvento, tipo: e.target.value })}><option value="academia">Academia / curso (inscripciones)</option><option value="evento">Evento (venta de entradas)</option></Selector></Campo>
          <div className="mt-2 flex justify-end gap-2"><Boton type="button" variante="fantasma" onClick={() => setModalEvento(false)}>Cancelar</Boton><Boton type="submit" variante="marca" cargando={enviando}>Crear evento</Boton></div>
        </form>
      </Modal>

      <Modal abierto={!!modalUsuario} titulo={modalUsuario === 'nuevo' ? 'Agregar usuario' : `Permisos de ${formU.nombre}`} onCerrar={() => setModalUsuario(null)}>
        <form onSubmit={guardarUsuario} className="flex flex-col gap-3">
          {modalUsuario === 'nuevo' && (
            <>
              <Campo etiqueta="Nombre"><Entrada required minLength={2} value={formU.nombre} onChange={(e) => setFormU({ ...formU, nombre: e.target.value })} /></Campo>
              <Campo etiqueta="Correo"><Entrada required type="email" value={formU.email} onChange={(e) => setFormU({ ...formU, email: e.target.value })} /></Campo>
              <Campo etiqueta="Contraseña inicial" ayuda="Mínimo 12 caracteres. Si el correo ya existe en la plataforma, se ignora y solo se le da acceso."><Entrada type="password" minLength={12} value={formU.password} onChange={(e) => setFormU({ ...formU, password: e.target.value })} /></Campo>
            </>
          )}
          <Campo etiqueta="Rol">
            <Selector value={formU.rol} onChange={(e) => setFormU({ ...formU, rol: e.target.value })}>
              <option value="asesor">Asesor: atiende los eventos asignados</option>
              <option value="admin_empresa">Admin de empresa: todos los eventos, base de conocimiento y datos</option>
            </Selector>
          </Campo>
          {formU.rol === 'asesor' && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[12.5px] font-semibold">Eventos que atiende</span>
              {empresa.eventos.map((ev) => (
                <label key={ev.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={formU.eventos.includes(ev.id)} onChange={(e) => setFormU({ ...formU, eventos: e.target.checked ? [...formU.eventos, ev.id] : formU.eventos.filter((x) => x !== ev.id) })} /> {ev.nombre}
                </label>
              ))}
            </div>
          )}
          <div className="mt-2 flex justify-end gap-2"><Boton type="button" variante="fantasma" onClick={() => setModalUsuario(null)}>Cancelar</Boton><Boton type="submit" variante="marca" cargando={enviando}>Guardar</Boton></div>
        </form>
      </Modal>
    </>
  );
}
