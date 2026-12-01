'use client';

import Link from 'next/link';
import { DragEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useEvento, useNovedades } from '@/components/EventoContexto';
import { cx, Encabezado, ErrorCarga, Estado, IconoCanal, Insignia, Spinner, useAviso } from '@/components/ui';
import { ApiError, get, patch } from '@/lib/api';
import { hace } from '@/lib/formato';
import type { ConvItem } from '@/lib/tipos';

/** Pipeline de leads: arrastra una tarjeta para cambiar la etapa. El bot también las mueve. */
export default function Pipeline() {
  const { evento } = useEvento();
  const avisar = useAviso();
  const [convs, setConvs] = useState<ConvItem[] | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  const arrastrando = useRef<string | null>(null);

  const cargar = useCallback(async () => {
    // Las 300 conversaciones más recientes (suficiente para el tablero; la bandeja tiene el resto)
    let items: ConvItem[] = [];
    let cursor: string | null = null;
    do {
      const r: { items: ConvItem[]; siguienteCursor: string | null } = await get(`/eventos/${evento.id}/conversaciones?limite=100${cursor ? `&cursor=${cursor}` : ''}`);
      items = [...items, ...r.items];
      cursor = r.siguienteCursor;
    } while (cursor && items.length < 300);
    setConvs(items);
  }, [evento.id]);

  const [error, setError] = useState<string | null>(null);
  useEffect(() => void cargar().catch((e: ApiError) => setError(e.message)), [cargar]);
  const t = useRef<ReturnType<typeof setTimeout>>(undefined);
  useNovedades((e) => {
    if (e.tipo === 'conversacion.actualizada') {
      clearTimeout(t.current);
      t.current = setTimeout(() => void cargar(), 400);
    }
  });

  async function soltar(e: DragEvent, etapaId: string) {
    e.preventDefault();
    setSobre(null);
    const id = arrastrando.current;
    arrastrando.current = null;
    if (!id || !convs) return;
    const c = convs.find((x) => x.id === id);
    if (!c || c.etapaId === etapaId) return;
    setConvs(convs.map((x) => (x.id === id ? { ...x, etapaId } : x))); // optimista
    try {
      await patch(`/eventos/${evento.id}/conversaciones/${id}`, { etapaId });
    } catch (err) {
      avisar((err as ApiError).message, true);
      void cargar();
    }
  }

  return (
    <>
      <Encabezado titulo="Pipeline de leads" migas={`${evento.empresa.nombre} · ${evento.nombre}`}
        descripcion="Arrastra una tarjeta para cambiar la etapa. El bot también avanza leads cuando detecta interés o envía un link de pago." />
      {convs && convs.length >= 300 && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">Se muestran las 300 conversaciones más recientes. Usa la bandeja para buscar las anteriores.</p>}
      {error && !convs ? <ErrorCarga mensaje={error} onReintentar={() => void cargar().catch((e: ApiError) => setError(e.message))} /> : !convs ? <Spinner /> : (
        <div className="grid auto-cols-[minmax(240px,1fr)] grid-flow-col gap-3 overflow-x-auto pb-3 barra-fina">
          {evento.etapas.map((et) => {
            const tarjetas = convs.filter((c) => c.etapaId === et.id);
            return (
              <section key={et.id} onDragOver={(e) => { e.preventDefault(); setSobre(et.id); }} onDragLeave={() => setSobre(null)} onDrop={(e) => soltar(e, et.id)}
                className={cx('flex max-h-[calc(100vh-200px)] flex-col rounded-2xl border bg-neutral-50 transition', sobre === et.id ? 'border-marca bg-marca-suave' : 'border-linea')}>
                <div className="flex items-center justify-between border-b border-linea px-3 py-2.5">
                  <strong className="flex items-center gap-2 text-[13px]"><i className="h-2 w-2 rounded-full" style={{ background: et.color }} />{et.nombre}{et.esConversion && ' ✓'}</strong>
                  <span className="text-xs font-semibold text-tenue">{tarjetas.length}</span>
                </div>
                <div className="flex min-h-[70px] flex-col gap-2 overflow-y-auto p-2 barra-fina">
                  {tarjetas.map((c) => (
                    <Link key={c.id} href={`/e/${evento.id}/bandeja?c=${c.id}`} draggable onDragStart={() => (arrastrando.current = c.id)}
                      className="flex cursor-grab flex-col gap-1.5 rounded-xl border border-linea bg-white p-2.5 text-[12.5px] transition hover:shadow-md active:cursor-grabbing">
                      <div className="flex items-center gap-1.5">
                        <IconoCanal tipo={c.canal.tipo} />
                        <strong className="flex-1 truncate text-[13px]">{c.contacto.nombre ?? `@${c.contacto.username ?? 'cliente'}`}</strong>
                        <span className="text-[11px] text-neutral-400">{hace(c.ultimoMensajeAt)}</span>
                      </div>
                      <p className="truncate text-tenue">{c.ultimoMensaje?.texto}</p>
                      <div className="flex flex-wrap gap-1"><Estado estado={c.estado} />{c.etiquetas.map((x) => <Insignia key={x.id} color={x.color}>{x.nombre}</Insignia>)}</div>
                    </Link>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
