import { TipoEvento } from '@prisma/client';

/** Etapas del pipeline con las que nace cada evento (editables después). */
export function etapasPlantilla(tipo: TipoEvento) {
  return [
    { clave: 'nuevo', nombre: 'Nuevo', color: '#9a96a3' },
    { clave: 'interesado', nombre: 'Interesado', color: '#2a62d8' },
    { clave: 'link_pago', nombre: 'Link de pago enviado', color: '#a86400' },
    { clave: 'pago', nombre: tipo === 'evento' ? 'Compró' : 'Pagó', color: '#148a50', esConversion: true },
    { clave: 'reclamo', nombre: 'Reclamo', color: '#c9302c' },
    { clave: 'perdido', nombre: 'Perdido', color: '#6b6775' },
  ].map((e, orden) => ({ esConversion: false, ...e, orden }));
}

export const ETIQUETAS_BASE = [
  { nombre: 'VIP', color: '#7b3cf6', clave: 'vip' },
  { nombre: 'Reclamo', color: '#c9302c', clave: 'reclamo' },
  { nombre: 'Seguimiento', color: '#a86400', clave: 'seguimiento' },
  { nombre: 'Grupo / empresa', color: '#2a62d8', clave: 'grupo' },
];

/**
 * Base de conocimiento inicial (versión 1). Es el documento que N8N recibe en
 * GET /bot/v1/eventos/{id}/contexto. Su estructura se valida en la fase (g).
 */
export function kbPlantilla(nombreEvento: string, tipo: TipoEvento) {
  const verbo = tipo === 'academia' ? 'inscribirte' : 'comprar tus entradas';
  return {
    tono: 'Cercano y profesional. Tutea, máximo 2 emojis por mensaje. Nunca promete precios, descuentos ni fechas que no estén en esta base.',
    avisoPrivacidad: `Al escribirnos aceptas el tratamiento de tus datos personales según nuestra política (Ley 1581 de 2012).`,
    horarios: '',
    politicas: '',
    productos: [] as Array<{ id: string; nombre: string; precio: number; descripcion: string; keywords: string[] }>,
    faqs: [] as Array<{ pregunta: string; keywords: string[]; respuesta: string }>,
    handoffKeywords: ['asesor', 'humano', 'persona', 'agente'],
    alertas: {
      reclamo: ['reclamo', 'queja', 'estafa', 'fraude', 'pesimo', 'denuncia', 'abogado'],
      pago: ['ya pague', 'pague', 'transferi', 'comprobante', 'me cobraron', 'doble cobro'],
      personalizadas: [] as string[],
    },
    umbralConfianza: 0.5,
    mensajes: {
      saludo: `¡Hola {nombre}! 👋 Soy el asistente de ${nombreEvento}. ¿En qué te ayudo?`,
      handoff: 'Te comunico con una persona del equipo 🙋 En breve te responde por aquí.',
      reclamo: 'Lamento mucho lo que pasó, {nombre}. Ya le pasé tu caso a una persona del equipo 🙏',
      pago: 'Gracias por avisar. Una persona del equipo verifica tu pago y te escribe por aquí.',
      pedirCorreo: `¡Genial! Para ${verbo} compárteme tu correo 📧`,
      noEntendi: 'No estoy seguro de haberte entendido 🤔 ¿Quieres ver opciones o hablar con un asesor?',
      despedida: '¡Con gusto, {nombre}! Aquí estoy si necesitas algo más.',
    },
  };
}
