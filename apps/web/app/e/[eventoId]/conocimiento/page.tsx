'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useEvento, useNovedades } from '@/components/EventoContexto';
import { Area, Boton, Campo, cx, Encabezado, Entrada, EntradaLista, ErrorCarga, Spinner, Tarjeta, useAviso } from '@/components/ui';
import { ApiError, get, put } from '@/lib/api';
import { fechaHora } from '@/lib/formato';

interface Producto { id?: string; nombre: string; precio: number; descripcion: string; url?: string; keywords: string[] }
interface Faq { pregunta: string; keywords: string[]; respuesta: string }
interface Kb {
  tono: string; avisoPrivacidad: string; horarios: string; politicas: string;
  productos: Producto[]; faqs: Faq[]; handoffKeywords: string[];
  alertas: { reclamo: string[]; pago: string[]; personalizadas: string[] };
  umbralConfianza: number; mensajes: Record<string, string>;
}
interface Respuesta { versionActiva: number; contenido: Partial<Kb>; puedeEditar: boolean; versiones: Array<{ version: number; autor: string; publicadaAt: string }> }

const MENSAJES: Array<[string, string, string]> = [
  ['saludo', 'Saludo', 'Primer mensaje del bot'],
  ['handoff', 'Al pasar con una persona', 'Cuando el cliente pide un asesor'],
  ['reclamo', 'Ante un reclamo', 'Se envía y la conversación pasa a pendiente'],
  ['pago', 'Ante un tema de pago', 'El bot nunca confirma pagos'],
  ['pedirCorreo', 'Pedir correo', 'Para inscribir o comprar'],
  ['linkPago', 'Enviar link de pago', 'Fichas: {email} {producto} {precio}'],
  ['noEntendi', 'Cuando no entiende', 'Genera alerta de baja confianza'],
  ['despedida', 'Despedida', ''],
];

const normalizar = (c: Partial<Kb>): Kb => ({
  tono: c.tono ?? '', avisoPrivacidad: c.avisoPrivacidad ?? '', horarios: c.horarios ?? '', politicas: c.politicas ?? '',
  productos: c.productos ?? [], faqs: c.faqs ?? [], handoffKeywords: c.handoffKeywords ?? [],
  alertas: { reclamo: c.alertas?.reclamo ?? [], pago: c.alertas?.pago ?? [], personalizadas: c.alertas?.personalizadas ?? [] },
  umbralConfianza: c.umbralConfianza ?? 0.5, mensajes: { ...(c.mensajes ?? {}) },
});

