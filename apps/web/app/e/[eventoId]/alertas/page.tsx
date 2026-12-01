'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useEvento, useNovedades } from '@/components/EventoContexto';
import { Avatar, Boton, cx, Encabezado, ErrorCarga, Estado, Pestanas, Selector, Spinner, TipoAlerta, useAviso, Vacio } from '@/components/ui';
import { ApiError, get, post } from '@/lib/api';
import { ALERTA, fechaHora } from '@/lib/formato';
import type { Alerta } from '@/lib/tipos';

/** Casos sensibles detectados por el bot o por las reglas: reclamos, pagos, baja confianza, palabras clave, límites. */
export default function Alertas() {
  const { evento } = useEvento();
  const avisar = useAviso();
  const [estado, setEstado] = useState<'abierta' | 'atendida' | 'todas'>('abierta');
  const [tipo, setTipo] = useState('');
  const [datos, setDatos] = useState<{ abiertas: number; items: Alerta[] } | null>(null);

  const cargar = useCallback(async () => {
    const p = new URLSearchParams({ limite: '200' });
    if (estado !== 'todas') p.set('estado', estado);
    if (tipo) p.set('tipo', tipo);
    setDatos(await get(`/eventos/${evento.id}/alertas?${p}`));
  }, [evento.id, estado, tipo]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void cargar().then(() => setError(null)).catch((e: ApiError) => setError(e.message)), [cargar]);
  useNovedades((e) => {
    if (e.tipo === 'alerta.nueva' || e.tipo === 'alertas.actualizadas') void cargar();
  });

  async function hacer(f: () => Promise<unknown>, ok: string) {
    try {
      await f();
      avisar(ok);
      await cargar();
    } catch (e) {
      avisar((e as ApiError).message, true);
    }
  }

  return (
    <>
      <Encabezado titulo="Alertas" migas={`${evento.empresa.nombre} · ${evento.nombre}`}
        descripcion="Lo que necesita una persona. Responder en el chat marca sus alertas como atendidas." />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Pestanas valor={estado} onChange={setEstado} opciones={[['abierta', `Abiertas (${datos?.abiertas ?? 0})`], ['atendida', 'Atendidas'], ['todas', 'Todas']]} />
        <Selector className="h-9 w-auto" value={tipo} onChange={(e) => setTipo(e.target.value)}>
          <option value="">Todos los tipos</option>
          {Object.entries(ALERTA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Selector>
      </div>
      {error && !datos ? <ErrorCarga mensaje={error} onReintentar={() => void cargar().catch((e: ApiError) => setError(e.message))} /> : !datos ? <Spinner /> : datos.items.length === 0 ? <Vacio titulo="Todo en orden">No hay alertas con este filtro.</Vacio> : (
        <div className="flex flex-col gap-2">
          {datos.items.map((a) => (
            <div key={a.id} className={cx('grid grid-cols-[auto_1fr] items-center gap-3 rounded-2xl border border-linea bg-white p-3.5 sm:grid-cols-[auto_1fr_auto]', a.estado !== 'abierta' && 'opacity-60')}>
              <Avatar nombre={a.conversacion?.contacto.nombre ?? a.conversacion?.contacto.username} semilla={a.conversacionId} tam={38} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <TipoAlerta tipo={a.tipo} />
                  <strong>{a.conversacion?.contacto.nombre ?? `@${a.conversacion?.contacto.username ?? 'cliente'}`}</strong>
                  {a.conversacion && <Estado estado={a.conversacion.estado} />}
                  <span className="text-xs text-tenue">{fechaHora(a.createdAt)}</span>
                </div>
                <p className="mt-0.5 break-words text-[13px] text-tenue">{a.detalle}</p>
                {a.atendidaPor && <span className="text-xs text-tenue">Atendida por {a.atendidaPor.nombre}{a.atendidaAt ? ` · ${fechaHora(a.atendidaAt)}` : ''}</span>}
              </div>
              <div className="col-span-2 flex flex-wrap gap-2 sm:col-span-1 sm:justify-end">
                <Link href={`/e/${evento.id}/bandeja?c=${a.conversacionId}`} className="inline-flex h-8 items-center rounded-lg border border-linea bg-white px-3 text-[12.5px] font-semibold hover:border-neutral-400">Abrir chat</Link>
                {a.estado === 'abierta' && a.conversacion?.estado !== 'humano' && (
                  <Boton tam="sm" variante="humano" onClick={() => hacer(() => post(`/eventos/${evento.id}/conversaciones/${a.conversacionId}/tomar-control`), 'Tomaste el control')}>Tomar control</Boton>
                )}
                {a.estado === 'abierta' && <Boton tam="sm" variante="fantasma" onClick={() => hacer(() => post(`/eventos/${evento.id}/alertas/${a.id}/atender`), 'Alerta atendida')}>Marcar atendida</Boton>}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
