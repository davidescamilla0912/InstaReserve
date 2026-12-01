'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Boton, Campo, Encabezado, Entrada, Kpi, Modal, Spinner, useAviso } from '@/components/ui';
import { ApiError, get, post } from '@/lib/api';
import { numero } from '@/lib/formato';
import { useSesion } from '@/lib/sesion';

interface Empresa { id: string; nombre: string; nit: string | null; estado: string; plan: string; color: string; _count: { eventos: number; membresias: number } }
interface Consumo { eventoId: string; empresaId: string; consumoMes: number; alertasAbiertas: number; estado: string }

export default function Empresas() {
  const router = useRouter();
  const avisar = useAviso();
  const { perfil } = useSesion();
  const [empresas, setEmpresas] = useState<Empresa[] | null>(null);
  const [consumo, setConsumo] = useState<Consumo[]>([]);
  const [nueva, setNueva] = useState(false);
  const [form, setForm] = useState({ nombre: '', nit: '' });

  const cargar = useCallback(async () => {
    const [e, c] = await Promise.all([get<Empresa[]>('/admin/empresas'), get<Consumo[]>('/admin/consumo')]);
    setEmpresas(e);
    setConsumo(c);
  }, []);
  useEffect(() => void cargar().catch((e: ApiError) => avisar(e.message, true)), [cargar, avisar]);

  const [enviando, setEnviando] = useState(false);
  async function crear(e: FormEvent) {
    e.preventDefault();
    if (enviando) return;
    setEnviando(true);
    try {
      const r = await post<{ id: string }>('/admin/empresas', { nombre: form.nombre, nit: form.nit || undefined });
      avisar('Empresa creada');
      router.push(`/admin/empresas/${r.id}`);
    } catch (err) {
      avisar((err as ApiError).message, true);
    } finally {
      setEnviando(false);
    }
  }

  const eventosDe = (id: string) => perfil?.eventos.filter((e) => e.empresaId === id) ?? [];
  const sumar = (id: string, k: 'consumoMes' | 'alertasAbiertas') => consumo.filter((c) => c.empresaId === id).reduce((s, c) => s + c[k], 0);

  return (
    <>
      <Encabezado titulo="Empresas" descripcion="Tus clientes. Cada empresa tiene eventos, y cada evento su propio panel, base de conocimiento y canales."
        acciones={<Boton variante="marca" onClick={() => setNueva(true)}>+ Nueva empresa</Boton>} />
      {!empresas ? <Spinner /> : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi valor={empresas.filter((e) => e.estado === 'activa').length} etiqueta="empresas activas" />
            <Kpi valor={consumo.filter((c) => c.estado === 'activo').length} etiqueta="eventos activos" />
            <Kpi valor={numero(consumo.reduce((s, c) => s + c.consumoMes, 0))} etiqueta="respuestas del bot este mes" />
            <Kpi valor={consumo.reduce((s, c) => s + c.alertasAbiertas, 0)} etiqueta="alertas abiertas" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {empresas.map((e) => (
              <div key={e.id} className="flex flex-col overflow-hidden rounded-2xl border border-linea bg-white transition hover:-translate-y-0.5 hover:shadow-lg">
                <Link href={`/admin/empresas/${e.id}`} className="block h-14" style={{ background: `linear-gradient(120deg, ${e.color}, ${e.color}88)` }} aria-label={e.nombre} />
                <div className="flex flex-1 flex-col gap-3 p-4">
                  <Link href={`/admin/empresas/${e.id}`} className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate font-display text-lg font-bold">{e.nombre}</h3>
                      <span className="text-[12.5px] text-tenue">NIT {e.nit ?? '—'} · plan {e.plan}</span>
                    </div>
                    <span className={e.estado === 'activa' ? 'rounded-full bg-humano-suave px-2 py-0.5 text-[11.5px] font-semibold text-humano' : 'rounded-full bg-amber-100 px-2 py-0.5 text-[11.5px] font-semibold text-amber-800'}>{e.estado}</span>
                  </Link>
                  <dl className="grid grid-cols-3 gap-2 text-center">
                    {[['Eventos', e._count.eventos], ['Usuarios', e._count.membresias], ['Bot / mes', numero(sumar(e.id, 'consumoMes'))]].map(([k, v]) => (
                      <div key={k} className="rounded-lg border border-linea bg-neutral-50 px-2 py-1.5"><dt className="text-[11px] text-tenue">{k}</dt><dd className="font-semibold">{v}</dd></div>
                    ))}
                  </dl>
                  <div className="flex flex-col gap-1 text-[12.5px]">
                    {eventosDe(e.id).map((ev) => <Link key={ev.id} href={`/e/${ev.id}/bandeja`} className="text-tenue hover:text-marca">→ {ev.nombre}</Link>)}
                  </div>
                </div>
              </div>
            ))}
            <button onClick={() => setNueva(true)} className="flex min-h-[200px] flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-neutral-300 text-tenue transition hover:border-neutral-900 hover:bg-white hover:text-neutral-900">
              <b className="text-3xl font-normal">+</b>Nueva empresa
            </button>
          </div>
        </>
      )}
      <Modal abierto={nueva} titulo="Nueva empresa" onCerrar={() => setNueva(false)}>
        <form onSubmit={crear} className="flex flex-col gap-3">
          <p className="text-[13px] text-tenue">Un cliente de la plataforma. Después le creas eventos y usuarios.</p>
          <Campo etiqueta="Nombre"><Entrada required minLength={2} maxLength={120} value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Ej. Escuela de Música Allegro" autoFocus /></Campo>
          <Campo etiqueta="NIT"><Entrada maxLength={30} value={form.nit} onChange={(e) => setForm({ ...form, nit: e.target.value })} placeholder="900.000.000-0" /></Campo>
          <div className="mt-2 flex justify-end gap-2"><Boton type="button" variante="fantasma" onClick={() => setNueva(false)}>Cancelar</Boton><Boton type="submit" variante="marca" cargando={enviando}>Crear empresa</Boton></div>
        </form>
      </Modal>
    </>
  );
}