export default function Conocimiento() {
  const { evento } = useEvento();
  const avisar = useAviso();
  const [datos, setDatos] = useState<Respuesta | null>(null);
  const [kb, setKb] = useState<Kb | null>(null);
  const [publicando, setPublicando] = useState(false);
  const [otraVersion, setOtraVersion] = useState(false);

  const cargar = useCallback(async () => {
    const r = await get<Respuesta>(`/eventos/${evento.id}/kb`);
    setDatos(r);
    setKb(normalizar(r.contenido));
    setOtraVersion(false);
  }, [evento.id]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void cargar().catch((e: ApiError) => setError(e.message)), [cargar]);
  // Aviso al salir con cambios sin publicar
  useEffect(() => {
    const f = (e: BeforeUnloadEvent) => {
      if (datos && kb && JSON.stringify(kb) !== JSON.stringify(normalizar(datos.contenido))) e.preventDefault();
    };
    window.addEventListener('beforeunload', f);
    return () => window.removeEventListener('beforeunload', f);
  }, [datos, kb]);
  useNovedades((e) => {
    if (e.tipo === 'kb.publicada' && datos && e.version !== datos.versionActiva) setOtraVersion(true);
  });

  const original = useMemo(() => (datos ? JSON.stringify(normalizar(datos.contenido)) : ''), [datos]);
  const cambios = !!kb && JSON.stringify(kb) !== original;

  if (error && !datos) return <ErrorCarga mensaje={error} onReintentar={() => void cargar().catch((e: ApiError) => setError(e.message))} />;
  if (!datos || !kb) return <Spinner />;
  const ro = !datos.puedeEditar;
  const set = (p: Partial<Kb>) => setKb({ ...kb, ...p });
  const setLista = <K extends 'productos' | 'faqs'>(k: K, i: number, p: Partial<Kb[K][number]>) =>
    set({ [k]: kb[k].map((x, j) => (j === i ? { ...x, ...p } : x)) } as Partial<Kb>);

  async function publicar() {
    setPublicando(true);
    try {
      // versionBase: si otro admin publicó mientras tanto, el backend responde 409 en vez de pisar su trabajo
      const r = await put<{ version: number; cambios: string[] }>(`/eventos/${evento.id}/kb`, { contenido: kb, versionBase: datos!.versiones[0]?.version ?? 0 });
      avisar(r.cambios.length ? `Publicada la versión ${r.version}: el bot ya la usa` : 'Sin cambios');
      await cargar();
    } catch (e) {
      avisar((e as ApiError).message, true);
    } finally {
      setPublicando(false);
    }
  }

  return (
    <>
      <Encabezado titulo="Base de conocimiento" migas={`${evento.empresa.nombre} · ${evento.nombre}`}
        descripcion={ro ? 'Solo lectura: un administrador de la empresa la edita.' : 'Lo que el bot sabe de este evento. Cada publicación crea una versión nueva y queda en la auditoría.'} />

      {!ro && (
        <div className={cx('sticky top-0 z-10 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3', cambios ? 'bg-neutral-900 text-white' : 'border border-linea bg-white text-tenue')}>
          <span>{otraVersion && '⚠️ Alguien publicó una versión nueva mientras editabas. '}{cambios ? 'Cambios sin publicar' : <>Versión activa: <b>v{datos.versionActiva}</b> · sin cambios</>}</span>
          {cambios && (
            <span className="flex gap-2">
              <Boton tam="sm" variante="fantasma" className="!bg-transparent !text-white" onClick={() => setKb(normalizar(datos.contenido))}>Descartar</Boton>
              {otraVersion && <Boton tam="sm" variante="fantasma" className="!bg-transparent !text-white" onClick={() => void cargar()}>Recargar la nueva versión</Boton>}
              <Boton tam="sm" className="!bg-white !text-neutral-900" cargando={publicando} disabled={otraVersion} onClick={publicar}>Publicar v{datos.versiones[0]?.version + 1 || 1}</Boton>
            </span>
          )}
        </div>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <fieldset disabled={ro} className="flex min-w-0 flex-col gap-4">
          <Tarjeta titulo="Tono y privacidad" descripcion="Instrucciones de estilo para el bot y el aviso de la Ley 1581.">
            <div className="flex flex-col gap-3">
              <Campo etiqueta="Tono del bot"><Area rows={3} value={kb.tono} onChange={(e) => set({ tono: e.target.value })} /></Campo>
              <Campo etiqueta="Aviso de privacidad" ayuda="Ley 1581 de 2012: informar el tratamiento de datos antes de pedir correo o teléfono."><Area rows={2} value={kb.avisoPrivacidad} onChange={(e) => set({ avisoPrivacidad: e.target.value })} /></Campo>
            </div>
          </Tarjeta>

          <Tarjeta titulo="Horarios y políticas">
            <div className="grid gap-3 md:grid-cols-2">
              <Campo etiqueta="Horarios, fechas y lugar"><Area rows={4} value={kb.horarios} onChange={(e) => set({ horarios: e.target.value })} /></Campo>
              <Campo etiqueta="Políticas (reembolsos, certificados, edad…)"><Area rows={4} value={kb.politicas} onChange={(e) => set({ politicas: e.target.value })} /></Campo>
            </div>
          </Tarjeta>

          <Tarjeta titulo={evento.tipo === 'academia' ? 'Programas y cursos' : 'Entradas y productos'} descripcion="El bot los recomienda cuando el cliente menciona una palabra clave.">
            <div className="flex flex-col gap-3">
              {kb.productos.map((p, i) => (
                <div key={i} className="grid gap-2 rounded-xl border border-linea bg-neutral-50 p-3 md:grid-cols-[1.2fr_140px_2fr_auto]">
                  <Campo etiqueta="Nombre"><Entrada value={p.nombre} onChange={(e) => setLista('productos', i, { nombre: e.target.value })} /></Campo>
                  <Campo etiqueta="Precio (COP)"><Entrada type="number" min={0} value={p.precio} onChange={(e) => setLista('productos', i, { precio: Number(e.target.value) })} /></Campo>
                  <Campo etiqueta="Descripción"><Entrada value={p.descripcion} onChange={(e) => setLista('productos', i, { descripcion: e.target.value })} /></Campo>
                  {!ro && <button type="button" className="mt-6 h-9 rounded-lg px-2 text-tenue hover:bg-peligro-suave hover:text-peligro" onClick={() => set({ productos: kb.productos.filter((_, j) => j !== i) })} aria-label="Quitar">✕</button>}
                  <Campo etiqueta="Palabras clave (separadas por coma)" className="md:col-span-2"><EntradaLista valor={p.keywords} onChange={(v) => setLista('productos', i, { keywords: v })} /></Campo>
                  <Campo etiqueta="Enlace (opcional)" className="md:col-span-2"><Entrada value={p.url ?? ''} onChange={(e) => setLista('productos', i, { url: e.target.value })} /></Campo>
                </div>
              ))}
              {!ro && <button type="button" className="self-start text-sm font-semibold text-marca" onClick={() => set({ productos: [...kb.productos, { nombre: '', precio: 0, descripcion: '', keywords: [] }] })}>+ Agregar producto</button>}
            </div>
          </Tarjeta>

          <Tarjeta titulo="Preguntas frecuentes" descripcion="Respuesta exacta cuando aparece una de sus palabras clave.">
            <div className="flex flex-col gap-3">
              {kb.faqs.map((f, i) => (
                <div key={i} className="grid gap-2 rounded-xl border border-linea bg-neutral-50 p-3 md:grid-cols-[1fr_1.2fr_auto]">
                  <Campo etiqueta="Pregunta"><Entrada value={f.pregunta} onChange={(e) => setLista('faqs', i, { pregunta: e.target.value })} /></Campo>
                  <Campo etiqueta="Palabras clave"><EntradaLista valor={f.keywords} onChange={(v) => setLista('faqs', i, { keywords: v })} /></Campo>
                  {!ro && <button type="button" className="mt-6 h-9 rounded-lg px-2 text-tenue hover:bg-peligro-suave hover:text-peligro" onClick={() => set({ faqs: kb.faqs.filter((_, j) => j !== i) })} aria-label="Quitar">✕</button>}
                  <Campo etiqueta="Respuesta" className="md:col-span-2"><Area rows={2} value={f.respuesta} onChange={(e) => setLista('faqs', i, { respuesta: e.target.value })} /></Campo>
                </div>
              ))}
              {!ro && <button type="button" className="self-start text-sm font-semibold text-marca" onClick={() => set({ faqs: [...kb.faqs, { pregunta: '', keywords: [], respuesta: '' }] })}>+ Agregar pregunta</button>}
            </div>
          </Tarjeta>

          <Tarjeta titulo="Alertas y paso a una persona" descripcion="Estas reglas se aplican siempre, aunque N8N falle.">
            <div className="grid gap-3 md:grid-cols-2">
              <Campo etiqueta="Pedir un asesor → pendiente"><EntradaLista valor={kb.handoffKeywords} onChange={(v) => set({ handoffKeywords: v })} /></Campo>
              <Campo etiqueta="Reclamos → pendiente + alerta"><EntradaLista valor={kb.alertas.reclamo} onChange={(v) => set({ alertas: { ...kb.alertas, reclamo: v } })} /></Campo>
              <Campo etiqueta="Pagos → pendiente + alerta" ayuda="El bot nunca confirma un pago: lo verifica una persona."><EntradaLista valor={kb.alertas.pago} onChange={(v) => set({ alertas: { ...kb.alertas, pago: v } })} /></Campo>
              <Campo etiqueta="Palabras clave personalizadas (solo alerta)"><EntradaLista valor={kb.alertas.personalizadas} onChange={(v) => set({ alertas: { ...kb.alertas, personalizadas: v } })} /></Campo>
              <Campo etiqueta={<>Umbral de confianza: <b>{Math.round(kb.umbralConfianza * 100)} %</b></>} ayuda="Si el bot responde con menos confianza, se crea una alerta.">
                <input type="range" min={0.1} max={0.9} step={0.05} value={kb.umbralConfianza} onChange={(e) => set({ umbralConfianza: Number(e.target.value) })} className="h-10 accent-marca" />
              </Campo>
            </div>
          </Tarjeta>

          <Tarjeta titulo="Mensajes del bot" descripcion="Fichas disponibles: {nombre} {producto} {precio} {email}">
            <div className="grid gap-3 md:grid-cols-2">
              {MENSAJES.map(([k, l, a]) => (
                <Campo key={k} etiqueta={l} ayuda={a}><Area rows={2} value={kb.mensajes[k] ?? ''} onChange={(e) => set({ mensajes: { ...kb.mensajes, [k]: e.target.value } })} /></Campo>
              ))}
            </div>
          </Tarjeta>
        </fieldset>

        <aside className="flex flex-col gap-4 xl:sticky xl:top-20">
          <Tarjeta titulo="Versiones" descripcion="Cada respuesta del bot guarda la versión que usó.">
            <ul className="divide-y divide-linea text-[12.5px]">
              {datos.versiones.map((v) => (
                <li key={v.version} className="flex justify-between gap-2 py-2">
                  <span><b>v{v.version}</b>{v.version === datos.versionActiva && <span className="ml-1 font-semibold text-humano">activa</span>}</span>
                  <span className="text-right text-tenue">{v.autor}{v.publicadaAt ? ` · ${fechaHora(v.publicadaAt)}` : ''}</span>
                </li>
              ))}
            </ul>
          </Tarjeta>
          <Tarjeta titulo="Probar" descripcion="Escribe como cliente y mira cómo responde el bot con esta versión.">
            <Link href={`/e/${evento.id}/simulador`} className="inline-flex h-10 items-center rounded-lg border border-linea px-4 font-semibold hover:border-neutral-400">Abrir simulador</Link>
          </Tarjeta>
        </aside>
      </div>
    </>
  );
}

