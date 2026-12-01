'use client';

import { useParams } from 'next/navigation';
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ApiError, get } from '@/lib/api';
import { useRequiereSesion } from '@/lib/sesion';
import { useTiempoReal } from '@/lib/tiempo-real';
import type { Etiqueta, EventoDetalle, EventoTiempoReal } from '@/lib/tipos';
import { Shell } from './Shell';
import { Boton, Cargando } from './ui';

interface Ctx {
  evento: EventoDetalle;
  etiquetas: Etiqueta[];
  esAdmin: boolean;
  recargarEtiquetas: () => Promise<void>;
  /** Suscribirse a las novedades en tiempo real del evento */
  escuchar: (f: (e: EventoTiempoReal) => void) => () => void;
}

const EventoCtx = createContext<Ctx | null>(null);
export const useEvento = () => {
  const c = useContext(EventoCtx);
  if (!c) throw new Error('useEvento fuera del panel del evento');
  return c;
};

/** Escucha las novedades del evento desde cualquier página del panel. */
export function useNovedades(f: (e: EventoTiempoReal) => void) {
  const { escuchar } = useEvento();
  const ref = useRef(f);
  ref.current = f;
  useEffect(() => escuchar((e) => ref.current(e)), [escuchar]);
}

export function PanelEvento({ children, completo }: { children: ReactNode; completo?: boolean }) {
  const perfil = useRequiereSesion();
  const { eventoId } = useParams<{ eventoId: string }>();
  const [evento, setEvento] = useState<EventoDetalle | null>(null);
  const [etiquetas, setEtiquetas] = useState<Etiqueta[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [contadores, setContadores] = useState({ pendientes: 0, alertas: 0 });
  const oyentes = useRef(new Set<(e: EventoTiempoReal) => void>());

  const recargarEtiquetas = useCallback(async () => setEtiquetas(await get<Etiqueta[]>(`/eventos/${eventoId}/etiquetas`)), [eventoId]);
  const recargarContadores = useCallback(async () => {
    const [c, a] = await Promise.all([
      get<{ conteos: { pendiente: number } }>(`/eventos/${eventoId}/conversaciones?limite=1`),
      get<{ abiertas: number }>(`/eventos/${eventoId}/alertas?estado=abierta&limite=1`),
    ]);
    setContadores({ pendientes: c.conteos.pendiente, alertas: a.abiertas });
  }, [eventoId]);

  useEffect(() => {
    if (!perfil) return;
    setEvento(null);
    setError(null);
    Promise.all([get<EventoDetalle>(`/eventos/${eventoId}`), recargarEtiquetas(), recargarContadores()])
      .then(([e]) => setEvento(e))
      .catch((e: ApiError) => setError(e.status === 404 ? 'No tienes acceso a este evento o no existe.' : e.message));
  }, [perfil, eventoId, recargarEtiquetas, recargarContadores]);

  const temporizador = useRef<ReturnType<typeof setTimeout>>(undefined);
  const conectado = useTiempoReal(evento ? eventoId : undefined, (e) => {
    oyentes.current.forEach((f) => f(e));
    if (e.tipo === 'conversacion.actualizada' || e.tipo.startsWith('alerta')) {
      clearTimeout(temporizador.current);
      temporizador.current = setTimeout(() => void recargarContadores().catch(() => undefined), 400);
    }
  });

  const escuchar = useCallback((f: (e: EventoTiempoReal) => void) => {
    oyentes.current.add(f);
    return () => void oyentes.current.delete(f);
  }, []);

  if (!perfil) return null;
  if (error) {
    return (
      <Shell>
        <div className="mx-auto mt-20 max-w-md text-center">
          <div className="text-4xl">🔒</div>
          <h1 className="mt-2 font-display text-2xl font-bold">Sin acceso</h1>
          <p className="mt-2 text-tenue">{error}</p>
          <Boton className="mt-5" onClick={() => (window.location.href = '/')}>Ir a mi inicio</Boton>
        </div>
      </Shell>
    );
  }
  if (!evento) return <Shell><Cargando /></Shell>;

  return (
    <EventoCtx.Provider value={{ evento, etiquetas, esAdmin: evento.miRol !== 'asesor', recargarEtiquetas, escuchar }}>
      <Shell completo={completo} evento={{ id: evento.id, empresaId: evento.empresaId, nombre: evento.nombre, empresa: evento.empresa.nombre, rol: evento.miRol, pendientes: contadores.pendientes, alertas: contadores.alertas, conectado }}>
        {children}
      </Shell>
    </EventoCtx.Provider>
  );
}
