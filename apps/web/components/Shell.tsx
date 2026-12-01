'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { FormEvent, ReactNode, useState } from 'react';
import { ApiError, fijarToken, post } from '@/lib/api';
import { ROL } from '@/lib/formato';
import { useSesion } from '@/lib/sesion';
import { Avatar, Boton, Campo, Contador, cx, Entrada, Modal, useAviso } from './ui';

const I = {
  empresas: <><rect x="3" y="7" width="18" height="14" rx="2" /><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></>,
  consumo: <path d="M12 20V10M18 20V4M6 20v-4" />,
  integracion: <><path d="M9 7H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h4" /><path d="M15 7h4a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-4" /><path d="M8 12h8" /></>,
  auditoria: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />,
  papelera: <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />,
  bandeja: <><path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></>,
  pipeline: <><rect x="3" y="3" width="5" height="18" rx="1.5" /><rect x="10" y="3" width="5" height="12" rx="1.5" /><rect x="17" y="3" width="4" height="7" rx="1.5" /></>,
  alertas: <><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></>,
  metricas: <><path d="M3 3v18h18" /><path d="m19 9-5 5-4-4-3 3" /></>,
  conocimiento: <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />,
  etiquetas: <><path d="M20.59 13.41 13.42 20.6a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><path d="M7 7h.01" /></>,
  simulador: <><rect x="6" y="2" width="12" height="20" rx="2.5" /><path d="M11 18h2" /></>,
  eventos: <><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>,
};
/** Cambiar la propia contraseña: cierra las sesiones abiertas en otros equipos. */
function CambiarClave({ abierto, onCerrar }: { abierto: boolean; onCerrar: () => void }) {
  const avisar = useAviso();
  const [f, setF] = useState({ actual: '', nueva: '', repetir: '' });
  const [enviando, setEnviando] = useState(false);
  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (f.nueva !== f.repetir) return avisar('Las contraseñas nuevas no coinciden', true);
    setEnviando(true);
    try {
      const r = await post<{ accessToken: string }>('/auth/cambiar-clave', { actual: f.actual, nueva: f.nueva });
      fijarToken(r.accessToken);
      avisar('Contraseña actualizada. Se cerraron las sesiones en otros equipos.');
      setF({ actual: '', nueva: '', repetir: '' });
      onCerrar();
    } catch (err) {
      avisar((err as ApiError).message, true);
    } finally {
      setEnviando(false);
    }
  }
  return (
    <Modal abierto={abierto} titulo="Cambiar contraseña" onCerrar={onCerrar}>
      <form onSubmit={guardar} className="flex flex-col gap-3">
        <Campo etiqueta="Contraseña actual"><Entrada type="password" autoComplete="current-password" required value={f.actual} onChange={(e) => setF({ ...f, actual: e.target.value })} /></Campo>
        <Campo etiqueta="Nueva contraseña" ayuda="Mínimo 12 caracteres."><Entrada type="password" autoComplete="new-password" required minLength={12} value={f.nueva} onChange={(e) => setF({ ...f, nueva: e.target.value })} /></Campo>
        <Campo etiqueta="Repite la nueva contraseña"><Entrada type="password" autoComplete="new-password" required minLength={12} value={f.repetir} onChange={(e) => setF({ ...f, repetir: e.target.value })} /></Campo>
        <div className="mt-2 flex justify-end gap-2"><Boton type="button" variante="fantasma" onClick={onCerrar}>Cancelar</Boton><Boton type="submit" variante="marca" cargando={enviando}>Guardar</Boton></div>
      </form>
    </Modal>
  );
}

const Icono = ({ d }: { d: ReactNode }) => (
  <svg className="h-5 w-5 flex-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">{d}</svg>
);

export interface ContextoEvento {
  id: string;
  empresaId: string;
  nombre: string;
  empresa: string;
  rol: string;
  pendientes?: number;
  alertas?: number;
  conectado?: boolean;
}

