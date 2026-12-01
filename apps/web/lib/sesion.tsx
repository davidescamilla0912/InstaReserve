'use client';

import { usePathname, useRouter } from 'next/navigation';
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { anunciarSalida, api, fijarToken, get, post, renovarSesion } from './api';
import type { Perfil } from './tipos';

interface Sesion {
  perfil: Perfil | null;
  cargando: boolean;
  entrar: (email: string, password: string) => Promise<Perfil>;
  salir: () => Promise<void>;
  recargar: () => Promise<void>;
}

const Ctx = createContext<Sesion | null>(null);

export function SesionProvider({ children }: { children: ReactNode }) {
  const [perfil, setPerfil] = useState<Perfil | null>(null);
  const [cargando, setCargando] = useState(true);

  const recargar = useCallback(async () => {
    setPerfil(await get<Perfil>('/auth/me'));
  }, []);

  useEffect(() => {
    // Al abrir la app: si la cookie de sesión sigue viva, se recupera sin pedir contraseña
    renovarSesion()
      .then(async (ok) => (ok ? recargar() : undefined))
      .catch(() => undefined)
      .finally(() => setCargando(false));
  }, [recargar]);

  const entrar = useCallback(async (email: string, password: string) => {
    const r = await api<{ accessToken: string; usuario: Perfil }>('/auth/login', { method: 'POST', body: { email, password } });
    fijarToken(r.accessToken);
    setPerfil(r.usuario);
    return r.usuario;
  }, []);

  const salir = useCallback(async () => {
    await post('/auth/logout').catch(() => undefined);
    anunciarSalida();
    fijarToken(null);
    setPerfil(null);
    window.location.href = '/login';
  }, []);

  return <Ctx.Provider value={{ perfil, cargando, entrar, salir, recargar }}>{children}</Ctx.Provider>;
}

export function useSesion(): Sesion {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSesion fuera de SesionProvider');
  return s;
}

/** Página inicial según el rol: super-admin → portal; un evento → su bandeja; varios → selector. */
export function inicioDe(p: Perfil): string {
  if (p.esSuperadmin) return '/admin';
  if (p.eventos.length === 1) return `/e/${p.eventos[0].id}/bandeja`;
  return '/eventos';
}

/** Exige sesión; redirige al login conservando a dónde iba. */
export function useRequiereSesion(): Perfil | null {
  const { perfil, cargando } = useSesion();
  const router = useRouter();
  const ruta = usePathname();
  useEffect(() => {
    // Conserva también la consulta (p. ej. la conversación abierta ?c=…)
    if (!cargando && !perfil) router.replace(`/login?volver=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }, [cargando, perfil, router, ruta]);
  return perfil;
}
