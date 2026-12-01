'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useEvento } from '@/components/EventoContexto';
import { Encabezado, ErrorCarga, Kpi, Pestanas, Spinner, Tabla, Tarjeta } from '@/components/ui';
import { ApiError, get } from '@/lib/api';
import { ALERTA, duracion, numero } from '@/lib/formato';

interface Metricas {
  mensajes: { recibidos: number; bot: number; asesor: number; pctBot: number };
  conversaciones: { total: number; resueltasSoloBot: number; pctResueltasBot: number; conHumano: number };
  tiempoRespuesta: { botMedianaMs: number | null; humanoMedianaMs: number | null };
  conversiones: { total: number; tasa: number };
  consumo: { mes: number; cuota: number; pct: number; limitePorConversacion: number };
  alertas: Record<string, number>;
  pipeline: Array<{ id: string; nombre: string; color: string; esConversion: boolean; conversaciones: number }>;
  serie: Array<{ fecha: string; recibidos: number; bot: number; asesor: number }>;
  asesores: Array<{ id: string; nombre: string; mensajes: number; medianaRespuestaMs: number | null; tomasDeControl: number }>;
}

const COLOR_ALERTA: Record<string, string> = { reclamo: '#c9302c', pago: '#d97706', baja_confianza: '#2a62d8', palabra_clave: '#6d3cf5', limite: '#6b6775', bot_caido: '#171717' };

function Barras({ filas, max }: { filas: Array<{ etiqueta: string; valor: number; color: string }>; max: number }) {
  return (
    <div className="flex flex-col gap-2.5">
      {filas.map((f) => (
        <div key={f.etiqueta} className="grid grid-cols-[120px_1fr_40px] items-center gap-2.5 text-[12.5px]">
          <span className="truncate">{f.etiqueta}</span>
          <div className="h-3.5 overflow-hidden rounded bg-fondo"><i className="block h-full rounded" style={{ width: `${max ? (f.valor / max) * 100 : 0}%`, background: f.color }} /></div>
          <b className="text-right">{f.valor}</b>
        </div>
      ))}
    </div>
  );
}

