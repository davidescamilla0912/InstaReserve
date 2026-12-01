import type { PayloadBot, ResultadoBot } from './contrato';
import { buscarPalabra, contienePalabra, dinero, norm, rellenar } from './texto';

interface Producto { id: string; nombre: string; precio: number; descripcion: string; keywords?: string[] }
interface Faq { pregunta: string; keywords?: string[]; respuesta: string }

const RE = {
  saludo: /^(hola+|buenas|buenos dias|buenas tardes|buenas noches|hey|holi|que tal)\b/,
  precio: /(precio|cuanto (vale|cuesta|es)|valor|costo|tarifa|cuanto sale|planes|cursos tienen|que tienen|opciones|entradas|boletas)/,
  horario: /(horario|a que hora|que hora|cuando (empieza|inicia|es)|fecha|dias)/,
  compra: /(inscrib|matricul|comprar|compro|quiero (el|la|las|los|ese|esa|esas|una|un|\d)|reserv|apart|separar|me interesa)/,
  gracias: /^(.{0,25}\W)?(gracias|listo|perfecto|genial|de una|ok|vale|lo pienso|chao|adios)\b/,
};
const EMAIL = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;

/**
 * Bot de reglas integrado: responde con la base de conocimiento del evento
 * mientras no conectes N8N (modo "demo" en Integración). Las reglas de
 * reclamo, pago y "hablar con un asesor" las aplica el backend antes.
 */
export function botDemo(p: PayloadBot): ResultadoBot {
  const kb = p.kb as {
    productos?: Producto[]; faqs?: Faq[]; horarios?: string; umbralConfianza?: number;
    mensajes?: Record<string, string>;
  };
  const msgs = kb.mensajes ?? {};
  const productos = kb.productos ?? [];
  const texto = p.mensaje.texto;
  const t = norm(texto).trim();
  const nombre = (p.contacto.nombre ?? '').split(' ')[0];
  const memoria = { ...p.memoria };
  const out: ResultadoBot = { respuestas: [], meta: {}, alertas: [], acciones: [], memoria };
  const decir = (s: string | undefined, quickReplies?: string[], extra: Record<string, string> = {}) =>
    s && out.respuestas.push({ texto: rellenar(s, { nombre, evento: p.evento.nombre, ...extra }), quickReplies });
  const verbo = p.evento.tipo === 'academia' ? 'Quiero inscribirme' : 'Quiero comprar';
  const productoMem = productos.find((x) => x.id === memoria.productoInteres);
  const buscarProducto = () => productos.find((x) => (x.keywords ?? []).some((k) => contienePalabra(t, k)) || contienePalabra(t, x.nombre));
  const faq = (kb.faqs ?? []).find((f) => buscarPalabra(t, f.keywords) && f.respuesta?.trim());

  // Esperando el correo para crear la cuenta / la orden
  if (memoria.esperando === 'email') {
    const email = (texto.match(EMAIL) ?? [])[0];
    if (email) {
      const prod = productoMem ?? productos[0];
      memoria.esperando = null;
      out.acciones.push({ tipo: p.evento.tipo === 'academia' ? 'crear_cuenta_e_inscribir' : 'crear_orden_entradas', etapa: 'link_pago', datos: { email, producto: prod?.nombre } });
      decir(msgs.linkPago ?? 'Listo ✅ Registré {email} para {producto}. Te enviamos el link de pago por {precio}.', ['Ya pagué', 'Tengo una duda'],
        { email, producto: prod?.nombre ?? '', precio: prod ? dinero(prod.precio) : '' });
      out.meta = { intencion: 'dar_correo', confianza: 0.93, productos: prod ? [prod.id] : [] };
      return out;
    }
    if (!RE.precio.test(t) && !faq) {
      decir('Para continuar necesito un correo válido 📧 (por ejemplo: nombre@gmail.com)');
      out.meta = { intencion: 'dar_correo', confianza: 0.6 };
      return out;
    }
  }

  const prod = buscarProducto();
  if (RE.compra.test(t) && (prod || productoMem)) {
    const pr = (prod ?? productoMem)!;
    Object.assign(memoria, { productoInteres: pr.id, esperando: 'email' });
    decir(msgs.pedirCorreo ?? '¡Genial! Compárteme tu correo 📧', undefined, { producto: pr.nombre });
    out.acciones.push({ tipo: 'mover_etapa', etapa: 'interesado' });
    out.meta = { intencion: 'compra', confianza: 0.86, productos: [pr.id] };
    return out;
  }
  if (faq) {
    decir(faq.respuesta);
    out.meta = { intencion: 'faq', confianza: 0.9 };
    return out;
  }
  if (prod) {
    memoria.productoInteres = prod.id;
    decir(`${prod.nombre}: ${prod.descripcion}\n💰 ${dinero(prod.precio)}`, [verbo, 'Ver otras opciones']);
    out.acciones.push({ tipo: 'mover_etapa', etapa: 'interesado' });
    out.meta = { intencion: 'producto', confianza: 0.88, productos: [prod.id] };
    return out;
  }
  if (RE.precio.test(t) && productos.length) {
    decir(`Estas son las opciones 👇\n${productos.map((x) => `• ${x.nombre}: ${dinero(x.precio)}`).join('\n')}\n¿Cuál te interesa?`, productos.map((x) => x.nombre).slice(0, 5));
    out.meta = { intencion: 'precio', confianza: 0.82, productos: productos.map((x) => x.id) };
    return out;
  }
  if (RE.horario.test(t) && kb.horarios) {
    decir(kb.horarios);
    out.meta = { intencion: 'horario', confianza: 0.8 };
    return out;
  }
  if (RE.saludo.test(t)) {
    decir(msgs.saludo, [...productos.slice(0, 3).map((x) => x.nombre), 'Hablar con un asesor']);
    out.meta = { intencion: 'saludo', confianza: 0.92 };
    return out;
  }
  if (t.length < 45 && RE.gracias.test(t)) {
    decir(msgs.despedida);
    out.meta = { intencion: 'cierre', confianza: 0.8 };
    return out;
  }
  decir(msgs.noEntendi, ['Ver precios', 'Hablar con un asesor']);
  out.meta = { intencion: 'desconocida', confianza: 0.32 };
  return out;
}
