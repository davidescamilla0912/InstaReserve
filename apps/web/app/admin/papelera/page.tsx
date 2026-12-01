'use client';

import { useCallback, useEffect, useState } from 'react';
import { Boton, Encabezado, Spinner, Tabla, useAviso, Vacio } from '@/components/ui';
import { ApiError, del, get, post } from '@/lib/api';
import { fechaHora } from '@/lib/formato';
import { useSesion } from '@/lib/sesion';

interface EnPapelera { id: string; nombre: string; nit: string | null; eliminadaAt: string; borradoDefinitivoAt: string; _count: { eventos: number; membresias: number } }

/** Empresas eliminadas: se conservan 30 días por si fue un error. */
export default function Papelera() {
  const avisar = useAviso();
  const { recargar } = useSesion();
  const [lista, setLista] = useState<EnPapelera[] | null>(null);
  const cargar = useCallback(async () => setLista(await get<EnPapelera[]>('/admin/empresas?papelera=true')), []);
  useEffect(() => void cargar().catch((e: ApiError) => avisar(e.message, true)), [cargar, avisar]);

  const hacer = async (f: () => Promise<unknown>, ok: string) => {
    try {
      await f();
      avisar(ok);
      await Promise.all([cargar(), recargar()]);
    } catch (e) {
      avisar((e as ApiError).message, true);
    }
  };

  return (
    <>
      <Encabezado titulo="Papelera" descripcion="Las empresas eliminadas desaparecen para todos al instante y se borran definitivamente a los 30 días." />
      {!lista ? <Spinner /> : lista.length === 0 ? <Vacio titulo="La papelera está vacía" /> : (
        <Tabla columnas={['Empresa', 'Eventos', 'Usuarios', 'Eliminada', 'Se borra definitivamente', '']}>
          {lista.map((e) => (
            <tr key={e.id}>
              <td><b>{e.nombre}</b><span className="block text-xs text-tenue">NIT {e.nit ?? '—'}</span></td>
              <td>{e._count.eventos}</td>
              <td>{e._count.membresias}</td>
              <td className="text-[13px]">{fechaHora(e.eliminadaAt)}</td>
              <td className="text-[13px] font-semibold text-peligro">{fechaHora(e.borradoDefinitivoAt)}</td>
              <td className="whitespace-nowrap text-right">
                <Boton tam="sm" variante="humano" onClick={() => hacer(() => post(`/admin/empresas/${e.id}/restaurar`), 'Empresa restaurada')}>Restaurar</Boton>{' '}
                <Boton tam="sm" variante="peligro" onClick={() => window.prompt(`Escribe el nombre de la empresa para borrarla definitivamente:\n${e.nombre}`) === e.nombre && hacer(() => del(`/admin/empresas/${e.id}/definitivo`), 'Empresa eliminada definitivamente')}>Borrar ya</Boton>
              </td>
            </tr>
          ))}
        </Tabla>
      )}
    </>
  );
}
