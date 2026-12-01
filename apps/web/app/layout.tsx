import type { Metadata } from 'next';
import { AvisosProvider } from '@/components/ui';
import { SesionProvider } from '@/lib/sesion';
import './globals.css';

export const metadata: Metadata = {
  title: 'InstaReserve',
  description: 'CRM omnicanal con bot de IA supervisado por personas',
  icons: { icon: '/logo.svg' },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
      </head>
      <body>
        <AvisosProvider>
          <SesionProvider>{children}</SesionProvider>
        </AvisosProvider>
      </body>
    </html>
  );
}
