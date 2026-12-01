'use client';

import { FormEvent, useState } from 'react';
import { useEvento } from '@/components/EventoContexto';
import { Boton, Encabezado, Entrada, Insignia, Tarjeta, useAviso } from '@/components/ui';
import { ApiError, del, patch, post } from '@/lib/api';

/** Las etiquetas son de la empresa: sirven en todos sus eventos. Solo el admin las administra. */
export default function Etiquetas() {
  const { evento, etiquetas, esAdmin, recargarEtiquetas } = useEvento();
  const avisar = useAviso();
  const [nombre, setNombre] = useState('');
  const [color, setColor] = useState('#6d3cf5');
  const base = `/eventos/${evento.id}/etiquetas`;

  async function hacer(f: () => Promise<unknown>, ok: string) {
    try {
      await f();
      avisar(ok);
      await recargarEtiquetas();
    } catch (e) {
      avisar((e as ApiError).message, true);
    }
  }

  async function crear(e: FormEvent) {
    e.preventDefault();
    await hacer(() => post(base, { nombre, color }), 'Etiqueta creada');
    setNombre('');
  }

  if (!esAdmin) return <Encabezado titulo="Etiquetas" descripcion="Solo el admin de la empresa administra las etiquetas." />;

  return (
    <>
      <Encabezado titulo="Etiquetas" migas={evento.empresa.nombre} descripcion={`Se usan en todos los eventos de ${evento.empresa.nombre}.`} />
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <Tarjeta titulo="Etiquetas de la empresa">
          <div className="flex flex-col divide-y divide-linea">
            {etiquetas.map((t) => (
              <div key={t.id} className="flex items-center gap-3 py-2.5">
                <input type="color" defaultValue={t.color} className="h-8 w-10 cursor-pointer rounded border border-linea"
                  onBlur={(e) => e.target.value !== t.color && hacer(() => patch(`${base}/${t.id}`, { color: e.target.value }), 'Color actualizado')} />
                <Insignia color={t.color} className="text-[12.5px]">{t.nombre}</Insignia>
                <span className="flex-1" />
                <Boton tam="sm" variante="peligro" onClick={() => window.confirm(`¿Eliminar "${t.nombre}"? Se quitará de todas las conversaciones.`) && hacer(() => del(`${base}/${t.id}`), 'Etiqueta eliminada')}>Eliminar</Boton>
              </div>
            ))}
          </div>
        </Tarjeta>
        <Tarjeta titulo="Nueva etiqueta">
          <form onSubmit={crear} className="flex flex-col gap-3">
            <Entrada required maxLength={40} placeholder="Ej. Becado, Corporativo…" value={nombre} onChange={(e) => setNombre(e.target.value)} />
            <div className="flex items-center gap-3"><input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-10 w-14 cursor-pointer rounded border border-linea" /><Insignia color={color}>{nombre || 'Vista previa'}</Insignia></div>
            <Boton type="submit">Crear etiqueta</Boton>
          </form>
        </Tarjeta>
      </div>
    </>
  );
}
