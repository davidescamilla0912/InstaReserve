export type Rol = 'superadmin' | 'admin_empresa' | 'asesor';
export type EstadoConv = 'bot' | 'humano' | 'pendiente' | 'cerrada';
export type TipoAlerta = 'reclamo' | 'pago' | 'baja_confianza' | 'palabra_clave' | 'limite' | 'bot_caido';

export interface EventoResumen {
  id: string;
  nombre: string;
  slug: string;
  tipo: 'academia' | 'evento' | 'otro';
  estado: 'borrador' | 'activo' | 'pausado';
  empresaId: string;
  empresaNombre: string;
}

export interface Perfil {
  id: string;
  email: string;
  nombre: string;
  esSuperadmin: boolean;
  empresas: Array<{ id: string; nombre: string; rol: Rol }>;
  eventos: EventoResumen[];
}

export interface Etapa { id: string; clave: string; nombre: string; orden: number; esConversion: boolean; color: string }
export interface Etiqueta { id: string; nombre: string; color: string }

export interface EventoDetalle {
  id: string;
  nombre: string;
  tipo: string;
  estado: string;
  empresaId: string;
  limiteMsgsConversacion: number;
  cuotaMsgsMes: number;
  kbVersionActiva: number | null;
  empresa: { id: string; nombre: string };
  etapas: Etapa[];
  canales: Array<{ id: string; tipo: string; nombre: string; externalId: string; estado: string }>;
  miRol: Rol;
}

export interface ConvItem {
  id: string;
  estado: EstadoConv;
  etapaId: string | null;
  asignadoA: { id: string; nombre: string | null } | null;
  noLeidos: number;
  msgsBotCount: number;
  pendienteDesde: string | null;
  ultimoMensajeAt: string | null;
  contacto: { id: string; nombre: string | null; username: string | null; suprimido: boolean };
  canal: { id: string; tipo: 'instagram' | 'facebook' | 'whatsapp'; nombre: string };
  etiquetas: Etiqueta[];
  ultimoMensaje: { texto: string; autor: string; createdAt: string } | null;
}

export interface ConvDetalle extends ConvItem {
  contacto: ConvItem['contacto'] & { email: string | null; telefono: string | null; externalUserId: string; createdAt: string };
  etapa: { id: string; clave: string; nombre: string; esConversion: boolean } | null;
  alertas: Alerta[];
  memoria: Record<string, unknown>;
  limite: { usados: number; maximo: number; restantes: number };
  ventana: { estado: 'abierta' | 'human_agent' | 'cerrada'; abiertaHasta: string | null; humanAgentHasta: string | null };
}

export interface Mensaje {
  id: string;
  direccion: 'entrante' | 'saliente';
  autor: 'contacto' | 'bot' | 'asesor' | 'sistema';
  usuario: { id: string; nombre: string | null } | null;
  texto: string;
  meta: { intencion?: string; confianza?: number; kbVersion?: number; quickReplies?: string[]; tag?: string; errorEnvio?: string } | null;
  estadoEnvio: 'pendiente' | 'enviado' | 'fallido' | 'descartado' | null;
  createdAt: string;
}

export interface Alerta {
  id: string;
  tipo: TipoAlerta;
  detalle: string;
  estado: 'abierta' | 'atendida';
  conversacionId: string;
  createdAt: string;
  atendidaAt?: string | null;
  atendidaPor?: { id: string; nombre: string | null } | null;
  conversacion?: { id: string; estado: EstadoConv; contacto: { nombre: string | null; username: string | null }; canal: { tipo: string } };
}

export type EventoTiempoReal =
  | { tipo: 'mensaje.nuevo' | 'mensaje.actualizado'; conversacionId: string; mensajeId: string }
  | { tipo: 'conversacion.actualizada'; conversacionId: string }
  | { tipo: 'bot.escribiendo'; conversacionId: string; activo: boolean }
  | { tipo: 'alerta.nueva'; conversacionId: string; alertaId: string; alertaTipo: TipoAlerta }
  | { tipo: 'alertas.actualizadas' }
  | { tipo: 'kb.publicada'; version: number };
