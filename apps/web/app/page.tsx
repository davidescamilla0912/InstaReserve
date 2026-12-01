'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Cargando } from '@/components/ui';
import { inicioDe, useSesion } from '@/lib/sesion';

/** Redirige a la página de inicio según el rol. */
export default function Inicio() {
  const { perfil, cargando } = useSesion();
  const router = useRouter();
  useEffect(() => {
    if (cargando) return;
    router.replace(perfil ? inicioDe(perfil) : '/login');
  }, [cargando, perfil, router]);
  return <Cargando />;
}
