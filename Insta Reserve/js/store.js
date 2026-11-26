/* =========================================================
   InstaReserve — almacén de empresas y reservas
   Prototipo: todo vive en localStorage de este navegador.
   ========================================================= */
(function (IR) {
  'use strict';
  const U = IR.utils;

  const KEYS = {
    companies: 'insta-reserve:companies:v1',
    reservations: 'insta-reserve:reservations:v1',
  };

  // Respaldo en memoria por si el navegador bloquea el almacenamiento
  const mem = {};
  function read(key) {
    try {
      const raw = localStorage.getItem(key);
      if (raw != null) return JSON.parse(raw);
    } catch (e) { /* almacenamiento bloqueado o JSON dañado */ }
    return mem[key];
  }
  function write(key, value) {
    mem[key] = value;
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* solo memoria */ }
  }

  /* ---------- Plantillas ---------- */
  const DEFAULT_MESSAGES = {
    greeting: '¡Hola! 👋 Soy el asistente de reservas de {negocio}.',
    intro: 'Te ayudo a apartar tu mesa en menos de un minuto. ¿Qué necesitas?',
    hours: 'Abrimos {horario} 🕕',
    afterFaq: '¿Te ayudo con tu reserva?',
    askPeople: '¡De una! 🙌 ¿Para cuántas personas sería?',
    askDay: 'Perfecto, mesa para {personas}. ¿Qué día quieres venir?',
    askTime: 'Estos son los horarios disponibles para {dia} 👇',
    askZone: '¿Dónde prefieres tu mesa?',
    askName: '¿A nombre de quién dejo la reserva? ✍️',
    askPhone: '¿Me compartes un número de contacto? 📲',
    invalidPeople: 'Cuéntame cuántas personas serían (por ejemplo: 4) 🙂',
    tooMany: 'Para grupos de más de {max} personas te atiende alguien del equipo. Escribe "asesor" 🙋',
    invalidPhone: 'Ese número no parece válido. ¿Me lo compartes de nuevo? 📲',
    package: 'Para grupos de {minimo} o más tenemos el {paquete}: {descripcion} 🎉',
    confirmed: '¡Listo, {nombre}! Tu mesa quedó apartada. Te enviaremos un recordatorio ese día 🎉',
    another: 'Hacer otra reserva',
    handoff: 'Te comunico con alguien del equipo 🙋 En breve te responden por aquí.',
  };

  const defaultSteps = () => [
    { key: 'people', on: true },
    { key: 'day', on: true },
    { key: 'time', on: true },
    { key: 'zone', on: true },
    { key: 'name', on: true },
    { key: 'phone', on: false },
  ];

  const handleFrom = (name) => U.norm(name).replace(/[^a-z0-9._]+/g, '').slice(0, 24) || 'negocio';
  const prefixFrom = (name) => (U.norm(name).replace(/[^a-z]/g, '').slice(0, 3) || 'rsv').toUpperCase();

  /** Empresa genérica (restaurante / café) para clientes nuevos */
  function template(name = 'Nueva empresa', category = 'Restaurante') {
    return {
      id: U.uid(),
      slug: U.slugify(name),
      status: 'borrador',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      brand: {
        name, handle: handleFrom(name), category,
        logoLetter: (name.trim()[0] || 'N').toUpperCase(),
        accent: '#3e6ff6', accent2: '#c33be6',
      },
      landing: {
        eyebrow: 'Reservas abiertas todos los días',
        title: `Tu mesa en ${name}, *a un DM* de distancia.`,
        lead: 'Escríbenos por Instagram y confirma tu reserva en segundos. Sin llamadas, sin formularios y sin esperar respuesta.',
        finalTitle: `¿Listo para visitarnos en ${name}?`,
        finalLead: 'Mándanos un DM y tu mesa queda apartada al instante.',
        marquee: ['Reservas por DM', 'Respuesta en segundos', 'Grupos', 'Eventos privados'],
        features: [
          { icon: '🔔', text: 'Recordatorios el día de la reserva' },
          { icon: '🔁', text: 'Cambios y reprogramaciones por chat' },
          { icon: '👥', text: 'Reservas para grupos' },
          { icon: '🙋', text: 'El equipo puede tomar el chat cuando quiera' },
        ],
      },
      hours: { text: 'lunes a domingo de 12:00 p. m. a 10:00 p. m.', openDays: [0, 1, 2, 3, 4, 5, 6] },
      booking: {
        steps: defaultSteps(),
        peopleOptions: ['1', '2', '4', '6+'],
        maxPeople: 20,
        timeSlots: ['12:30 p. m.', '2:00 p. m.', '7:00 p. m.', '8:30 p. m.'],
        zones: ['Interior', 'Terraza'],
        codePrefix: prefixFrom(name),
      },
      bot: {
        name: 'InstaReserve',
        quickStart: ['Quiero reservar', 'Ver horarios'],
        messages: { ...DEFAULT_MESSAGES },
        faqs: [],
        packages: [],
        handoffKeywords: ['asesor', 'humano', 'agente'],
      },
      demoChats: [
        {
          name: 'Carolina Díaz', handle: 'caro.diaz', hue: 200, story: true,
          script: [
            { from: 'in', text: 'Hola! tienen mesa para mañana? 🙌' },
            { from: 'out', text: '¡Hola Carolina! Bienvenida a {negocio}. ¿Para cuántas personas sería?' },
            { from: 'in', text: 'Para 2' },
            { from: 'out', text: 'Mañana tengo estos horarios disponibles:', options: ['12:30 p. m.', '7:00 p. m.', '8:30 p. m.'] },
            { from: 'in', text: 'A las 7 porfa', pick: 2 },
            { from: 'out', text: '¿A nombre de quién la dejo?' },
            { from: 'in', text: 'Carolina Díaz' },
            { from: 'card', card: { name: 'Carolina Díaz', people: 2, day: 'mañana', time: '7:00 p. m.', zone: 'Interior' } },
            { from: 'in', text: 'Gracias!! 😍' },
          ],
        },
        {
          name: 'Julián Rojas', handle: 'julian.rojas', hue: 30,
          script: [
            { from: 'in', text: 'Buenas, a qué hora abren?' },
            { from: 'out', text: 'Abrimos {horario} 🕕 ¿Te gustaría reservar?' },
            { from: 'in', text: 'Sí, para 4 el {sábado}' },
            { from: 'out', text: '¿Prefieren interior o terraza?', options: ['Interior', 'Terraza'] },
            { from: 'in', text: 'Terraza', pick: 2 },
            { from: 'out', text: 'Perfecto. ¿Qué hora te queda mejor?', options: ['12:30 p. m.', '2:00 p. m.'] },
            { from: 'in', text: '12:30', pick: 1 },
            { from: 'card', card: { name: 'Julián Rojas', people: 4, day: 'sábado', time: '12:30 p. m.', zone: 'Terraza' } },
            { from: 'in', text: 'Excelente 🙌' },
          ],
        },
      ],
    };
  }

  /** Díscolo: el ejemplo original de la landing */
  function discoloSeed() {
    const c = template('Díscolo', 'Bar · Club');
    Object.assign(c, { id: 'discolo', slug: 'discolo', status: 'activo' });
    c.brand = { name: 'Díscolo', handle: 'discolo', category: 'Bar · Club', logoLetter: 'D', accent: '#ff4d2e', accent2: '#ffb23f' };
    c.landing = {
      eyebrow: 'Reservas abiertas · Jueves a sábado',
      title: 'Tu mesa en Díscolo, *a un DM* de distancia.',
      lead: 'Escríbenos por Instagram y confirma tu reserva en segundos. Sin llamadas, sin formularios y sin esperar a que alguien te conteste.',
      finalTitle: '¿Listo para tu próxima noche en Díscolo?',
      finalLead: 'Mándanos un DM y tu mesa queda apartada antes de que termines de vestirte.',
      marquee: ['Reservas por DM', 'Respuesta en segundos', 'Cumpleaños', 'DJ sets', 'Terraza', 'Grupos grandes'],
      features: [
        { icon: '🔔', text: 'Recordatorios el día de la reserva' },
        { icon: '🔁', text: 'Cambios y reprogramaciones por chat' },
        { icon: '🎂', text: 'Paquetes para cumpleaños y grupos' },
        { icon: '🙋', text: 'El equipo puede tomar el chat cuando quiera' },
      ],
    };
    c.hours = { text: 'jueves a sábado de 6:00 p. m. a 2:00 a. m.', openDays: [4, 5, 6] };
    c.booking = {
      steps: defaultSteps(),
      peopleOptions: ['2', '4', '6', '8+'],
      maxPeople: 40,
      timeSlots: ['8:00 p. m.', '9:30 p. m.', '11:00 p. m.'],
      zones: ['Terraza', 'Interior', 'Cerca de la pista'],
      codePrefix: 'DSC',
    };
    c.bot.quickStart = ['Quiero reservar', 'Ver horarios', '¿Hay DJ?'];
    c.bot.faqs = [
      { keywords: ['dj', 'musica', 'fiesta', 'cover', 'evento'], answer: '¡Sí! Viernes y sábado hay DJ set desde las 10:00 p. m. 🎧 Si reservas mesa, el cover va incluido.' },
      { keywords: ['vegano', 'vegana', 'vegetariano'], answer: '¡Sí! Los platos veganos están marcados con 🌱 en la carta.' },
    ];
    c.bot.packages = [
      { name: 'Combo Cumpleaños', minPeople: 8, description: 'mesa VIP, botella de bienvenida y postre con vela para el cumpleañero' },
    ];
    c.demoChats = [
      {
        name: 'Valentina Ríos', handle: 'vale.rios', hue: 330, story: true,
        script: [
          { from: 'in', text: 'Holaa! 👋 quería reservar para este sábado' },
          { from: 'out', text: '¡Hola Valentina! 🙌 Bienvenida a {negocio}. ¿Para cuántas personas sería la reserva?' },
          { from: 'in', text: 'Somos 6' },
          { from: 'out', text: 'Genial. Para el {sábado} tengo mesa para 6 en estos horarios:', options: ['8:00 p. m.', '9:30 p. m.', '11:00 p. m.'] },
          { from: 'in', text: '9:30 porfa 🙏', pick: 2 },
          { from: 'out', text: '¿Prefieren terraza o zona interior?', options: ['Terraza', 'Interior'] },
          { from: 'in', text: 'Terraza 🌙', pick: 1 },
          { from: 'out', text: 'Perfecto. ¿A nombre de quién dejo la reserva? Si quieres, compárteme un número de contacto 📲' },
          { from: 'in', text: 'Valentina Ríos · 300 123 4567' },
          { from: 'card', card: { name: 'Valentina Ríos', people: 6, day: 'sábado', time: '9:30 p. m.', zone: 'Terraza' } },
          { from: 'out', text: 'Te enviaremos un recordatorio ese día. ¡Nos vemos! 🎉' },
          { from: 'in', text: 'Graciaaas 😍' },
        ],
      },
      {
        name: 'Andrés Mejía', handle: 'andresmejia_', hue: 200,
        script: [
          { from: 'in', text: 'Buenas! quiero celebrar mi cumple el viernes 🎂' },
          { from: 'out', text: '¡Qué buen plan, Andrés! 🥳 ¿Cuántos invitados serían?' },
          { from: 'in', text: 'Unos 10 más o menos' },
          { from: 'out', text: 'Para grupos de 8 o más tenemos el Combo Cumpleaños: mesa VIP, botella de bienvenida y postre con vela para el cumpleañero. ¿Te lo agrego?', options: ['Sí, agrégalo', 'Solo la mesa'] },
          { from: 'in', text: 'Sí de una!! 🔥', pick: 1 },
          { from: 'out', text: '¿A qué hora llegarían el {viernes}?', options: ['8:00 p. m.', '10:00 p. m.'] },
          { from: 'in', text: '10 pm', pick: 2 },
          { from: 'out', text: '¿A nombre de quién la dejo?' },
          { from: 'in', text: 'Andrés Mejía' },
          { from: 'card', card: { name: 'Andrés Mejía', people: 10, day: 'viernes', time: '10:00 p. m.', zone: 'VIP · Combo cumpleaños' } },
          { from: 'out', text: 'Listo 🎉 Le avisamos al equipo para tener todo preparado cuando lleguen.' },
          { from: 'in', text: 'Crack, gracias 🙌' },
        ],
      },
      {
        name: 'Laura Gómez', handle: 'laugomez', hue: 150, story: true,
        script: [
          { from: 'in', text: 'Hola! a qué hora abren hoy?' },
          { from: 'out', text: '¡Hola Laura! Hoy abrimos de 6:00 p. m. a 2:00 a. m. 🕕 ¿Te gustaría reservar?' },
          { from: 'in', text: 'Sí, para 2 personas, tipo 8' },
          { from: 'out', text: 'Para hoy a las 8:00 p. m. me queda una mesa en interior. ¿Te la aparto?', options: ['Sí, apártala', 'Otra hora'] },
          { from: 'in', text: 'Sí porfa', pick: 1 },
          { from: 'out', text: '¿A nombre de quién?' },
          { from: 'in', text: 'Laura Gómez' },
          { from: 'card', card: { name: 'Laura Gómez', people: 2, day: 'hoy', time: '8:00 p. m.', zone: 'Interior' } },
          { from: 'in', text: 'Tienen opciones veganas? 🌱' },
          { from: 'out', text: '¡Sí! Los platos veganos están marcados con 🌱 en la carta, y varios cócteles se pueden preparar sin lácteos.' },
          { from: 'in', text: 'Perfecto ❤️' },
        ],
      },
      {
        name: 'Camilo Torres', handle: 'camitorres', hue: 30,
        script: [
          { from: 'in', text: 'Hola, tengo una reserva para el viernes pero necesito moverla 😅' },
          { from: 'out', text: '¡Claro, Camilo! Encontré tu reserva: viernes · 4 personas · 9:00 p. m. ¿Para qué día la movemos?', options: ['Sábado', 'Próximo jueves'] },
          { from: 'in', text: 'Para el sábado', pick: 1 },
          { from: 'out', text: 'El {sábado} a las 9:00 p. m. está disponible ✅ ¿Mantengo las 4 personas?' },
          { from: 'in', text: 'Sí, igual' },
          { from: 'card', card: { name: 'Camilo Torres', people: 4, day: 'sábado', time: '9:00 p. m.', zone: 'Interior', status: 'Reprogramada' } },
          { from: 'in', text: 'Mil gracias!' },
        ],
      },
      {
        name: 'Sofía Herrera', handle: 'sofi.herrera', hue: 280, story: true,
        script: [
          { from: 'in', text: 'Hey! el sábado hay DJ? 🎧' },
          { from: 'out', text: '¡Sí! Este sábado hay DJ set desde las 10:00 p. m. 🔥 Si reservas mesa, el cover va incluido.' },
          { from: 'in', text: 'Buenísimo, entonces reservo para 3' },
          { from: 'out', text: '¿A qué hora llegan?', options: ['8:00 p. m.', '9:30 p. m.', '11:00 p. m.'] },
          { from: 'in', text: 'Tipo 11', pick: 3 },
          { from: 'out', text: '¿Terraza o cerca de la pista?', options: ['Terraza', 'Cerca de la pista'] },
          { from: 'in', text: 'Cerca de la pista obvio 💃', pick: 2 },
          { from: 'out', text: '¿A nombre de quién?' },
          { from: 'in', text: 'Sofía Herrera' },
          { from: 'card', card: { name: 'Sofía Herrera', people: 3, day: 'sábado', time: '11:00 p. m.', zone: 'Cerca de la pista' } },
          { from: 'in', text: '🔥🔥🔥' },
        ],
      },
      {
        name: 'Martín Duque', handle: 'martin.dq', hue: 190, static: true, hoursAgo: 3,
        script: [
          { from: 'in', text: 'Anoche la pasamos increíble, gracias! 🙌' },
          { from: 'out', text: '¡Gracias a ti, Martín! Te esperamos pronto 🖤' },
        ],
      },
      {
        name: 'Daniela Pardo', handle: 'dani.pardo', hue: 350, story: true, static: true, hoursAgo: 7,
        script: [{ from: 'in', text: 'Reaccionó a tu historia: 🔥' }],
      },
    ];
    return c;
  }

  /** Completa campos que falten (p. ej. en un JSON importado de una versión anterior) */
  function withDefaults(c) {
    const base = template((c && c.brand && c.brand.name) || 'Empresa');
    const merge = (b, o) => {
      if (Array.isArray(b) || Array.isArray(o)) return o !== undefined ? o : b;
      if (b && typeof b === 'object' && o && typeof o === 'object') {
        const out = { ...b };
        Object.keys(o).forEach((k) => { out[k] = merge(b[k], o[k]); });
        return out;
      }
      return o !== undefined ? o : b;
    };
    const out = merge(base, c || {});
    out.bot.messages = { ...DEFAULT_MESSAGES, ...(out.bot.messages || {}) };
    return out;
  }

  /* ---------- Empresas ---------- */
  function companies() {
    let list = read(KEYS.companies);
    if (!Array.isArray(list)) {
      list = [discoloSeed()];
      write(KEYS.companies, list);
    }
    return list;
  }
  const writeCompanies = (list) => write(KEYS.companies, list);

  const listCompanies = () => companies().map(withDefaults);
  const getCompany = (slugOrId) => {
    const c = companies().find((x) => x.slug === slugOrId || x.id === slugOrId);
    return c ? withDefaults(c) : null;
  };

  function uniqueSlug(base, exceptId) {
    const list = companies();
    const root = U.slugify(base);
    let slug = root;
    let n = 2;
    while (list.some((c) => c.slug === slug && c.id !== exceptId)) slug = `${root}-${n++}`;
    return slug;
  }

  function saveCompany(c) {
    const list = companies();
    c.updatedAt = Date.now();
    const i = list.findIndex((x) => x.id === c.id);
    if (i >= 0) list[i] = U.clone(c); else list.push(U.clone(c));
    writeCompanies(list);
    return c;
  }

  function createCompany({ name, category, fromId } = {}) {
    name = (name || '').trim() || 'Nueva empresa';
    let c;
    const src = fromId && getCompany(fromId);
    if (src) {
      // Copia la configuración y cambia el nombre en los textos
      const oldName = JSON.stringify(src.brand.name).slice(1, -1);
      const newName = JSON.stringify(name).slice(1, -1);
      c = JSON.parse(JSON.stringify(src).split(oldName).join(newName));
      c.brand.handle = handleFrom(name);
      c.brand.logoLetter = name[0].toUpperCase();
      c.booking.codePrefix = prefixFrom(name);
      if (category) c.brand.category = category;
    } else {
      c = template(name, category || 'Restaurante');
    }
    c.id = U.uid();
    c.slug = uniqueSlug(name);
    c.status = 'borrador';
    c.createdAt = Date.now();
    return saveCompany(c);
  }

  function duplicateCompany(id) {
    const src = getCompany(id);
    if (!src) return null;
    const c = U.clone(src);
    c.id = U.uid();
    c.brand.name += ' (copia)';
    c.slug = uniqueSlug(c.brand.name);
    c.status = 'borrador';
    c.createdAt = Date.now();
    return saveCompany(c);
  }

  function deleteCompany(id) {
    writeCompanies(companies().filter((c) => c.id !== id));
    write(KEYS.reservations, reservations().filter((r) => r.companyId !== id));
  }

  /* ---------- Reservas ---------- */
  function reservations() {
    const list = read(KEYS.reservations);
    return Array.isArray(list) ? list : [];
  }
  const listReservations = (companyId) => reservations()
    .filter((r) => !companyId || r.companyId === companyId)
    .sort((a, b) => b.createdAt - a.createdAt);

  function addReservation(r) {
    const list = reservations();
    const item = { status: 'Confirmada', ...r, id: U.uid(), createdAt: Date.now() };
    list.push(item);
    write(KEYS.reservations, list);
    return item;
  }

  function updateReservation(id, patch) {
    const list = reservations();
    const r = list.find((x) => x.id === id);
    if (r) { Object.assign(r, patch); write(KEYS.reservations, list); }
    return r;
  }

  function clearReservations(companyId) {
    write(KEYS.reservations, companyId ? reservations().filter((r) => r.companyId !== companyId) : []);
  }

  /* ---------- Exportar / importar ---------- */
  function exportData(companyId) {
    if (companyId) {
      return JSON.stringify({ type: 'insta-reserve-company', version: 1, company: getCompany(companyId) }, null, 2);
    }
    return JSON.stringify({ type: 'insta-reserve-backup', version: 1, companies: listCompanies(), reservations: reservations() }, null, 2);
  }

  function importData(text) {
    const data = JSON.parse(text);
    const incoming = data.companies || (data.company ? [data.company] : Array.isArray(data) ? data : data.brand ? [data] : null);
    if (!incoming) throw new Error('El archivo no tiene el formato de InstaReserve.');
    const list = companies();
    incoming.forEach((raw) => {
      const c = withDefaults(raw);
      if (!c.id) c.id = U.uid();
      const i = list.findIndex((x) => x.id === c.id);
      if (i >= 0) {
        list[i] = c;
      } else {
        let slug = U.slugify(c.slug || c.brand.name);
        let n = 2;
        const root = slug;
        while (list.some((x) => x.slug === slug)) slug = `${root}-${n++}`;
        c.slug = slug;
        list.push(c);
      }
    });
    writeCompanies(list);
    if (Array.isArray(data.reservations)) {
      const res = reservations();
      data.reservations.forEach((r) => { if (!res.some((x) => x.id === r.id)) res.push(r); });
      write(KEYS.reservations, res);
    }
    return incoming.length;
  }

  function resetAll() {
    writeCompanies([discoloSeed()]);
    write(KEYS.reservations, []);
  }

  IR.store = {
    KEYS, DEFAULT_MESSAGES, template,
    listCompanies, getCompany, saveCompany, createCompany, duplicateCompany, deleteCompany, uniqueSlug,
    listReservations, addReservation, updateReservation, clearReservations,
    exportData, importData, resetAll,
  };
})(window.IR);
