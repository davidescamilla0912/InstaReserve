'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useEvento, useNovedades } from '@/components/EventoContexto';
import { Boton, Campo, cx, Entrada, Selector, useAviso } from '@/components/ui';
import { ApiError, get, post } from '@/lib/api';
import { CANAL } from '@/lib/formato';

interface Msg { id: string; autor: 'contacto' | 'bot' | 'asesor'; texto: string; meta: { quickReplies?: string[] } | null }
const NOMBRES = ['Laura Gómez', 'Andrés Ruiz', 'Camila Torres', 'Mateo Castro', 'Valentina Ríos', 'Santiago Herrera', 'Isabella Vargas', 'Juan Pablo Ríos'];
const nuevoCliente = () => ({ id: Math.random().toString(36).slice(2, 10), nombre: NOMBRES[Math.floor(Math.random() * NOMBRES.length)] });
const CLAVE = 'ir-simulador';

/**
 * Simulador de cliente: escribe como si fueras alguien en Instagram/Facebook.
 * El mensaje recorre el mismo camino que uno real (reglas → bot → bandeja en tiempo real).
 */
export default function Simulador() {
  const { evento } = useEvento();
  const avisar = useAviso();
  const [canales, setCanales] = useState<Array<{ id: string; tipo: string; nombre: string }>>([]);
  const [canalId, setCanalId] = useState('');
  const [cliente, setCliente] = useState(nuevoCliente);
  const [mensajes, setMensajes] = useState<Msg[]>([]);
  const [convId, setConvId] = useState<string | null>(null);
  const [escribiendo, setEscribiendo] = useState(false);
  const [texto, setTexto] = useState('');
  const cuerpo = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const g = JSON.parse(sessionStorage.getItem(`${CLAVE}:${evento.id}`) ?? 'null');
      if (g?.id) setCliente(g);
    } catch { /* nada */ }
    void get<typeof canales>(`/eventos/${evento.id}/simulador/canales`).then((cs) => {
      setCanales(cs);
      setCanalId((c) => c || cs[0]?.id || '');
    });
  }, [evento.id]);

  useEffect(() => {
    try { sessionStorage.setItem(`${CLAVE}:${evento.id}`, JSON.stringify(cliente)); } catch { /* nada */ }
  }, [cliente, evento.id]);

  const cargar = useCallback(async () => {
    if (!canalId) return;
    const r = await get<{ conversacionId: string | null; mensajes: Msg[] }>(`/eventos/${evento.id}/simulador/conversacion?canalId=${canalId}&cliente=${cliente.id}`);
    setConvId(r.conversacionId);
    setMensajes(r.mensajes);
  }, [evento.id, canalId, cliente.id]);
  useEffect(() => void cargar(), [cargar]);

  useNovedades((e) => {
    if (!('conversacionId' in e) || (convId && e.conversacionId !== convId)) return;
    if (e.tipo === 'bot.escribiendo') setEscribiendo(e.activo);
    else void cargar();
  });

  useEffect(() => {
    if (cuerpo.current) cuerpo.current.scrollTop = cuerpo.current.scrollHeight;
  }, [mensajes, escribiendo]);

  async function enviar(t: string, e?: FormEvent) {
    e?.preventDefault();
    if (!t.trim() || !canalId) return;
    setTexto('');
    setMensajes((m) => [...m, { id: `tmp-${Date.now()}`, autor: 'contacto', texto: t, meta: null }]);
    try {
      const r = await post<{ conversacionId: string }>(`/eventos/${evento.id}/simulador/mensajes`, { canalId, externalUserId: cliente.id, nombre: cliente.nombre, texto: t });
      setConvId(r.conversacionId);
    } catch (err) {
      avisar((err as ApiError).message, true);
    }
  }

  const canal = canales.find((c) => c.id === canalId);
  const ultimo = mensajes[mensajes.length - 1];
  const ejemplos = evento.tipo === 'academia'
    ? ['Hola!', '¿Cuánto cuesta?', 'Quiero inscribirme', '¿Dan certificado?', 'Ya pagué y no me llega el acceso', 'Esto es una estafa', 'Quiero hablar con un asesor', '¿Tienen algo los domingos?']
    : ['Hola!', '¿Cuánto vale la entrada?', 'Quiero comprar 2', '¿Pueden entrar menores?', 'Me cobraron dos veces', 'Pésimo servicio, quiero poner una queja', 'Quiero hablar con un asesor', '¿Puedo llevar a mi perro?'];

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="max-w-xl">
        <h1 className="font-display text-3xl font-extrabold">Simulador de cliente</h1>
        <p className="mt-2 text-tenue">Escribe como si fueras un cliente en Instagram o Facebook. Cada mensaje entra por el mismo camino que uno real: reglas de la base de conocimiento, el bot (demo o tu N8N) y la bandeja en tiempo real.</p>
        <ol className="mt-4 list-decimal space-y-1 pl-5 text-[13.5px] text-tenue">
          <li>Abre la <Link className="font-semibold text-marca" href={`/e/${evento.id}/bandeja`} target="_blank">bandeja</Link> en otra pestaña.</li>
          <li>Escribe aquí: el mensaje y la respuesta del bot aparecen allá al instante.</li>
          <li>Pulsa <b>Tomar control</b> en la bandeja: el bot se calla y respondes tú.</li>
          <li>Prueba los ejemplos para disparar alertas (reclamo, pago, pedir asesor).</li>
        </ol>
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <Campo etiqueta="Canal simulado">
            <Selector value={canalId} onChange={(e) => setCanalId(e.target.value)}>
              {canales.length === 0 && <option value="">Sin canales simulados</option>}
              {canales.map((c) => <option key={c.id} value={c.id}>{CANAL[c.tipo]} · {c.nombre}</option>)}
            </Selector>
          </Campo>
          <Campo etiqueta="Escribes como">
            <div className="flex gap-2">
              <Entrada value={cliente.nombre} onChange={(e) => setCliente({ ...cliente, nombre: e.target.value })} />
              <Boton variante="fantasma" onClick={() => { setCliente(nuevoCliente()); setConvId(null); setMensajes([]); }}>Nuevo</Boton>
            </div>
          </Campo>
        </div>
        <div className="mt-5">
          <span className="text-[12.5px] font-semibold">Mensajes de ejemplo</span>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {ejemplos.map((x) => <button key={x} onClick={() => enviar(x)} className="rounded-lg bg-white px-3 py-1.5 text-[12.5px] font-medium shadow-sm hover:bg-marca-suave">{x}</button>)}
          </div>
        </div>
        {canales.length === 0 && <p className="mt-5 rounded-lg bg-amber-50 p-3 text-[13px] text-amber-800">Este evento no tiene canales simulados. El super-admin puede crear uno en Empresas → evento → Canales.</p>}
      </div>

      <div className="mx-auto flex h-[680px] w-full max-w-[380px] flex-col overflow-hidden rounded-[34px] border border-neutral-800 bg-black p-2.5 text-neutral-100 shadow-[0_0_0_6px_#18161c,0_30px_60px_-30px_rgba(0,0,0,.6)]">
        <div className="flex items-center gap-2.5 border-b border-neutral-800 px-2.5 pb-3 pt-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-full border border-neutral-700 bg-neutral-900 font-display font-extrabold">{evento.nombre[0]}</span>
          <div><strong className="block text-sm">{canal?.nombre ?? evento.nombre}</strong><small className="text-[11px] text-neutral-400">{canal ? CANAL[canal.tipo] : ''} · Suele responder al instante</small></div>
        </div>
        <div ref={cuerpo} className="flex flex-1 flex-col gap-1 overflow-y-auto px-1.5 py-3.5 barra-fina">
          {mensajes.length === 0 && <p className="m-auto max-w-[80%] text-center text-[11px] text-neutral-500">Escribe un mensaje para empezar la conversación.</p>}
          {mensajes.map((m) => (
            <div key={m.id} className={cx('aparecer max-w-[82%] whitespace-pre-wrap break-words rounded-[18px] px-3 py-2 text-[13.5px] leading-snug',
              m.autor === 'contacto' ? 'self-end bg-gradient-to-br from-[#c33be6] via-[#7b3cf6] to-[#3e6ff6] text-white' : m.autor === 'asesor' ? 'self-start bg-[#1f5d3f]' : 'self-start bg-neutral-800')}>
              {m.texto}
            </div>
          ))}
          {escribiendo && <div className="inline-flex gap-1 self-start rounded-[18px] bg-neutral-800 px-3 py-3"><i className="punto-escribiendo h-1.5 w-1.5 rounded-full bg-neutral-400" /><i className="punto-escribiendo h-1.5 w-1.5 rounded-full bg-neutral-400" /><i className="punto-escribiendo h-1.5 w-1.5 rounded-full bg-neutral-400" /></div>}
        </div>
        {ultimo?.autor === 'bot' && !!ultimo.meta?.quickReplies?.length && (
          <div className="flex gap-1.5 overflow-x-auto px-1 pb-2 sin-barra">
            {ultimo.meta.quickReplies.map((q) => <button key={q} onClick={() => enviar(q)} className="flex-none rounded-full border border-[#4c8dff] px-3 py-1.5 text-[13px] text-[#9dbdff] hover:bg-[#4c8dff] hover:text-white">{q}</button>)}
          </div>
        )}
        <form onSubmit={(e) => enviar(texto, e)} className="mx-0.5 mb-0.5 flex h-11 items-center gap-1.5 rounded-full border border-neutral-700 pl-4 pr-1.5">
          <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Mensaje…" className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white outline-none placeholder:text-neutral-500" aria-label="Mensaje" />
          <button type="submit" className="px-2 text-[13px] font-semibold text-[#4c8dff]">Enviar</button>
        </form>
      </div>
    </div>
  );
}
