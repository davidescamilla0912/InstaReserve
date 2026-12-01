'use client';

import { useMemo, useState } from 'react';
import { fechaHora } from '@/lib/formato';
import { Selector, Tabla } from './ui';

export interface FilaAuditoria {
  id: string;
  actorTipo: 'usuario' | 'bot' | 'sistema';
  actorId: string | null;
  actor?: string | null;
  accion: string;
  detalle: string | null;
  antes: unknown;
  despues: unknown;
  empresa?: string | null;
  evento?: string | null;
  createdAt: string;
}

export const ACCIONES: Record<string, string> = {
  login: 'Inició sesión', tomar_control: 'Tomó el control', devolver_bot: 'Devolvió al bot', cerrar_conversacion: 'Cerró conversación',
  kb_publicar: 'Publicó base de conocimiento', respuesta_bot: 'Respuesta del bot', respuesta_bot_descartada: 'Respuesta del bot descartada',
  mover_etapa: 'Movió en el pipeline', editar_conversacion: 'Editó conversación', poner_etiqueta: 'Puso etiqueta', quitar_etiqueta: 'Quitó etiqueta',
  atender_alerta: 'Atendió alerta', editar_contacto: 'Editó contacto', exportar_datos_contacto: 'Exportó datos (Ley 1581)', suprimir_datos_contacto: 'Suprimió datos (Ley 1581)',
  crear_cuenta_e_inscribir: 'Creó cuenta e inscribió', crear_orden_entradas: 'Creó orden de entradas',
  crear_empresa: 'Creó empresa', editar_empresa: 'Editó empresa', enviar_a_papelera: 'Envió a la papelera', restaurar_empresa: 'Restauró empresa', eliminar_empresa_definitivo: 'Eliminó definitivamente',
  crear_evento: 'Creó evento', editar_evento: 'Editó evento', eliminar_evento: 'Eliminó evento', agregar_usuario: 'Agregó usuario', editar_permisos: 'Editó permisos', quitar_usuario: 'Quitó usuario',
  crear_etiqueta: 'Creó etiqueta', editar_etiqueta: 'Editó etiqueta', eliminar_etiqueta: 'Eliminó etiqueta',
  conectar_canal: 'Conectó canal', editar_canal: 'Editó canal', eliminar_canal: 'Eliminó canal',
  configurar_n8n: 'Configuró N8N', configurar_meta: 'Configuró Meta', crear_api_key: 'Creó API key', revocar_api_key: 'Revocó API key',
};

const resumen = (f: FilaAuditoria) => {
  const partes: string[] = [];
  if (f.detalle) partes.push(f.detalle);
  if (f.antes && f.despues && typeof f.antes === 'object' && typeof f.despues === 'object') {
    for (const k of Object.keys(f.despues as object)) partes.push(`${k}: ${JSON.stringify((f.antes as Record<string, unknown>)[k] ?? '—')} → ${JSON.stringify((f.despues as Record<string, unknown>)[k])}`);
  } else if (f.despues && typeof f.despues === 'object') {
    partes.push(Object.entries(f.despues as object).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · '));
  }
  return partes.filter(Boolean).join(' · ');
};

export function TablaAuditoria({ filas, global }: { filas: FilaAuditoria[]; global?: boolean }) {
  const [accion, setAccion] = useState('sin_bot');
  const acciones = useMemo(() => [...new Set(filas.map((f) => f.accion))].sort(), [filas]);
  const visibles = filas.filter((f) => (accion === 'todas' ? true : accion === 'sin_bot' ? f.accion !== 'respuesta_bot' : f.accion === accion));
  return (
    <>
      <Selector className="mb-3 h-9 w-auto" value={accion} onChange={(e) => setAccion(e.target.value)}>
        <option value="sin_bot">Todo menos respuestas del bot</option>
        <option value="todas">Todas las acciones</option>
        {acciones.map((a) => <option key={a} value={a}>{ACCIONES[a] ?? a}</option>)}
      </Selector>
      <Tabla columnas={['Fecha', 'Quién', 'Acción', 'Detalle', ...(global ? ['Empresa · evento'] : [])]}>
        {visibles.length === 0 && <tr><td colSpan={5} className="text-tenue">Sin registros</td></tr>}
        {visibles.map((f) => (
          <tr key={f.id}>
            <td className="whitespace-nowrap">{fechaHora(f.createdAt)}</td>
            <td className="whitespace-nowrap">{f.actorTipo === 'bot' ? '🤖 Bot' : f.actorTipo === 'sistema' ? '⚙️ Sistema' : f.actor ?? f.actorId?.slice(0, 8) ?? '—'}</td>
            <td className="whitespace-nowrap font-semibold">{ACCIONES[f.accion] ?? f.accion}</td>
            <td className="max-w-[520px] break-words text-[13px] text-tenue">{resumen(f)}</td>
            {global && <td className="text-[12.5px] text-tenue">{f.empresa ?? '—'}{f.evento ? ` · ${f.evento}` : ''}</td>}
          </tr>
        ))}
      </Tabla>
    </>
  );
}
