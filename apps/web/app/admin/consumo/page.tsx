'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Encabezado, Kpi, Medidor, Spinner, Tabla } from '@/components/ui';
import { get } from '@/lib/api';
import { numero } from '@/lib/formato';

interface Fila {
  eventoId: string; evento: string; estado: string; empresaId: string; empresa: string; empresaEstado: string;
  consumoMes: number; cuotaMes: number; pctCuota: number; limitePorConversacion: number; conversacionesMes: number;
  pctSoloBot: number; llegaronAlLimite: number; alertasAbiertas: number;
}

/** Consumo global: respuestas del bot de este mes contra la cuota de cada evento (base para facturar). */
export default function Consumo() {
  const [filas, setFilas] = useState<Fila[] | null>(null);
  useEffect(() => void get<Fila[]>('/admin/consumo').then((f) => setFilas([...f].sort((a, b) => b.pctCuota - a.pctCuota))), []);
  if (!filas) return <Spinner />;
  const total = filas.reduce((s, f) => s + f.consumoMes, 0);
  const convs = filas.reduce((s, f) => s + f.conversacionesMes, 0);
  return (
    <>
      <Encabezado titulo="Consumo global" descripcion="Respuestas del bot de este mes por evento, ordenadas por uso de la cuota." />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi valor={numero(total)} etiqueta="respuestas del bot este mes" />
        <Kpi valor={filas.filter((f) => f.pctCuota >= 80).length} etiqueta="eventos sobre el 80 % de su cuota" />
        <Kpi valor={filas.reduce((s, f) => s + f.llegaronAlLimite, 0)} etiqueta="conversaciones que llegaron al límite" />
        <Kpi valor={`${convs ? Math.round(filas.reduce((s, f) => s + (f.pctSoloBot * f.conversacionesMes) / 100, 0) / convs * 100) : 0} %`} etiqueta="resueltas solo por el bot" />
      </div>
      <Tabla minimo={980} columnas={['Empresa · evento', 'Estado', 'Cuota mensual', 'Límite / conv.', 'Conversaciones', 'Solo bot', 'Llegaron al límite', 'Alertas abiertas']}>
        {filas.map((f) => (
          <tr key={f.eventoId}>
            <td><Link href={`/admin/eventos/${f.eventoId}`} className="font-semibold hover:text-marca">{f.evento}</Link><span className="block text-xs text-tenue">{f.empresa}{f.empresaEstado !== 'activa' && ' · suspendida'}</span></td>
            <td className="text-[13px]">{f.estado}</td>
            <td className="w-[26%]"><Medidor valor={f.consumoMes} maximo={f.cuotaMes} /><span className="text-xs text-tenue">{numero(f.consumoMes)} / {numero(f.cuotaMes)} ({f.pctCuota} %)</span></td>
            <td>{f.limitePorConversacion}</td>
            <td>{f.conversacionesMes}</td>
            <td>{f.pctSoloBot} %</td>
            <td>{f.llegaronAlLimite}</td>
            <td>{f.alertasAbiertas}</td>
          </tr>
        ))}
      </Tabla>
    </>
  );
}
