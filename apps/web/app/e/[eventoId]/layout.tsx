'use client';

import { usePathname } from 'next/navigation';
import { PanelEvento } from '@/components/EventoContexto';

/** Todas las páginas del panel del cliente comparten evento, permisos y tiempo real. */
export default function LayoutEvento({ children }: { children: React.ReactNode }) {
  const completo = usePathname().endsWith('/bandeja');
  return <PanelEvento completo={completo}>{children}</PanelEvento>;
}
