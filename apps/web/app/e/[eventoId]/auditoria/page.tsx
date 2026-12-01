'use client';

import { useEffect, useState } from 'react';
import { useEvento } from '@/components/EventoContexto';
import { TablaAuditoria, FilaAuditoria } from '@/components/TablaAuditoria';
import { Encabezado, Spinner } from '@/components/ui';
import { get } from '@/lib/api';

export default function AuditoriaEvento() {
  const { evento, esAdmin } = useEvento();
  const [filas, setFilas] = useState<FilaAuditoria[] | null>(null);
  useEffect(() => {
    if (esAdmin) void get<FilaAuditoria[]>(`/eventos/${evento.id}/auditoria?limite=200`).then(setFilas);
  }, [evento.id, esAdmin]);
  if (!esAdmin) return <Encabezado titulo="Auditoría" descripcion="Solo para administradores." />;
  return (
    <>
      <Encabezado titulo="Auditoría" migas={`${evento.empresa.nombre} · ${evento.nombre}`}
        descripcion="Registro permanente: quién tomó el control, cambios en la base de conocimiento, respuestas del bot y acciones ejecutadas." />
      {filas ? <TablaAuditoria filas={filas} /> : <Spinner />}
    </>
  );
}
