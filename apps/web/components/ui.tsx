'use client';

import { ButtonHTMLAttributes, createContext, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { ALERTA, ESTADO, iniciales, tono } from '@/lib/formato';

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

/* ---------------------------------------------------------------- botones */
type Variante = 'primario' | 'marca' | 'fantasma' | 'peligro' | 'humano' | 'bot' | 'suave';
const VARIANTES: Record<Variante, string> = {
  primario: 'bg-neutral-900 text-white hover:bg-neutral-700',
  marca: 'bg-marca text-white hover:bg-marca-oscuro',
  fantasma: 'bg-white border border-linea hover:border-neutral-400',
  peligro: 'bg-peligro-suave text-peligro hover:bg-red-200',
  humano: 'bg-humano text-white hover:bg-emerald-800',
  bot: 'bg-bot text-white hover:bg-marca-oscuro',
  suave: 'bg-fondo text-neutral-700 hover:bg-linea',
};

export function Boton({ variante = 'primario', tam = 'md', cargando, className, children, disabled, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variante?: Variante; tam?: 'sm' | 'md'; cargando?: boolean }) {
  return (
    <button
      {...p}
      disabled={disabled || cargando}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold whitespace-nowrap transition disabled:opacity-50 disabled:cursor-not-allowed',
        tam === 'sm' ? 'h-8 px-3 text-[12.5px]' : 'h-10 px-4 text-[13.5px]',
        VARIANTES[variante],
        className,
      )}
    >
      {cargando && <Spinner pequeno />}
      {children}
    </button>
  );
}

/* ---------------------------------------------------------------- campos */
const base = 'w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm outline-none transition focus:border-marca focus:ring-4 focus:ring-marca-suave disabled:bg-fondo disabled:text-tenue';
export const Entrada = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(base, 'h-10', className)} />;
export const Area = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(base, 'min-h-[70px] leading-relaxed', className)} />;
export const Selector = ({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(base, 'h-10 cursor-pointer', className)} />;

export function Campo({ etiqueta, ayuda, children, className }: { etiqueta: ReactNode; ayuda?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx('flex flex-col gap-1.5 min-w-0', className)}>
      <span className="text-[12.5px] font-semibold">{etiqueta}</span>
      {children}
      {ayuda && <span className="text-xs text-tenue">{ayuda}</span>}
    </label>
  );
}

/** Lista separada por comas ↔ arreglo */
export function EntradaLista({ valor, onChange, ...p }: { valor: string[]; onChange: (v: string[]) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [texto, setTexto] = useState(valor.join(', '));
  useEffect(() => {
    if (texto.split(',').map((s) => s.trim()).filter(Boolean).join('|') !== valor.join('|')) setTexto(valor.join(', '));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valor]);
  return <Entrada {...p} value={texto} onChange={(e) => { setTexto(e.target.value); onChange(e.target.value.split(',').map((s) => s.trim()).filter(Boolean)); }} />;
}

/* ---------------------------------------------------------------- contenedores */
export function Tarjeta({ titulo, descripcion, acciones, children, className }: { titulo?: ReactNode; descripcion?: ReactNode; acciones?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-2xl border border-linea bg-white p-5', className)}>
      {(titulo || acciones) && (
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            {titulo && <h2 className="font-display text-[17px] font-bold tracking-tight">{titulo}</h2>}
            {descripcion && <p className="mt-0.5 text-[13px] text-tenue">{descripcion}</p>}
          </div>
          {acciones}
        </div>
      )}
      {children}
    </section>
  );
}

export function Encabezado({ titulo, descripcion, migas, acciones }: { titulo: ReactNode; descripcion?: ReactNode; migas?: ReactNode; acciones?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {migas && <div className="mb-1 text-[12.5px] text-tenue">{migas}</div>}
        <h1 className="font-display text-[28px] font-extrabold tracking-tight">{titulo}</h1>
        {descripcion && <p className="mt-1 text-tenue">{descripcion}</p>}
      </div>
      {acciones && <div className="flex flex-wrap items-center gap-2">{acciones}</div>}
    </div>
  );
}

export function Kpi({ valor, etiqueta, nota }: { valor: ReactNode; etiqueta: string; nota?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-linea bg-white px-5 py-4">
      <strong className="block font-display text-[26px] leading-tight">{valor}</strong>
      <span className="text-[12.5px] text-tenue">{etiqueta}</span>
      {nota && <small className="mt-0.5 block text-[11.5px] text-neutral-400">{nota}</small>}
    </div>
  );
}

export function Vacio({ titulo, children }: { titulo: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-12 text-center text-tenue">
      <strong className="mb-1 block text-base text-neutral-900">{titulo}</strong>
      {children}
    </div>
  );
}

export const Spinner = ({ pequeno }: { pequeno?: boolean }) => (
  <span className={cx('inline-block animate-spin rounded-full border-2 border-current border-t-transparent', pequeno ? 'h-3.5 w-3.5' : 'h-6 w-6 text-marca')} />
);

/** Cuando una carga falla: el mensaje y un botón para reintentar (en vez de un spinner eterno). */
export function ErrorCarga({ mensaje, onReintentar }: { mensaje: string; onReintentar?: () => void }) {
  return (
    <div role="alert" className="rounded-2xl border border-peligro-suave bg-white px-6 py-10 text-center">
      <strong className="mb-1 block text-base">No se pudo cargar</strong>
      <p className="text-tenue">{mensaje}</p>
      {onReintentar && <Boton className="mt-4" variante="fantasma" onClick={onReintentar}>Reintentar</Boton>}
    </div>
  );
}

export const Cargando = () => (
  <div className="flex min-h-[200px] items-center justify-center"><Spinner /></div>
);

export function Tabla({ columnas, children, minimo = 760 }: { columnas: ReactNode[]; children: ReactNode; minimo?: number }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-linea bg-white">
      <table className="w-full border-collapse text-sm" style={{ minWidth: minimo }}>
        <thead>
          <tr>{columnas.map((c, i) => <th key={i} className="whitespace-nowrap border-b border-linea bg-neutral-50 px-4 py-3 text-left text-xs font-semibold text-tenue">{c}</th>)}</tr>
        </thead>
        <tbody className="[&_td]:border-b [&_td]:border-linea [&_td]:px-4 [&_td]:py-3 [&_tr:last-child_td]:border-0">{children}</tbody>
      </table>
    </div>
  );
}

