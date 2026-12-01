'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Boton, Campo, Encabezado, Entrada, IconoCanal, Medidor, Modal, Pestanas, Selector, Spinner, Tabla, Tarjeta, useAviso } from '@/components/ui';
import { ApiError, del, get, patch, post } from '@/lib/api';
import { CANAL } from '@/lib/formato';
import { useSesion } from '@/lib/sesion';
import type { EventoDetalle } from '@/lib/tipos';

interface Canal { id: string; tipo: string; nombre: string; externalId: string; estado: 'conectado' | 'desconectado'; simulado: boolean; tieneToken: boolean }
interface Consumo { eventoId: string; consumoMes: number; cuotaMes: number }

export default function EventoAdmin() {
  const { eventoId } = useParams<{ eventoId: string }>();
  const router = useRouter();
  const avisar = useAviso();
  const { recargar } = useSesion();
  const [tab, setTab] = useState<'general' | 'canales'>('general');
  const [ev, setEv] = useState<EventoDetalle | null>(null);
  const [canales, setCanales] = useState<Canal[]>([]);
  const [consumo, setConsumo] = useState<Consumo | null>(null);
  const [form, setForm] = useState({ nombre: '', estado: 'borrador', limiteMsgsConversacion: 20, cuotaMsgsMes: 3000 });
  const [modal, setModal] = useState<'real' | 'simulado' | null>(null);
  const [nuevo, setNuevo] = useState({ tipo: 'instagram', nombre: '', externalId: '', token: '' });
  const [token, setToken] = useState<{ canal: Canal; valor: string } | null>(null);

  const cargar = useCallback(async () => {
    const [e, c, cs] = await Promise.all([get<EventoDetalle>(`/eventos/${eventoId}`), get<Canal[]>(`/admin/eventos/${eventoId}/canales`), get<Consumo[]>('/admin/consumo')]);
    setEv(e);
    setCanales(c);
    setConsumo(cs.find((x) => x.eventoId === eventoId) ?? null);
    setForm({ nombre: e.nombre, estado: e.estado, limiteMsgsConversacion: e.limiteMsgsConversacion, cuotaMsgsMes: e.cuotaMsgsMes });
  }, [eventoId]);
  useEffect(() => void cargar().catch((e: ApiError) => avisar(e.message, true)), [cargar, avisar]);

  const hacer = async (f: () => Promise<unknown>, ok: string) => {
    try {
      await f();
      avisar(ok);
      await cargar();
      return true;
    } catch (e) {
      avisar((e as ApiError).message, true);
      return false;
    }
  };

  const [enviando, setEnviando] = useState(false);
  async function crearCanal(e: FormEvent) {
    e.preventDefault();
    if (enviando) return;
    setEnviando(true);
    const body = modal === 'simulado' ? { tipo: nuevo.tipo, nombre: nuevo.nombre, simulado: true } : { tipo: nuevo.tipo, nombre: nuevo.nombre, externalId: nuevo.externalId, token: nuevo.token };
    if (await hacer(() => post(`/admin/eventos/${eventoId}/canales`, body), 'Canal conectado')) {
      setModal(null);
      setNuevo({ tipo: 'instagram', nombre: '', externalId: '', token: '' });
    }
    setEnviando(false);
  }

  if (!ev) return <Spinner />;

  return (
    <>
      <Encabezado titulo={ev.nombre}
        migas={<><Link href="/admin" className="hover:underline">Empresas</Link> / <Link href={`/admin/empresas/${ev.empresaId}`} className="hover:underline">{ev.empresa.nombre}</Link> / {ev.nombre}</>}
        descripcion={<>{ev.tipo === 'academia' ? 'Academia' : 'Evento'} · <code className="rounded bg-white px-1.5 text-xs">evento_id = {ev.id}</code></>}
        acciones={<>
          <Link href={`/e/${ev.id}/conocimiento`} className="inline-flex h-10 items-center rounded-lg border border-linea bg-white px-4 text-[13.5px] font-semibold hover:border-neutral-400">Base de conocimiento</Link>
          <Link href={`/e/${ev.id}/bandeja`} className="inline-flex h-10 items-center rounded-lg bg-neutral-900 px-4 text-[13.5px] font-semibold text-white">Abrir panel del cliente →</Link>
        </>} />
      <div className="mb-5"><Pestanas valor={tab} onChange={setTab} opciones={[['general', 'General y límites'], ['canales', `Canales (${canales.length})`]]} /></div>

      {tab === 'general' && (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <Tarjeta titulo="Datos y límites" descripcion="El límite por conversación evita que un solo cliente consuma la cuota; la cuota mensual es lo que se factura.">
            <form className="grid gap-3 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void hacer(async () => { await patch(`/admin/eventos/${eventoId}`, form); await recargar(); }, 'Evento guardado'); }}>
              <Campo etiqueta="Nombre"><Entrada required value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} /></Campo>
              <Campo etiqueta="Estado" ayuda="Si no está activo, el bot no responde y los mensajes quedan pendientes.">
                <Selector value={form.estado} onChange={(e) => setForm({ ...form, estado: e.target.value })}><option value="activo">activo</option><option value="borrador">borrador</option><option value="pausado">pausado</option></Selector>
              </Campo>
              <Campo etiqueta="Respuestas del bot por conversación" ayuda="Al llegar, la conversación pasa a pendiente con una alerta."><Entrada type="number" min={1} max={500} value={form.limiteMsgsConversacion} onChange={(e) => setForm({ ...form, limiteMsgsConversacion: Number(e.target.value) })} /></Campo>
              <Campo etiqueta="Cuota mensual de respuestas del bot" ayuda="Al agotarse, todo lo nuevo pasa a pendiente."><Entrada type="number" min={1} value={form.cuotaMsgsMes} onChange={(e) => setForm({ ...form, cuotaMsgsMes: Number(e.target.value) })} /></Campo>
              {consumo && <div className="md:col-span-2"><Medidor valor={consumo.consumoMes} maximo={consumo.cuotaMes} etiqueta="Consumo de este mes" /></div>}
              <div className="flex justify-between md:col-span-2">
                <Boton type="button" variante="peligro" onClick={() => window.confirm('Se eliminarán el evento, sus canales y todas sus conversaciones. No se puede deshacer. ¿Continuar?') && hacer(async () => { await del(`/admin/eventos/${eventoId}`); await recargar(); }, 'Evento eliminado').then((ok) => ok && router.push(`/admin/empresas/${ev.empresaId}`))}>Eliminar evento</Boton>
                <Boton type="submit">Guardar</Boton>
              </div>
            </form>
          </Tarjeta>
          <Tarjeta titulo="Pipeline">
            <ol className="flex flex-col gap-1.5 text-[13px]">{ev.etapas.map((e) => <li key={e.id} className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-full" style={{ background: e.color }} />{e.nombre}{e.esConversion && <span className="text-xs font-semibold text-humano">conversión</span>}</li>)}</ol>
          </Tarjeta>
        </div>
      )}

      {tab === 'canales' && (
        <>
          <div className="mb-4 rounded-xl bg-blue-50 p-3.5 text-[13px] text-blue-900">
            Cada canal (página de Facebook o cuenta de Instagram) apunta a este evento: los mensajes que llegan por él caen en este panel.
            Los <b>simulados</b> sirven para probar sin Meta. Para uno <b>real</b> necesitas el ID de la página/cuenta y su token de acceso (ver <Link href="/admin/integracion" className="font-semibold underline">Integración</Link>).
          </div>
          <div className="mb-3 flex gap-2">
            <Boton variante="marca" onClick={() => { setNuevo({ ...nuevo, nombre: '' }); setModal('real'); }}>+ Conectar canal real</Boton>
            <Boton variante="fantasma" onClick={() => { setNuevo({ ...nuevo, nombre: 'Simulador' }); setModal('simulado'); }}>+ Canal simulado</Boton>
          </div>
          <Tabla columnas={['Canal', 'Cuenta', 'ID en Meta', 'Tipo', 'Estado', '']}>
            {canales.length === 0 && <tr><td colSpan={6} className="text-tenue">Sin canales</td></tr>}
            {canales.map((c) => (
              <tr key={c.id}>
                <td><span className="flex items-center gap-2"><IconoCanal tipo={c.tipo} />{CANAL[c.tipo]}</span></td>
                <td className="font-semibold">{c.nombre}</td>
                <td className="font-mono text-xs">{c.simulado ? '—' : c.externalId}</td>
                <td>{c.simulado ? 'Simulado' : c.tieneToken ? 'Real · token guardado' : 'Real · sin token'}</td>
                <td><span className={c.estado === 'conectado' ? 'font-semibold text-humano' : 'font-semibold text-pendiente'}>{c.estado}</span></td>
                <td className="whitespace-nowrap text-right">
                  {!c.simulado && <Boton tam="sm" variante="fantasma" onClick={() => setToken({ canal: c, valor: '' })}>Renovar token</Boton>}{' '}
                  <Boton tam="sm" variante="fantasma" onClick={() => hacer(() => patch(`/admin/canales/${c.id}`, { estado: c.estado === 'conectado' ? 'desconectado' : 'conectado' }), c.estado === 'conectado' ? 'Canal desconectado' : 'Canal conectado')}>{c.estado === 'conectado' ? 'Desconectar' : 'Conectar'}</Boton>{' '}
                  <Boton tam="sm" variante="peligro" onClick={() => window.confirm('¿Eliminar este canal?') && hacer(() => del(`/admin/canales/${c.id}`), 'Canal eliminado')}>Eliminar</Boton>
                </td>
              </tr>
            ))}
          </Tabla>
        </>
      )}

      <Modal abierto={!!modal} titulo={modal === 'simulado' ? 'Canal simulado' : 'Conectar canal real'} onCerrar={() => setModal(null)}>
        <form onSubmit={crearCanal} className="flex flex-col gap-3">
          <Campo etiqueta="Tipo"><Selector value={nuevo.tipo} onChange={(e) => setNuevo({ ...nuevo, tipo: e.target.value })}><option value="instagram">Instagram</option><option value="facebook">Facebook Messenger</option><option value="whatsapp" disabled>WhatsApp (próximamente)</option></Selector></Campo>
          <Campo etiqueta="Nombre"><Entrada required minLength={2} value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} placeholder="@cuenta o nombre de la página" /></Campo>
          {modal === 'real' && (
            <>
              <Campo etiqueta={nuevo.tipo === 'instagram' ? 'ID de la cuenta profesional de Instagram' : 'ID de la página de Facebook'} ayuda="Lo ves en Meta Business Suite o en el explorador de la Graph API.">
                <Entrada required value={nuevo.externalId} onChange={(e) => setNuevo({ ...nuevo, externalId: e.target.value })} />
              </Campo>
              <Campo etiqueta="Token de acceso de la página" ayuda="Se guarda cifrado y nunca se vuelve a mostrar. Usa un token de larga duración.">
                <Entrada required type="password" minLength={20} value={nuevo.token} onChange={(e) => setNuevo({ ...nuevo, token: e.target.value })} />
              </Campo>
            </>
          )}
          <div className="mt-2 flex justify-end gap-2"><Boton type="button" variante="fantasma" onClick={() => setModal(null)}>Cancelar</Boton><Boton type="submit" variante="marca" cargando={enviando}>Conectar</Boton></div>
        </form>
      </Modal>

      <Modal abierto={!!token} titulo="Renovar token" onCerrar={() => setToken(null)}>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void hacer(() => patch(`/admin/canales/${token!.canal.id}`, { token: token!.valor }), 'Token actualizado').then((ok) => ok && setToken(null)); }}>
          <Campo etiqueta={`Nuevo token para ${token?.canal.nombre}`}><Entrada required type="password" minLength={20} value={token?.valor ?? ''} onChange={(e) => setToken(token && { ...token, valor: e.target.value })} /></Campo>
          <div className="flex justify-end gap-2"><Boton type="button" variante="fantasma" onClick={() => setToken(null)}>Cancelar</Boton><Boton type="submit">Guardar</Boton></div>
        </form>
      </Modal>
    </>
  );
}
