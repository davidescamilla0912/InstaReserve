'use client';

import { useEffect, useState } from 'react';
import { FilaAuditoria, TablaAuditoria } from '@/components/TablaAuditoria';
import { Encabezado, Spinner } from '@/components/ui';
import { get } from '@/lib/api';

export default function AuditoriaGlobal() {
  const [filas, setFilas] = useState<FilaAuditoria[] | null>(null);
  useEffect(() => void get<FilaAuditoria[]>('/admin/auditoria?limite=500').then(setFilas), []);
  return (
    <>
      <Encabezado titulo="Auditoría global" descripcion="Todas las empresas. Registro permanente: la API no puede editarlo ni borrarlo." />
      {filas ? <TablaAuditoria filas={filas} global /> : <Spinner />}
    </>
  );
}