/* ---------------------------------------------------------------- insignias */
const COLOR_ESTADO: Record<string, string> = {
  bot: 'bg-bot-suave text-bot', humano: 'bg-humano-suave text-humano', pendiente: 'bg-pendiente-suave text-pendiente', cerrada: 'bg-cerrada-suave text-cerrada',
};
export const Estado = ({ estado }: { estado: string }) => (
  <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold', COLOR_ESTADO[estado])}>
    <i className="h-1.5 w-1.5 rounded-full bg-current" />{ESTADO[estado] ?? estado}
  </span>
);

/** Estado de un evento (no confundir con el de una conversación) */
const EVENTO: Record<string, [string, string]> = {
  activo: ['Activo', 'bg-humano-suave text-humano'], borrador: ['Borrador', 'bg-cerrada-suave text-cerrada'], pausado: ['Pausado', 'bg-pendiente-suave text-pendiente'],
};
export const EstadoEvento = ({ estado }: { estado: string }) => (
  <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold', EVENTO[estado]?.[1])}>
    <i className="h-1.5 w-1.5 rounded-full bg-current" />{EVENTO[estado]?.[0] ?? estado}
  </span>
);

const COLOR_ALERTA: Record<string, string> = {
  reclamo: 'bg-peligro-suave text-peligro', pago: 'bg-amber-100 text-amber-800', baja_confianza: 'bg-blue-100 text-blue-700',
  palabra_clave: 'bg-marca-suave text-marca', limite: 'bg-neutral-200 text-neutral-700', bot_caido: 'bg-neutral-900 text-white',
};
export const TipoAlerta = ({ tipo }: { tipo: string }) => (
  <span className={cx('whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold', COLOR_ALERTA[tipo])}>{ALERTA[tipo] ?? tipo}</span>
);

export const Insignia = ({ children, color = '#6b6775', className }: { children: ReactNode; color?: string; className?: string }) => (
  <span className={cx('inline-flex items-center whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-semibold', className)} style={{ color, background: `${color}1f` }}>{children}</span>
);

export const Contador = ({ n, className }: { n: number; className?: string }) =>
  n > 0 ? <span className={cx('inline-grid h-5 min-w-5 place-items-center rounded-full bg-[#ff4d2e] px-1.5 text-[11px] font-bold text-white', className)}>{n > 99 ? '99+' : n}</span> : null;

export function Avatar({ nombre, semilla, tam = 40, children }: { nombre: string | null | undefined; semilla?: string; tam?: number; children?: ReactNode }) {
  const h = tono(semilla ?? nombre ?? '?');
  return (
    <span className="relative inline-grid flex-none place-items-center rounded-full font-semibold text-white"
      style={{ width: tam, height: tam, fontSize: tam * 0.34, background: `linear-gradient(135deg, hsl(${h} 70% 60%), hsl(${(h + 45) % 360} 65% 42%))` }}>
      {iniciales(nombre)}
      {children}
    </span>
  );
}

export function IconoCanal({ tipo, className }: { tipo: string; className?: string }) {
  const estilo = tipo === 'instagram' ? 'bg-gradient-to-br from-amber-400 via-pink-600 to-purple-700' : tipo === 'facebook' ? 'bg-[#1877f2]' : 'bg-[#25d366]';
  return <span title={tipo} className={cx('inline-grid h-[18px] w-[18px] flex-none place-items-center rounded-md text-[9.5px] font-extrabold text-white', estilo, className)}>{tipo === 'instagram' ? 'IG' : tipo === 'facebook' ? 'f' : 'W'}</span>;
}