export default function MetricasPagina() {
  const { evento } = useEvento();
  const [dias, setDias] = useState<'7' | '30'>('7');
  const [m, setM] = useState<Metricas | null>(null);

  const [error, setError] = useState<string | null>(null);
  const pedido = useRef(0);
  const cargar = useCallback(() => {
    const n = ++pedido.current;
    setM(null);
    setError(null);
    get<Metricas>(`/eventos/${evento.id}/metricas?dias=${dias}`)
      .then((r) => n === pedido.current && setM(r))
      .catch((e: ApiError) => n === pedido.current && setError(e.message));
  }, [evento.id, dias]);
  useEffect(() => cargar(), [cargar]);

  const maxDia = m ? Math.max(1, ...m.serie.map((s) => Math.max(s.bot + s.asesor, s.recibidos))) : 1;
  const cadaN = dias === '30' ? 5 : 1;

  return (
    <>
      <Encabezado titulo="Métricas" migas={`${evento.empresa.nombre} · ${evento.nombre}`} descripcion={`Últimos ${dias} días`}
        acciones={<Pestanas valor={dias} onChange={setDias} opciones={[['7', '7 días'], ['30', '30 días']]} />} />
      {error ? <ErrorCarga mensaje={error} onReintentar={cargar} /> : !m ? <Spinner /> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Kpi valor={numero(m.mensajes.recibidos)} etiqueta="mensajes recibidos" nota={`${numero(m.conversaciones.total)} conversaciones`} />
            <Kpi valor={`${m.conversaciones.pctResueltasBot} %`} etiqueta="resueltas solo por el bot" nota={`${m.conversaciones.conHumano} necesitaron a una persona`} />
            <Kpi valor={duracion(m.tiempoRespuesta.botMedianaMs)} etiqueta="respuesta del bot (mediana)" nota={`Personas: ${duracion(m.tiempoRespuesta.humanoMedianaMs)}`} />
            <Kpi valor={`${m.conversiones.tasa} %`} etiqueta="conversión" nota={`${m.conversiones.total} en la etapa de pago`} />
            <Kpi valor={`${m.consumo.pct} %`} etiqueta="cuota mensual usada" nota={`${numero(m.consumo.mes)} / ${numero(m.consumo.cuota)} respuestas del bot`} />
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-[1.6fr_1fr]">
            <Tarjeta titulo="Mensajes por día" descripcion="Respuestas del bot y de personas. El número de arriba es lo que escribieron los clientes.">
              <div className="mb-3 flex gap-4 text-xs text-tenue">
                <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-bot" />Bot</span>
                <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-humano" />Personas</span>
              </div>
              <div className="flex h-52 items-end gap-1.5 border-b border-linea">
                {m.serie.map((s) => (
                  <div key={s.fecha} className="flex h-full flex-1 flex-col justify-end" title={`${s.fecha}: ${s.recibidos} recibidos · ${s.bot} bot · ${s.asesor} personas`}>
                    <span className="mb-0.5 text-center text-[10.5px] font-semibold text-tenue">{s.recibidos || ''}</span>
                    <div className="rounded-t bg-humano" style={{ height: `${(s.asesor / maxDia) * 100}%` }} />
                    <div className={s.asesor ? 'bg-bot' : 'rounded-t bg-bot'} style={{ height: `${(s.bot / maxDia) * 100}%` }} />
                  </div>
                ))}
              </div>
              <div className="mt-1.5 flex gap-1.5 text-center text-[10.5px] text-tenue">
                {m.serie.map((s, i) => <span key={s.fecha} className="flex-1">{i % cadaN === 0 || i === m.serie.length - 1 ? Number(s.fecha.slice(8)) : ''}</span>)}
              </div>
              <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-fondo">
                <i className="bg-bot" style={{ width: `${m.mensajes.pctBot}%` }} /><i className="flex-1 bg-humano" style={{ display: m.mensajes.asesor ? 'block' : 'none' }} />
              </div>
              <p className="mt-1.5 text-xs text-tenue">{m.mensajes.pctBot} % de las respuestas las dio el bot ({numero(m.mensajes.bot)}) y {Math.round((100 - m.mensajes.pctBot) * 10) / 10} % personas ({numero(m.mensajes.asesor)}).</p>
            </Tarjeta>
            <div className="flex flex-col gap-4">
              <Tarjeta titulo="Pipeline actual" descripcion="Conversaciones por etapa">
                <Barras max={Math.max(1, ...m.pipeline.map((p) => p.conversaciones))} filas={m.pipeline.map((p) => ({ etiqueta: p.nombre, valor: p.conversaciones, color: p.color }))} />
              </Tarjeta>
              <Tarjeta titulo="Alertas del periodo">
                <Barras max={Math.max(1, ...Object.values(m.alertas))} filas={Object.keys(ALERTA).map((k) => ({ etiqueta: ALERTA[k], valor: m.alertas[k] ?? 0, color: COLOR_ALERTA[k] }))} />
              </Tarjeta>
            </div>
          </div>

          <h2 className="mb-3 mt-8 font-display text-lg font-bold">Equipo</h2>
          <Tabla minimo={600} columnas={['Asesor', 'Tomas de control', 'Mensajes enviados', 'Respuesta mediana']}>
            {m.asesores.length === 0 && <tr><td colSpan={4} className="text-tenue">Sin actividad de personas en el periodo</td></tr>}
            {m.asesores.map((a) => (
              <tr key={a.id}><td className="font-semibold">{a.nombre}</td><td>{a.tomasDeControl}</td><td>{a.mensajes}</td><td>{duracion(a.medianaRespuestaMs)}</td></tr>
            ))}
          </Tabla>
        </>
      )}
    </>
  );
}
