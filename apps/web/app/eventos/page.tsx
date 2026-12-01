'use client';

import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { Encabezado, EstadoEvento, Vacio } from '@/components/ui';
import { useRequiereSesion } from '@/lib/sesion';

/** Selector de eventos para admins de empresa y asesores con más de un evento. */
export default function MisEventos() {
  const perfil = useRequiereSesion();
  if (!perfil) return null;
  return (
    <Shell>
      <Encabezado titulo="Mis eventos" descripcion="Elige el evento que vas a atender." />
      {perfil.eventos.length === 0 ? (
        <Vacio titulo="No tienes eventos asignados">Pide a tu administrador que te asigne uno.</Vacio>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {perfil.eventos.map((e) => (
            <Link key={e.id} href={`/e/${e.id}/bandeja`} className="rounded-2xl border border-linea bg-white p-5 transition hover:-translate-y-0.5 hover:shadow-lg">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-display text-lg font-bold">{e.nombre}</h3>
                  <p className="text-[12.5px] text-tenue">{e.empresaNombre} · {e.tipo === 'academia' ? 'Academia' : 'Evento'}</p>
                </div>
                <EstadoEvento estado={e.estado} />
              </div>
              <p className="mt-4 text-sm font-semibold text-marca">Abrir bandeja →</p>
            </Link>
          ))}
        </div>
      )}
    </Shell>
  );
}