/** Marco común: barra lateral oscura con la navegación según el rol y la sección. */
export function Shell({ children, evento, completo }: { children: ReactNode; evento?: ContextoEvento; completo?: boolean }) {
  const { perfil, salir } = useSesion();
  const ruta = usePathname();
  const router = useRouter();
  const [menu, setMenu] = useState(false);
  const [clave, setClave] = useState(false);
  if (!perfil) return null;

  const enlace = (href: string, etiqueta: string, icono: ReactNode, contador?: number, exacto?: boolean) => {
    const activo = exacto ? ruta === href : ruta === href || ruta.startsWith(href + '/');
    return (
      <Link key={href} href={href} onClick={() => setMenu(false)}
        className={cx('flex items-center gap-2.5 rounded-lg px-3 py-2 font-medium transition', activo ? 'bg-white/10 text-white' : 'text-[#cfcbd6] hover:bg-white/5 hover:text-white')}>
        <Icono d={icono} />
        <span className="flex-1">{etiqueta}</span>
        {contador ? <Contador n={contador} /> : null}
      </Link>
    );
  };
  const rolPrincipal = perfil.esSuperadmin ? 'superadmin' : perfil.empresas[0]?.rol;
  const esAdminEvento = evento && evento.rol !== 'asesor';
  const eventosEmpresa = evento ? perfil.eventos.filter((e) => (perfil.esSuperadmin ? e.empresaId === evento.empresaId : true)) : [];

  const lateral = (
    <aside className="flex h-full flex-col gap-5 overflow-y-auto bg-lateral px-4 py-5 text-[#cfcbd6] barra-fina">
      <Link href="/" className="flex items-center gap-2.5 px-1.5 text-white">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.svg" alt="" width={36} height={36} />
        <span className="flex flex-col font-display text-lg font-extrabold leading-tight">
          <span>Insta<b className="bg-gradient-to-r from-[#d98cff] to-[#8fb0ff] bg-clip-text text-transparent">Reserve</b></span>
          <small className="font-sans text-[11.5px] font-medium text-neutral-400">CRM omnicanal</small>
        </span>
      </Link>

      {perfil.esSuperadmin && (
        <nav className="flex flex-col gap-0.5">
          <small className="px-3 pb-1.5 text-[10.5px] font-semibold uppercase tracking-widest text-neutral-500">Super-admin</small>
          <Link href="/admin" onClick={() => setMenu(false)}
            className={cx('flex items-center gap-2.5 rounded-lg px-3 py-2 font-medium transition',
              ruta === '/admin' || ruta.startsWith('/admin/empresas') || ruta.startsWith('/admin/eventos') ? 'bg-white/10 text-white' : 'text-[#cfcbd6] hover:bg-white/5 hover:text-white')}>
            <Icono d={I.empresas} /><span className="flex-1">Empresas y eventos</span>
          </Link>
          {enlace('/admin/consumo', 'Consumo global', I.consumo)}
          {enlace('/admin/integracion', 'Integración N8N y Meta', I.integracion)}
          {enlace('/admin/auditoria', 'Auditoría global', I.auditoria)}
          {enlace('/admin/papelera', 'Papelera', I.papelera)}
        </nav>
      )}

      {!perfil.esSuperadmin && perfil.eventos.length > 1 && (
        <nav className="flex flex-col gap-0.5">{enlace('/eventos', 'Mis eventos', I.eventos, undefined, true)}</nav>
      )}

      {evento && (
        <nav className="flex flex-col gap-0.5">
          <small className="px-3 pb-1.5 text-[10.5px] font-semibold uppercase tracking-widest text-neutral-500">Panel del cliente</small>
          <div className="mb-1.5 flex flex-col gap-1.5 rounded-xl border border-white/10 bg-white/5 p-2.5">
            <small className="text-[11.5px] text-neutral-400">{evento.empresa}</small>
            <select value={evento.id} onChange={(e) => router.push(`/e/${e.target.value}/bandeja`)} aria-label="Cambiar de evento"
              className="w-full cursor-pointer rounded-lg border border-white/15 bg-[#1d1a22] px-2 py-1.5 text-[13px] font-semibold text-white">
              {eventosEmpresa.map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}
            </select>
            <span className="flex items-center gap-1.5 text-[11px]">
              <i className={cx('h-2 w-2 rounded-full', evento.conectado ? 'bg-emerald-400' : 'bg-neutral-500')} />
              {evento.conectado ? 'En vivo' : 'Conectando…'} · {ROL[evento.rol]}
            </span>
          </div>
          {enlace(`/e/${evento.id}/bandeja`, 'Bandeja', I.bandeja, evento.pendientes)}
          {enlace(`/e/${evento.id}/pipeline`, 'Pipeline de leads', I.pipeline)}
          {enlace(`/e/${evento.id}/alertas`, 'Alertas', I.alertas, evento.alertas)}
          {enlace(`/e/${evento.id}/metricas`, 'Métricas', I.metricas)}
          {enlace(`/e/${evento.id}/conocimiento`, 'Base de conocimiento', I.conocimiento)}
          {esAdminEvento && enlace(`/e/${evento.id}/etiquetas`, 'Etiquetas', I.etiquetas)}
          {esAdminEvento && enlace(`/e/${evento.id}/auditoria`, 'Auditoría', I.auditoria)}
          {esAdminEvento && enlace(`/e/${evento.id}/simulador`, 'Simulador de cliente', I.simulador)}
        </nav>
      )}

      <div className="mt-auto flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/5 p-2.5">
        <Avatar nombre={perfil.nombre} semilla={perfil.id} tam={34} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-white">{perfil.nombre}</div>
          <div className="truncate text-[11px] text-neutral-400">{ROL[rolPrincipal ?? ''] ?? ''}</div>
        </div>
        <div className="flex flex-col items-end">
          <button onClick={salir} className="rounded-md px-2 py-0.5 text-[12px] text-neutral-300 hover:bg-white/10 hover:text-white">Salir</button>
          <button onClick={() => setClave(true)} className="rounded-md px-2 py-0.5 text-[11px] text-neutral-400 hover:bg-white/10 hover:text-white">Contraseña</button>
        </div>
      </div>
    </aside>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      <div className="sticky top-0 hidden h-screen lg:block">{lateral}</div>
      <header className="flex items-center justify-between bg-lateral px-4 py-3 text-white lg:hidden">
        <span className="font-display font-extrabold">InstaReserve</span>
        <button onClick={() => setMenu(true)} className="rounded-md border border-white/20 px-3 py-1 text-sm">Menú</button>
      </header>
      {menu && (
        <div className="fixed inset-0 z-40 flex lg:hidden" onClick={() => setMenu(false)}>
          <div className="w-[260px]" onClick={(e) => e.stopPropagation()}>{lateral}</div>
          <div className="flex-1 bg-black/40" />
        </div>
      )}
      <main className={cx('min-w-0', completo ? 'h-[calc(100vh-52px)] lg:h-screen' : 'px-4 py-6 sm:px-8 sm:py-8')}>{children}</main>
      <CambiarClave abierto={clave} onCerrar={() => setClave(false)} />
    </div>
  );
}
