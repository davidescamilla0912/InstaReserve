'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Fragment, KeyboardEvent, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEvento, useNovedades } from '@/components/EventoContexto';
import { Avatar, Boton, cx, Entrada, ErrorCarga, Estado, IconoCanal, Insignia, Medidor, Pestanas, Selector, Spinner, TipoAlerta, useAviso } from '@/components/ui';
import { ApiError, del, get, patch, post, put } from '@/lib/api';
import { dia, duracion, fechaHora, hace, hora } from '@/lib/formato';
import { useSesion } from '@/lib/sesion';
import type { ConvDetalle, ConvItem, EstadoConv, Mensaje } from '@/lib/tipos';

type Filtro = 'todas' | EstadoConv;
const MAX: Record<string, number> = { instagram: 1000, facebook: 2000 };

/* ====================================================================== lista */
function Lista({ seleccion, onElegir }: { seleccion: string | null; onElegir: (id: string) => void }) {
  const { evento, etiquetas } = useEvento();
  const { perfil } = useSesion();
  const [filtro, setFiltro] = useState<Filtro>('todas');
  const [q, setQ] = useState('');
  const [qDebounced, setQDebounced] = useState('');
  const [canal, setCanal] = useState('');
  const [etiqueta, setEtiqueta] = useState('');
  const [mias, setMias] = useState(false);
  const [datos, setDatos] = useState<{ items: ConvItem[]; siguienteCursor: string | null; conteos: Record<EstadoConv, number> } | null>(null);
  const [cargandoMas, setCargandoMas] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setQDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const consulta = useCallback((extra: Record<string, string | number> = {}) => {
    const p = new URLSearchParams();
    if (filtro !== 'todas') p.set('estado', filtro);
    if (qDebounced) p.set('q', qDebounced);
    if (canal) p.set('canalId', canal);
    if (etiqueta) p.set('etiquetaId', etiqueta);
    if (mias) p.set('mias', 'true');
    Object.entries(extra).forEach(([k, v]) => p.set(k, String(v)));
    return `/eventos/${evento.id}/conversaciones?${p}`;
  }, [evento.id, filtro, qDebounced, canal, etiqueta, mias]);

  const cantidad = useRef(30);
  const pedido = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const cargar = useCallback(async () => {
    // Solo se pinta la respuesta de la última petición (si cambian los filtros, las viejas se ignoran)
    const n = ++pedido.current;
    const r = await get<NonNullable<typeof datos>>(consulta({ limite: Math.min(100, Math.max(30, cantidad.current)) }));
    if (n === pedido.current) {
      setDatos(r);
      setError(null);
    }
  }, [consulta]);
  const cargarRef = useRef(cargar);
  cargarRef.current = cargar;

  useEffect(() => {
    cantidad.current = 30;
    setDatos(null);
    void cargar().catch((e: ApiError) => setError(e.message));
  }, [cargar]);

  // Agrupa ráfagas de novedades, pero nunca espera más de 1 s aunque el tráfico sea constante
  const temporizador = useRef<ReturnType<typeof setTimeout>>(undefined);
  const primeraPendiente = useRef(0);
  useNovedades((e) => {
    if (e.tipo === 'conversacion.actualizada' || e.tipo === 'mensaje.nuevo') {
      clearTimeout(temporizador.current);
      if (!primeraPendiente.current) primeraPendiente.current = Date.now();
      const espera = Date.now() - primeraPendiente.current > 1000 ? 0 : 250;
      temporizador.current = setTimeout(() => {
        primeraPendiente.current = 0;
        void cargarRef.current().catch(() => undefined);
      }, espera);
    }
  });

  async function cargarMas() {
    if (!datos?.siguienteCursor) return;
    setCargandoMas(true);
    try {
      const r = await get<NonNullable<typeof datos>>(consulta({ cursor: datos.siguienteCursor }));
      cantidad.current = datos.items.length + r.items.length;
      setDatos({ ...r, items: [...datos.items, ...r.items] });
    } finally {
      setCargandoMas(false);
    }
  }

  const c = datos?.conteos;
  const total = c ? c.bot + c.humano + c.pendiente + c.cerrada : 0;

  return (
    <section className="flex min-h-0 flex-col border-r border-linea bg-white">
      <div className="flex flex-col gap-2 border-b border-linea p-3">
        <Pestanas<Filtro> valor={filtro} onChange={setFiltro} opciones={[
          ['todas', <>Todas <b className="opacity-70">{total}</b></>],
          ['pendiente', <>Pendientes <b className="opacity-70">{c?.pendiente ?? 0}</b></>],
          ['humano', <>Humano <b className="opacity-70">{c?.humano ?? 0}</b></>],
          ['bot', <>Bot <b className="opacity-70">{c?.bot ?? 0}</b></>],
          ['cerrada', <>Cerradas <b className="opacity-70">{c?.cerrada ?? 0}</b></>],
        ]} />
        <Entrada className="h-9" aria-label="Buscar conversaciones" placeholder="Buscar nombre o mensaje…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="flex gap-2">
          <Selector className="h-9 text-[12.5px]" aria-label="Filtrar por canal" value={canal} onChange={(e) => setCanal(e.target.value)}>
            <option value="">Todos los canales</option>
            {evento.canales.map((x) => <option key={x.id} value={x.id}>{x.tipo === 'instagram' ? 'IG' : 'FB'} · {x.nombre}</option>)}
          </Selector>
          <Selector className="h-9 text-[12.5px]" aria-label="Filtrar por etiqueta" value={etiqueta} onChange={(e) => setEtiqueta(e.target.value)}>
            <option value="">Etiquetas</option>
            {etiquetas.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
          </Selector>
        </div>
        <label className="flex items-center gap-2 text-[12.5px] font-medium text-tenue">
          <input type="checkbox" checked={mias} onChange={(e) => setMias(e.target.checked)} /> Solo las que atiendo yo
        </label>
      </div>
      <ul className="flex-1 overflow-y-auto barra-fina">
        {error && !datos && <li className="m-3"><ErrorCarga mensaje={error} onReintentar={() => void cargar().catch((e: ApiError) => setError(e.message))} /></li>}
        {!datos && !error && <li className="p-6 text-center"><Spinner /></li>}
        {datos?.items.length === 0 && <li className="m-3 rounded-xl border border-dashed border-neutral-300 p-6 text-center text-[13px] text-tenue">Sin conversaciones con estos filtros</li>}
        {datos?.items.map((x) => {
          const espera = x.pendienteDesde && (x.estado === 'pendiente' || x.estado === 'humano') ? Date.now() - new Date(x.pendienteDesde).getTime() : null;
          const prefijo = x.ultimoMensaje?.autor === 'bot' ? '🤖 ' : x.ultimoMensaje?.autor === 'asesor' ? 'Equipo: ' : '';
          return (
            <li key={x.id}>
              <button onClick={() => onElegir(x.id)}
                className={cx('relative grid w-full grid-cols-[auto_1fr_auto] gap-2.5 border-b border-linea px-3 py-3 text-left transition hover:bg-neutral-50', seleccion === x.id && 'bg-marca-suave before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-marca')}>
                <Avatar nombre={x.contacto.nombre ?? x.contacto.username} semilla={x.contacto.id} tam={38}>
                  <IconoCanal tipo={x.canal.tipo} className="absolute -bottom-1 -right-1 border-2 border-white" />
                </Avatar>
                <div className="min-w-0">
                  <strong className="block truncate text-[13.5px]">{x.contacto.suprimido ? 'Contacto suprimido' : x.contacto.nombre ?? `@${x.contacto.username ?? 'cliente'}`}</strong>
                  <p className={cx('truncate text-[12.5px]', x.noLeidos ? 'font-semibold text-neutral-900' : 'text-tenue')}>{prefijo}{x.ultimoMensaje?.texto ?? ''}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <Estado estado={x.estado} />
                    {x.asignadoA && x.estado === 'humano' && <Insignia color="#148a50">{x.asignadoA.id === perfil?.id ? 'Tú' : x.asignadoA.nombre?.split(' ')[0]}</Insignia>}
                    {x.etiquetas.map((t) => <Insignia key={t.id} color={t.color}>{t.nombre}</Insignia>)}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1 text-[11.5px] text-neutral-400">
                  <span>{hace(x.ultimoMensajeAt)}</span>
                  {x.noLeidos > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-marca px-1.5 text-[11px] font-bold text-white">{x.noLeidos}</span>}
                  {espera !== null && <span className="font-bold text-pendiente" title="Esperando respuesta de una persona">⏳ {duracion(espera)}</span>}
                </div>
              </button>
            </li>
          );
        })}
        {datos?.siguienteCursor && (
          <li className="p-3 text-center"><Boton variante="suave" tam="sm" cargando={cargandoMas} onClick={cargarMas}>Cargar más</Boton></li>
        )}
      </ul>
    </section>
  );
}

/* ====================================================================== hilo */
function Burbuja({ m }: { m: Mensaje }) {
  if (m.autor === 'sistema') {
    const aviso = /descartada|límite|cuota|caído|apagado/i.test(m.texto);
    return <div className={cx('mx-auto my-2 max-w-[90%] rounded-full border px-3 py-1 text-center text-[11.5px]', aviso ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-linea bg-white text-tenue')}>{m.texto} · {hora(m.createdAt)}</div>;
  }
  const entrante = m.autor === 'contacto';
  const conf = m.meta?.confianza !== undefined ? Math.round(m.meta.confianza * 100) : null;
  const envio = m.estadoEnvio === 'pendiente' ? '⏳ enviando' : m.estadoEnvio === 'fallido' ? '⚠ no enviado' : m.estadoEnvio === 'enviado' ? '✓' : '';
  return (
    <div className={cx('aparecer flex max-w-[75%] flex-col', entrante ? 'self-start' : 'self-end items-end')}>
      <div className={cx('whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-[13.5px] leading-relaxed',
        entrante ? 'rounded-bl-md border border-linea bg-white' : m.autor === 'bot' ? 'rounded-br-md bg-bot text-white' : 'rounded-br-md bg-humano text-white')}>
        {m.texto}
      </div>
      {!!m.meta?.quickReplies?.length && (
        <div className="mt-1 flex flex-wrap justify-end gap-1">
          {m.meta.quickReplies.map((q) => <span key={q} className="rounded-full border border-bot bg-white px-2 py-0.5 text-[11.5px] text-bot">{q}</span>)}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5 px-1 pb-2 pt-1 text-[11px] text-neutral-400">
        {m.autor === 'bot' && <b className="font-semibold text-tenue">🤖 Bot</b>}
        {m.autor === 'asesor' && <b className="font-semibold text-tenue">👤 {m.usuario?.nombre ?? 'Asesor'}</b>}
        {m.meta?.intencion && <span>{m.meta.intencion}</span>}
        {conf !== null && <span className={conf < 50 ? 'font-bold text-pendiente' : ''}>confianza {conf} %</span>}
        {m.meta?.kbVersion ? <span>KB v{m.meta.kbVersion}</span> : null}
        {m.meta?.tag && <span>{m.meta.tag}</span>}
        <span>{hora(m.createdAt)}</span>
        {!entrante && <span className={m.estadoEnvio === 'fallido' ? 'font-bold text-peligro' : ''} title={m.meta?.errorEnvio}>{envio}</span>}
      </div>
    </div>
  );
}

function Hilo({ id, onDetalles }: { id: string; onDetalles: () => void }) {
  const { evento } = useEvento();
  const { perfil } = useSesion();
  const avisar = useAviso();
  const [conv, setConv] = useState<ConvDetalle | null>(null);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [anterior, setAnterior] = useState<string | null>(null);
  const [escribiendo, setEscribiendo] = useState(false);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [accion, setAccion] = useState<string | null>(null);
  const cuerpo = useRef<HTMLDivElement>(null);
  const pegado = useRef(true);
  const cursorFijado = useRef(false);
  const recarga = useRef<ReturnType<typeof setTimeout>>(undefined);
  const base = `/eventos/${evento.id}/conversaciones/${id}`;

  const cargar = useCallback(async () => {
    const [d, m] = await Promise.all([get<ConvDetalle>(base), get<{ items: Mensaje[]; anteriorCursor: string | null }>(`${base}/mensajes?limite=50`)]);
    setConv(d);
    setMensajes((prev) => {
      // Conserva los mensajes antiguos ya cargados con "ver anteriores"
      const nuevos = new Set(m.items.map((x) => x.id));
      const viejos = prev.filter((x) => !nuevos.has(x.id) && m.items.length && new Date(x.createdAt) < new Date(m.items[0].createdAt));
      return [...viejos, ...m.items];
    });
    // El cursor de "ver anteriores" se fija una sola vez; después lo mueve solo verAnteriores
    if (!cursorFijado.current) {
      cursorFijado.current = true;
      setAnterior(m.anteriorCursor);
    }
    if (d.noLeidos) void post(`${base}/leido`).catch(() => undefined);
  }, [base]);

  useEffect(() => {
    setConv(null);
    setMensajes([]);
    setAnterior(null);
    setEscribiendo(false);
    pegado.current = true;
    void cargar().catch((e: ApiError) => avisar(e.message, true));
  }, [cargar, avisar]);

  useNovedades((e) => {
    if ('conversacionId' in e && e.conversacionId === id) {
      if (e.tipo === 'bot.escribiendo') setEscribiendo(e.activo);
      else {
        clearTimeout(recarga.current);
        recarga.current = setTimeout(() => void cargar().catch(() => undefined), 150);
      }
    }
  });

  useEffect(() => {
    if (pegado.current && cuerpo.current) cuerpo.current.scrollTop = cuerpo.current.scrollHeight;
  }, [mensajes, escribiendo]);

  async function verAnteriores() {
    if (!anterior) return;
    const r = await get<{ items: Mensaje[]; anteriorCursor: string | null }>(`${base}/mensajes?limite=50&antesDe=${anterior}`);
    pegado.current = false;
    const el = cuerpo.current;
    const alto = el?.scrollHeight ?? 0;
    setMensajes((m) => {
      const ids = new Set(m.map((x) => x.id));
      return [...r.items.filter((x) => !ids.has(x.id)), ...m];
    });
    setAnterior(r.anteriorCursor);
    // Conserva la posición de lectura al agregar mensajes arriba
    requestAnimationFrame(() => { if (el) el.scrollTop += el.scrollHeight - alto; });
  }

  async function hacer(nombre: string, ruta: string, ok: string) {
    setAccion(nombre);
    try {
      await post(`${base}/${ruta}`);
      avisar(ok);
      await cargar();
    } catch (e) {
      avisar((e as ApiError).message, true);
    } finally {
      setAccion(null);
    }
  }

  async function enviar(e?: FormEvent) {
    e?.preventDefault();
    const t = texto.trim();
    if (!t || enviando) return;
    setEnviando(true);
    try {
      await post(`${base}/mensajes`, { texto: t });
      setTexto('');
      pegado.current = true;
      await cargar();
    } catch (err) {
      avisar((err as ApiError).message, true);
    } finally {
      setEnviando(false);
    }
  }

  const teclas = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void enviar();
    }
  };

  if (!conv) return <div className="flex flex-1 items-center justify-center bg-fondo"><Spinner /></div>;

  const mio = conv.estado === 'humano' && conv.asignadoA?.id === perfil?.id;
  const max = MAX[conv.canal.tipo] ?? 2000;
  const bloqueo = conv.contacto.suprimido ? 'Los datos de este contacto fueron suprimidos (Ley 1581).' : conv.ventana.estado === 'cerrada' ? 'Pasaron más de 7 días desde el último mensaje del cliente: Meta no permite escribirle hasta que vuelva a hablar.' : null;
  const banner: Record<EstadoConv, [string, string]> = {
    bot: ['bg-bot-suave text-[#4a25b8]', '🤖 El bot atiende este chat. Si escribes, tomas el control y el bot queda en silencio.'],
    pendiente: ['bg-pendiente-suave text-[#7d4000]', `⏳ Esperando a una persona${conv.pendienteDesde ? ` desde hace ${duracion(Date.now() - new Date(conv.pendienteDesde).getTime())}` : ''}. El bot ya no responde aquí.`],
    humano: ['bg-humano-suave text-[#0d6139]', `👤 ${mio ? 'Tú atiendes' : `${conv.asignadoA?.nombre ?? 'Un asesor'} atiende`} este chat · el bot está en silencio.`],
    cerrada: ['bg-cerrada-suave text-tenue', 'Conversación cerrada. Si el cliente escribe de nuevo, se reabre con el bot.'],
  };
  let ultimoDia = '';

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-fondo">
      <header className="flex flex-wrap items-center gap-3 border-b border-linea bg-white px-4 py-3">
        <Avatar nombre={conv.contacto.nombre ?? conv.contacto.username} semilla={conv.contacto.id} tam={40} />
        <div className="min-w-[150px] flex-1">
          <strong className="block text-[15px]">{conv.contacto.nombre ?? `@${conv.contacto.username ?? 'cliente'}`}</strong>
          <span className="flex flex-wrap items-center gap-1.5 text-xs text-tenue">
            <IconoCanal tipo={conv.canal.tipo} />{conv.contacto.username ? `@${conv.contacto.username} · ` : ''}{conv.canal.nombre} · <Estado estado={conv.estado} />
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {(conv.estado === 'bot' || conv.estado === 'pendiente' || (conv.estado === 'humano' && !mio)) && (
            <Boton tam="sm" variante="humano" cargando={accion === 'tomar'} onClick={() => hacer('tomar', 'tomar-control', 'Tomaste el control: el bot no responderá en este chat')}>Tomar control</Boton>
          )}
          {conv.estado !== 'bot' && (
            <Boton tam="sm" variante="bot" cargando={accion === 'devolver'} onClick={() => hacer('devolver', 'devolver-bot', 'La conversación volvió al bot')}>{conv.estado === 'cerrada' ? 'Reabrir con el bot' : 'Devolver al bot'}</Boton>
          )}
          {conv.estado !== 'cerrada' && <Boton tam="sm" variante="fantasma" cargando={accion === 'cerrar'} onClick={() => hacer('cerrar', 'cerrar', 'Conversación cerrada')}>Cerrar</Boton>}
          <Boton tam="sm" variante="fantasma" className="xl:hidden" onClick={onDetalles}>Detalles</Boton>
        </div>
      </header>
      <div className={cx('px-4 py-2 text-[12.5px]', banner[conv.estado][0])}>{banner[conv.estado][1]}</div>

      <div ref={cuerpo} onScroll={(e) => { const el = e.currentTarget; pegado.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}
        className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-5 py-4 barra-fina">
        {anterior && <button onClick={verAnteriores} className="mx-auto mb-2 rounded-full bg-white px-3 py-1 text-xs font-semibold text-marca shadow-sm">Ver mensajes anteriores</button>}
        {mensajes.map((m) => {
          const d = dia(m.createdAt);
          const sep = d !== ultimoDia;
          ultimoDia = d;
          return (
            <Fragment key={m.id}>
              {sep && <div className="mx-auto mb-1 mt-3 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">{d}</div>}
              <Burbuja m={m} />
            </Fragment>
          );
        })}
        {escribiendo && conv.estado === 'bot' && (
          <div className="mt-1 inline-flex items-center gap-1 self-end rounded-xl bg-bot-suave px-3 py-2 text-[11.5px] font-semibold text-bot">
            <i className="punto-escribiendo h-1.5 w-1.5 rounded-full bg-bot" /><i className="punto-escribiendo h-1.5 w-1.5 rounded-full bg-bot" /><i className="punto-escribiendo h-1.5 w-1.5 rounded-full bg-bot" /> El bot está respondiendo…
          </div>
        )}
      </div>

      <form onSubmit={enviar} className="flex flex-col gap-1.5 border-t border-linea bg-white px-4 py-3">
        {bloqueo ? (
          <p className="rounded-lg bg-fondo px-3 py-2 text-[12.5px] text-tenue">{bloqueo}</p>
        ) : (
          <>
            <div className="flex items-end gap-2">
              <textarea value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={teclas} rows={1} maxLength={max}
                placeholder={mio ? 'Escribe tu respuesta…' : 'Escribir aquí toma el control del chat…'}
                className="max-h-36 min-h-[42px] flex-1 resize-none rounded-lg border border-neutral-300 px-3 py-2.5 text-sm outline-none focus:border-marca focus:ring-4 focus:ring-marca-suave" />
              <Boton type="submit" cargando={enviando} disabled={!texto.trim()}>Enviar</Boton>
            </div>
            <div className="flex flex-wrap justify-between gap-2 text-[11.5px] text-tenue">
              <span>Enter envía · Shift+Enter salto de línea · {texto.length}/{max}</span>
              <span>{conv.ventana.estado === 'abierta' ? `Ventana de Meta abierta hasta ${hora(conv.ventana.abiertaHasta!)}` : 'Fuera de 24 h: se enviará con la etiqueta HUMAN_AGENT (hasta 7 días)'}</span>
            </div>
          </>
        )}
      </form>
    </section>
  );
}

/* ====================================================================== contexto del contacto */
function PanelContacto({ id, abierto, onCerrar }: { id: string; abierto: boolean; onCerrar: () => void }) {
  const { evento, etiquetas, esAdmin } = useEvento();
  const { perfil } = useSesion();
  const avisar = useAviso();
  const [conv, setConv] = useState<ConvDetalle | null>(null);
  const [editando, setEditando] = useState(false);
  const [form, setForm] = useState({ nombre: '', email: '', telefono: '' });
  const base = `/eventos/${evento.id}/conversaciones/${id}`;

  const cargar = useCallback(async () => setConv(await get<ConvDetalle>(base)), [base]);
  useEffect(() => {
    setConv(null);
    setEditando(false);
    void cargar().catch(() => undefined);
  }, [cargar]);
  useNovedades((e) => {
    const deEsta = 'conversacionId' in e && e.conversacionId === id && (e.tipo === 'conversacion.actualizada' || e.tipo === 'alerta.nueva');
    if (deEsta || e.tipo === 'alertas.actualizadas') void cargar().catch(() => undefined);
  });

  const accion = async (f: () => Promise<unknown>, ok?: string) => {
    try {
      await f();
      if (ok) avisar(ok);
      await cargar();
    } catch (e) {
      avisar((e as ApiError).message, true);
    }
  };

  const ultimoBot = useMemo(() => conv?.ultimoMensaje, [conv]);
  if (!conv) return <aside className={cx('border-l border-linea bg-white p-4', abierto ? 'fixed inset-y-0 right-0 z-30 w-[320px] shadow-2xl' : 'hidden xl:block')}><Spinner /></aside>;
  const interes = conv.memoria?.productoInteres as string | undefined;

  async function exportar() {
    const datos = await get(`/eventos/${evento.id}/contactos/${conv!.contacto.id}/exportar`);
    const url = URL.createObjectURL(new Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `datos-contacto-${conv!.contacto.id}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  return (
    <aside className={cx('flex-col gap-5 overflow-y-auto border-l border-linea bg-white p-4 barra-fina', abierto ? 'fixed inset-y-0 right-0 z-30 flex w-[320px] shadow-2xl' : 'hidden xl:flex')}>
      <div className="flex items-center gap-2.5">
        <Avatar nombre={conv.contacto.nombre ?? conv.contacto.username} semilla={conv.contacto.id} tam={44} />
        <div className="min-w-0 flex-1">
          <strong className="block truncate">{conv.contacto.suprimido ? 'Contacto suprimido' : conv.contacto.nombre ?? 'Sin nombre'}</strong>
          <span className="text-xs text-tenue">{conv.contacto.username ? `@${conv.contacto.username}` : conv.canal.nombre}</span>
        </div>
        <button className="xl:hidden" onClick={onCerrar} aria-label="Cerrar">✕</button>
      </div>

      <Bloque titulo="Pipeline">
        <Selector className="h-9" value={conv.etapa?.id ?? ''} onChange={(e) => accion(() => patch(base, { etapaId: e.target.value }), 'Etapa actualizada')}>
          {!conv.etapa && <option value="" disabled>Sin etapa</option>}
          {evento.etapas.map((e) => <option key={e.id} value={e.id}>{e.nombre}{e.esConversion ? ' ✓' : ''}</option>)}
        </Selector>
      </Bloque>

      <Bloque titulo="Etiquetas">
        <div className="flex flex-wrap gap-1.5">
          {etiquetas.map((t) => {
            const puesta = conv.etiquetas.some((x) => x.id === t.id);
            return (
              <button key={t.id} onClick={() => accion(() => (puesta ? del(`${base}/etiquetas/${t.id}`) : put(`${base}/etiquetas/${t.id}`, {})))}
                className={cx('rounded-md border px-2 py-0.5 text-[11.5px] font-semibold transition', puesta ? 'border-transparent' : 'border-dashed border-neutral-300 opacity-60 hover:opacity-100')}
                style={{ color: t.color, background: puesta ? `${t.color}1f` : undefined }}>
                {t.nombre}
              </button>
            );
          })}
        </div>
      </Bloque>

      <Bloque titulo="Asignación">
        <div className="flex items-center justify-between gap-2 text-[13px]">
          <span>{conv.asignadoA ? (conv.asignadoA.id === perfil?.id ? 'Tú' : conv.asignadoA.nombre) : 'Sin asignar'}</span>
          {conv.asignadoA?.id === perfil?.id
            ? <Boton tam="sm" variante="suave" onClick={() => accion(() => patch(base, { asignadoAId: null }), 'Te quitaste de la conversación')}>Quitarme</Boton>
            : <Boton tam="sm" variante="suave" onClick={() => accion(() => patch(base, { asignadoAId: perfil!.id }), 'Te asignaste la conversación')}>Asignarme</Boton>}
        </div>
      </Bloque>

      <Bloque titulo="Límite de mensajes del bot">
        <Medidor valor={conv.limite.usados} maximo={conv.limite.maximo} etiqueta="Respuestas usadas" />
        <p className="mt-1.5 text-xs text-tenue">Al llegar al límite, la conversación pasa a pendiente.</p>
      </Bloque>

      <Bloque titulo="Lo que entendió el bot">
        <div className="rounded-lg bg-fondo p-2.5 text-xs text-tenue">
          {ultimoBot ? <>Último mensaje: <b className="text-neutral-900">{ultimoBot.autor}</b> · {hace(ultimoBot.createdAt)}<br /></> : null}
          {interes ? <>Interés: <b className="text-neutral-900">{interes}</b><br /></> : null}
          {conv.memoria?.esperando ? <>Esperando: <b className="text-neutral-900">{String(conv.memoria.esperando)}</b><br /></> : null}
          Base de conocimiento: <b className="text-neutral-900">v{evento.kbVersionActiva}</b>
        </div>
      </Bloque>

      <Bloque titulo={`Alertas (${conv.alertas.filter((a) => a.estado === 'abierta').length} abiertas)`}>
        <div className="flex flex-col gap-1.5">
          {conv.alertas.length === 0 && <span className="text-xs text-tenue">Sin alertas</span>}
          {conv.alertas.map((a) => (
            <div key={a.id} className={cx('flex flex-col gap-1.5 rounded-lg border border-linea p-2.5 text-[12.5px]', a.estado !== 'abierta' && 'opacity-55')}>
              <div className="flex items-center justify-between"><TipoAlerta tipo={a.tipo} /><span className="text-[11px] text-tenue">{hace(a.createdAt)}</span></div>
              <span>{a.detalle}</span>
              {a.estado === 'abierta' && <Boton tam="sm" variante="fantasma" onClick={() => accion(() => post(`/eventos/${evento.id}/alertas/${a.id}/atender`), 'Alerta atendida')}>Marcar atendida</Boton>}
            </div>
          ))}
        </div>
      </Bloque>

      <Bloque titulo="Contacto" accion={!conv.contacto.suprimido && !editando && <button className="text-xs font-semibold text-marca" onClick={() => { setForm({ nombre: conv.contacto.nombre ?? '', email: conv.contacto.email ?? '', telefono: conv.contacto.telefono ?? '' }); setEditando(true); }}>Editar</button>}>
        {editando ? (
          <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void accion(async () => { await patch(`/eventos/${evento.id}/contactos/${conv.contacto.id}`, form); setEditando(false); }, 'Contacto actualizado'); }}>
            <Entrada className="h-9" placeholder="Nombre" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} />
            <Entrada className="h-9" type="email" placeholder="Correo" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <Entrada className="h-9" placeholder="Teléfono" value={form.telefono} onChange={(e) => setForm({ ...form, telefono: e.target.value })} />
            <div className="flex gap-2"><Boton tam="sm" type="submit">Guardar</Boton><Boton tam="sm" variante="suave" type="button" onClick={() => setEditando(false)}>Cancelar</Boton></div>
          </form>
        ) : (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12.5px]">
            <dt className="text-tenue">Correo</dt><dd className="break-all text-right">{conv.contacto.email ?? '—'}</dd>
            <dt className="text-tenue">Teléfono</dt><dd className="text-right">{conv.contacto.telefono ?? '—'}</dd>
            <dt className="text-tenue">Primer contacto</dt><dd className="text-right">{fechaHora(conv.contacto.createdAt)}</dd>
          </dl>
        )}
      </Bloque>

      {esAdmin && !conv.contacto.suprimido && (
        <Bloque titulo="Datos personales · Ley 1581">
          <div className="flex flex-wrap gap-2">
            <Boton tam="sm" variante="fantasma" onClick={() => accion(exportar, 'Descargando los datos del contacto')}>Exportar datos</Boton>
            <Boton tam="sm" variante="peligro" onClick={() => {
              if (window.confirm('Se borrarán el nombre, correo, teléfono y el texto de todos los mensajes de esta persona. No se puede deshacer. ¿Continuar?')) {
                void accion(() => post(`/eventos/${evento.id}/contactos/${conv.contacto.id}/suprimir`), 'Datos suprimidos');
              }
            }}>Suprimir datos</Boton>
          </div>
        </Bloque>
      )}
    </aside>
  );
}

function Bloque({ titulo, accion, children }: { titulo: string; accion?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between"><h3 className="text-[11.5px] font-semibold uppercase tracking-wider text-tenue">{titulo}</h3>{accion}</div>
      {children}
    </div>
  );
}

/* ====================================================================== página */
function Bandeja() {
  const { evento, esAdmin } = useEvento();
  const router = useRouter();
  const ruta = usePathname();
  const seleccion = useSearchParams().get('c');
  const [detalles, setDetalles] = useState(false);

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-linea bg-white px-5 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-[12px] text-tenue">{evento.empresa.nombre} · {evento.nombre}</div>
          <h1 className="font-display text-lg font-bold">Bandeja unificada</h1>
        </div>
        {esAdmin && <Boton tam="sm" variante="fantasma" onClick={() => router.push(`/e/${evento.id}/simulador`)}>Probar con el simulador</Boton>}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)_300px]">
        <div className={cx('min-h-0', seleccion ? 'hidden md:flex md:flex-col' : 'flex flex-col')}>
          <Lista seleccion={seleccion} onElegir={(id) => router.replace(`${ruta}?c=${id}`)} />
        </div>
        {seleccion ? (
          <>
            <div className="flex min-h-0 flex-col">
              <button className="border-b border-linea bg-white px-4 py-2 text-left text-sm text-marca md:hidden" onClick={() => router.replace(ruta)}>← Conversaciones</button>
              <Hilo key={seleccion} id={seleccion} onDetalles={() => setDetalles(true)} />
            </div>
            <PanelContacto key={seleccion} id={seleccion} abierto={detalles} onCerrar={() => setDetalles(false)} />
          </>
        ) : (
          <div className="hidden items-center justify-center bg-fondo p-8 text-center text-tenue md:flex xl:col-span-2">
            <div>
              <strong className="block text-base text-neutral-900">Elige una conversación</strong>
              Los mensajes de Instagram y Facebook llegan aquí en tiempo real.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function Pagina() {
  return <Suspense><Bandeja /></Suspense>;
}
