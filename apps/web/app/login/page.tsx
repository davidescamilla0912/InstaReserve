'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useEffect, useState } from 'react';
import { Boton, Campo, Entrada } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { inicioDe, useSesion } from '@/lib/sesion';

/** Solo rutas del mismo sitio: "/\\otro.com" o "//otro.com" se interpretan como otro dominio y se descartan. */
function destinoSeguro(volver: string | null): string | null {
  if (!volver) return null;
  try {
    const u = new URL(volver, window.location.origin);
    return u.origin === window.location.origin ? u.pathname + u.search + u.hash : null;
  } catch {
    return null;
  }
}

function FormularioLogin() {
  const { entrar, perfil, cargando } = useSesion();
  const router = useRouter();
  const volver = useSearchParams().get('volver');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    if (!cargando && perfil) router.replace(destinoSeguro(volver) ?? inicioDe(perfil));
  }, [cargando, perfil, router, volver]);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setEnviando(true);
    try {
      await entrar(email, password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo iniciar sesión');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      <Campo etiqueta="Correo">
        <Entrada type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tu@empresa.co" autoFocus />
      </Campo>
      <Campo etiqueta="Contraseña">
        <Entrada type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </Campo>
      {error && <p className="rounded-lg bg-peligro-suave px-3 py-2 text-[13px] text-peligro" role="alert">{error}</p>}
      <Boton type="submit" variante="marca" cargando={enviando} className="mt-1 h-11">Entrar</Boton>
    </form>
  );
}

export default function Login() {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="hidden flex-col justify-between bg-[radial-gradient(1200px_600px_at_10%_0%,#2a1f45,#0f0d13_60%)] p-12 text-white lg:flex">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.svg" alt="" width={42} height={42} />
          <span className="font-display text-xl font-extrabold">InstaReserve</span>
        </div>
        <div className="max-w-md">
          <h1 className="font-display text-4xl font-extrabold leading-tight">El bot responde.<br />Tu equipo supervisa.</h1>
          <p className="mt-4 text-neutral-300">Instagram y Facebook en una sola bandeja, con un asistente de IA que atiende al instante y te avisa cuando hace falta una persona.</p>
        </div>
        <p className="text-xs text-neutral-500">Datos tratados según la Ley 1581 de 2012.</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <h2 className="font-display text-3xl font-extrabold">Iniciar sesión</h2>
          <p className="mb-7 mt-1 text-tenue">Entra con el usuario que te dio tu administrador.</p>
          <Suspense>
            <FormularioLogin />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
