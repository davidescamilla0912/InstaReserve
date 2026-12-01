'use client';

import { useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { alCambiarToken, renovarSesion, tokenActual } from './api';
import type { EventoTiempoReal } from './tipos';

const URL_API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';

/**
 * Se conecta a la sala del evento y entrega cada novedad (mensaje nuevo, cambio
 * de estado, alerta…). Los eventos solo traen ids: la pantalla vuelve a pedir
 * los datos por la API, que aplica los permisos.
 */
export function useTiempoReal(eventoId: string | undefined, alRecibir: (e: EventoTiempoReal) => void): boolean {
  const cb = useRef(alRecibir);
  cb.current = alRecibir;
  const [conectado, setConectado] = useState(false);

  useEffect(() => {
    if (!eventoId) return;
    const socket: Socket = io(`${URL_API}/tiempo-real`, {
      auth: (enviar) => enviar({ token: tokenActual() }),
      transports: ['websocket'],
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
    });
    const unirse = () => socket.emit('unirse', { eventoId }, (r: { ok: boolean }) => setConectado(!!r?.ok));
    socket.on('connect', unirse);
    socket.on('disconnect', () => setConectado(false));
    const irAlLogin = () => {
      socket.close();
      window.location.href = `/login?volver=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    };
    socket.on('error_auth', async () => {
      // El access token venció: se renueva y se reconecta con el nuevo. Si no se puede, al login (sin reintentos en bucle).
      if (await renovarSesion()) socket.connect();
      else irAlLogin();
    });
    // Le quitaron el acceso a este evento mientras lo tenía abierto
    socket.on('acceso_revocado', () => {
      socket.close();
      window.location.href = '/';
    });
    socket.on('evento', (e: EventoTiempoReal) => cb.current(e));
    const quitar = alCambiarToken((t) => {
      if (t && socket.disconnected) socket.connect();
    });
    return () => {
      quitar();
      socket.close();
    };
  }, [eventoId]);

  return conectado;
}
