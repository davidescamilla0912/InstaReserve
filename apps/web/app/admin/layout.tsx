'use client';

import { Shell } from '@/components/Shell';
import { Boton, Cargando } from '@/components/ui';
import { useRequiereSesion } from '@/lib/sesion';

/** Portal del super-admin: solo entra quien tenga ese rol. */
export default function LayoutAdmin({ children }: { children: React.ReactNode }) {
  const perfil = useRequiereSesion();
  if (!perfil) return <Cargando />;
  if (!perfil.esSuperadmin) {
    return (
      <Shell>
        <div className="mx-auto mt-20 max-w-md text-center">
          <div className="text-4xl">🔒</div>
          <h1 className="mt-2 font-display text-2xl font-bold">Solo para el super-admin</h1>
          <Boton className="mt-5" onClick={() => (window.location.href = '/')}>Ir a mi inicio</Boton>
        </div>
      </Shell>
    );
  }
  return <Shell>{children}</Shell>;
}