export function Medidor({ valor, maximo, etiqueta }: { valor: number; maximo: number; etiqueta?: ReactNode }) {
  const p = Math.min(100, maximo ? Math.round((valor / maximo) * 100) : 0);
  return (
    <div className="min-w-[120px]">
      {etiqueta && <div className="mb-1 flex justify-between text-xs text-tenue"><span>{etiqueta}</span><b className="text-neutral-900">{valor.toLocaleString('es-CO')} / {maximo.toLocaleString('es-CO')}</b></div>}
      <div className="h-2 overflow-hidden rounded-full bg-fondo">
        <i className={cx('block h-full rounded-full', p >= 100 ? 'bg-peligro' : p >= 80 ? 'bg-amber-500' : 'bg-marca')} style={{ width: `${p}%` }} />
      </div>
    </div>
  );
}

export function Pestanas<T extends string>({ opciones, valor, onChange }: { opciones: Array<[T, ReactNode]>; valor: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1" role="tablist">
      {opciones.map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={valor === k} onClick={() => onChange(k)}
          className={cx('rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition', valor === k ? 'bg-neutral-900 text-white' : 'bg-fondo text-tenue hover:text-neutral-900')}>
          {l}
        </button>
      ))}
    </div>
  );
}

export function Interruptor({ activo, onChange, etiqueta }: { activo: boolean; onChange: (v: boolean) => void; etiqueta?: ReactNode }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium">
      <span className="relative inline-block h-[22px] w-[38px]">
        <input type="checkbox" className="peer absolute inset-0 z-10 cursor-pointer opacity-0" checked={activo} onChange={(e) => onChange(e.target.checked)} />
        <span className="absolute inset-0 rounded-full bg-neutral-300 transition peer-checked:bg-humano" />
        <span className="absolute left-[3px] top-[3px] h-4 w-4 rounded-full bg-white shadow transition peer-checked:translate-x-4" />
      </span>
      {etiqueta}
    </label>
  );
}

/* ---------------------------------------------------------------- modal */
/** cerrable=false: no se cierra con Escape ni con clic afuera (p. ej. al mostrar una API key una sola vez). */
export function Modal({ abierto, titulo, onCerrar, children, ancho = 480, cerrable = true }: { abierto: boolean; titulo: ReactNode; onCerrar: () => void; children: ReactNode; ancho?: number; cerrable?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!abierto) return;
    const previo = document.activeElement as HTMLElement | null;
    // Foco dentro del diálogo al abrir y de vuelta donde estaba al cerrar
    const primero = ref.current?.querySelector<HTMLElement>('input, select, textarea, button, [href]');
    (ref.current?.querySelector<HTMLElement>('[autofocus]') ?? primero)?.focus();
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && cerrable) onCerrar();
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('input, select, textarea, button, [href]')].filter((x) => !x.hasAttribute('disabled'));
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    window.addEventListener('keydown', k);
    return () => {
      window.removeEventListener('keydown', k);
      previo?.focus?.();
    };
  }, [abierto, onCerrar, cerrable]);
  if (!abierto) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={(e) => cerrable && e.target === e.currentTarget && onCerrar()}>
      <div ref={ref} className="max-h-[90vh] w-full overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl" style={{ maxWidth: ancho }} role="dialog" aria-modal aria-labelledby={id}>
        <h2 id={id} className="mb-4 font-display text-[21px] font-bold">{titulo}</h2>
        {children}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- avisos */
type Aviso = { id: number; texto: string; error?: boolean };
const AvisosCtx = createContext<(texto: string, error?: boolean) => void>(() => undefined);
export const useAviso = () => useContext(AvisosCtx);

export function AvisosProvider({ children }: { children: ReactNode }) {
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const avisar = useCallback((texto: string, error?: boolean) => {
    const id = Date.now() + Math.random();
    setAvisos((a) => [...a.filter((x) => x.texto !== texto), { id, texto, error }]);
    setTimeout(() => setAvisos((a) => a.filter((x) => x.id !== id)), error ? 6000 : 3500);
  }, []);
  useEffect(() => {
    const f = (e: PromiseRejectionEvent) => {
      const m = (e.reason as { message?: string; status?: number })?.message;
      if (m && (e.reason as { status?: number }).status !== undefined) avisar(m, true);
    };
    window.addEventListener('unhandledrejection', f);
    return () => window.removeEventListener('unhandledrejection', f);
  }, [avisar]);
  return (
    <AvisosCtx.Provider value={avisar}>
      {children}
      <div className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2" aria-live="polite">
        {avisos.map((a) => (
          <div key={a.id} className={cx('max-w-sm rounded-xl px-4 py-3 text-[13px] text-white shadow-xl', a.error ? 'bg-peligro' : 'bg-neutral-900')}>{a.texto}</div>
        ))}
      </div>
    </AvisosCtx.Provider>
  );
}
