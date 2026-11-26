/* =========================================================
   InstaReserve — Portal interno
   Rutas:  #/                      → empresas
           #/empresa/<slug>/<tab>  → editor (marca, reservas, automatizacion, chats, publicar)
           #/reservas              → todas las reservas
   ========================================================= */
(() => {
  'use strict';
  const U = IR.utils;
  const S = IR.store;
  const esc = U.esc;
  const attr = (v) => esc(v ?? '');
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const view = $('#view');
  const STALE = Symbol('stale');

  const ICON = {
    up: '<svg class="icon" viewBox="0 0 24 24"><path d="m18 15-6-6-6 6"/></svg>',
    down: '<svg class="icon" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
    trash: '<svg class="icon" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/></svg>',
    copy: '<svg class="icon" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  };

  const TABS = [
    { key: 'marca', label: 'Marca y landing' },
    { key: 'reservas', label: 'Reservas' },
    { key: 'automatizacion', label: 'Automatización' },
    { key: 'chats', label: 'Chats demo' },
    { key: 'publicar', label: 'Publicar' },
  ];
  const STEP_META = {
    people: { label: 'Personas', desc: 'Cuántas personas vienen', msg: 'askPeople' },
    day: { label: 'Día', desc: 'Solo días abiertos', msg: 'askDay' },
    time: { label: 'Hora', desc: 'Franjas horarias configuradas', msg: 'askTime' },
    zone: { label: 'Zona', desc: 'Dónde quieren la mesa', msg: 'askZone' },
    name: { label: 'Nombre', desc: 'Texto libre', msg: 'askName' },
    phone: { label: 'Teléfono', desc: 'Valida al menos 7 dígitos', msg: 'askPhone' },
  };
  const STATUSES = ['Confirmada', 'Reprogramada', 'Llegó', 'No asistió', 'Cancelada'];
  const DAY_BTNS = [[1, 'L'], [2, 'M'], [3, 'X'], [4, 'J'], [5, 'V'], [6, 'S'], [0, 'D']];
  const DAY_KEYS = ['hoy', 'mañana', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
  const NEW_ITEMS = {
    faq: () => ({ keywords: [], answer: '' }),
    pkg: () => ({ name: '', minPeople: 8, description: '' }),
    feat: () => ({ icon: '✨', text: '' }),
    chat: () => ({ name: 'Nuevo cliente', handle: 'cliente', hue: Math.floor(Math.random() * 360), story: false, script: [{ from: 'in', text: 'Hola! quiero hacer una reserva' }] }),
    in: () => ({ from: 'in', text: '' }),
    out: () => ({ from: 'out', text: '' }),
    card: () => ({ from: 'card', card: { name: '', people: 2, day: 'sábado', time: '', zone: '', status: 'Confirmada' } }),
  };

  let editing = null;   // { company, tab } — la empresa abierta en el editor
  let saveTimer = null;
  let preview = null;   // estado de la vista previa del bot
  let pvRun = 0;
  let lastViewKey = '';
  const resFilter = { company: '', status: '', q: '' };

  /* =========================================================
     Utilidades de la interfaz
     ========================================================= */
  const landingHref = (c) => `index.html?empresa=${encodeURIComponent(c.slug)}`;
  const landingUrl = (c) => new URL(landingHref(c), location.href).href;
  const statusChip = (s) => (s === 'activo' ? '<span class="status on">Activo</span>' : '<span class="status off">Borrador</span>');
  const kpi = (n, label) => `<div class="kpi"><strong>${n}</strong><span>${label}</span></div>`;

  function toast(text, isError) {
    const t = document.createElement('div');
    t.className = 'toast' + (isError ? ' err' : '');
    t.textContent = text;
    $('#toasts').appendChild(t);
    setTimeout(() => t.classList.add('out'), 2600);
    setTimeout(() => t.remove(), 3000);
  }

  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  function copyText(text, input) {
    const fallback = () => {
      if (input) { input.select(); document.execCommand('copy'); }
      toast('Enlace copiado');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast('Enlace copiado'), fallback);
    } else fallback();
  }

  /* ---------- Controles de formulario ---------- */
  function inp(path, value, o = {}) {
    return `<input class="in ${o.cls || ''}" data-path="${path}"${o.type ? ` data-type="${o.type}"` : ''}${o.num ? ' type="number" min="0"' : ''}
      value="${attr(value)}"${o.ph ? ` placeholder="${attr(o.ph)}"` : ''}${o.max ? ` maxlength="${o.max}"` : ''}${o.style ? ` style="${o.style}"` : ''}>`;
  }
  const area = (path, value, rows = 2, ph = '') =>
    `<textarea class="in" data-path="${path}" rows="${rows}"${ph ? ` placeholder="${attr(ph)}"` : ''}>${esc(value ?? '')}</textarea>`;
  const fld = (label, control, hint = '') =>
    `<label class="fld"><span class="fld-label">${label}</span>${control}${hint ? `<span class="hint">${hint}</span>` : ''}</label>`;
  const fldDiv = (label, control, hint = '') =>
    `<div class="fld"><span class="fld-label">${label}</span>${control}${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
  const colorIn = (path, v) =>
    `<div class="color-in"><input type="color" data-path="${path}" value="${attr(v)}" aria-label="Elegir color">${inp(path, v, { max: 7, type: 'color-text' })}</div>`;
  const delBtn = (list, i, label = 'Eliminar') =>
    `<button class="icon-btn danger" type="button" data-act="list-del" data-list="${list}" data-i="${i}" title="${label}" aria-label="${label}">${ICON.trash}</button>`;
  const moveBtns = (list, i, n) =>
    `<button class="icon-btn" type="button" data-act="list-up" data-list="${list}" data-i="${i}" ${i === 0 ? 'disabled' : ''} title="Subir" aria-label="Subir">${ICON.up}</button>
     <button class="icon-btn" type="button" data-act="list-down" data-list="${list}" data-i="${i}" ${i === n - 1 ? 'disabled' : ''} title="Bajar" aria-label="Bajar">${ICON.down}</button>`;

  function chips(path, items, ph = 'Escribe y presiona Enter') {
    return `<div class="chips" data-chips="${path}" data-ph="${attr(ph)}">
      ${(items || []).map((t, i) => `<span class="chip">${esc(t)}<button type="button" data-act="chip-del" data-list="${path}" data-i="${i}" aria-label="Quitar ${attr(t)}">×</button></span>`).join('')}
      <input class="chip-in" data-chip-add="${path}" placeholder="${attr(ph)}" aria-label="Agregar elemento">
    </div>`;
  }

  /* =========================================================
     Guardado automático
     ========================================================= */
  function setSaveState(saving) {
    const el = $('#saveState');
    if (!el) return;
    el.textContent = saving ? 'Guardando…' : 'Guardado ✓';
    el.classList.toggle('saving', saving);
  }
  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!editing) return;
    S.saveCompany(editing.company);
    setSaveState(false);
  }
  function changed() {
    setSaveState(true);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 450);
  }
  const flushSave = () => { if (saveTimer) saveNow(); };
  window.addEventListener('beforeunload', flushSave);

  /* =========================================================
     Router
     ========================================================= */
  function route() {
    flushSave();
    const parts = location.hash.replace(/^#\/?/, '').split('/').map((p) => decodeURIComponent(p));
    let nav = 'empresas';
    let key;
    if (parts[0] === 'empresa' && parts[1]) {
      key = 'empresa:' + parts[1];
      renderEditor(parts[1], parts[2] || 'marca');
    } else if (parts[0] === 'reservas') {
      nav = 'reservas';
      key = 'reservas';
      renderReservas();
    } else {
      key = 'empresas';
      renderEmpresas();
    }
    if (key !== lastViewKey) window.scrollTo(0, 0);
    lastViewKey = key;
    $$('.side-nav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === nav));
  }

  /* =========================================================
     Vista: Empresas
     ========================================================= */
  function companyCard(c, count) {
    const steps = c.booking.steps.filter((s) => s.on).length;
    return `<article class="company-card" style="--c1:${attr(c.brand.accent)};--c2:${attr(c.brand.accent2)}">
      <div class="cc-band"></div>
      <div class="cc-body">
        <div class="cc-top">
          <span class="cc-logo">${esc(c.brand.logoLetter)}</span>
          <div><h3>${esc(c.brand.name)}</h3><span>@${esc(c.brand.handle)} · ${esc(c.brand.category)}</span></div>
          ${statusChip(c.status)}
        </div>
        <dl class="cc-stats">
          <div><dt>Reservas</dt><dd>${count}</dd></div>
          <div><dt>Pasos del bot</dt><dd>${steps}</dd></div>
          <div><dt>FAQs</dt><dd>${c.bot.faqs.length}</dd></div>
        </dl>
        <div class="cc-actions">
          <a class="btn primary sm" href="#/empresa/${encodeURIComponent(c.slug)}">Configurar</a>
          <a class="btn ghost sm" href="${landingHref(c)}" target="_blank" rel="noopener">Landing ↗</a>
          <span class="spacer"></span>
          <button class="icon-btn" type="button" data-act="dup" data-id="${c.id}" title="Duplicar" aria-label="Duplicar ${attr(c.brand.name)}">${ICON.copy}</button>
          <button class="icon-btn danger" type="button" data-act="del" data-id="${c.id}" title="Eliminar" aria-label="Eliminar ${attr(c.brand.name)}">${ICON.trash}</button>
        </div>
      </div>
    </article>`;
  }

  function renderEmpresas() {
    editing = null;
    preview = null;
    const list = S.listCompanies();
    const res = S.listReservations();
    const people = res.filter((r) => !/cancel|no asist/i.test(r.status)).reduce((s, r) => s + (Number(r.people) || 0), 0);
    view.innerHTML = `
      <header class="page-head">
        <div><h1>Empresas</h1><p>Clientes a los que les prestan el servicio de reservas por Instagram.</p></div>
        <div class="actions">
          <button class="btn ghost" type="button" data-act="import">Importar JSON</button>
          <button class="btn ghost" type="button" data-act="export-all">Exportar todo</button>
          <button class="btn primary" type="button" data-act="new">+ Nueva empresa</button>
        </div>
      </header>
      <section class="kpis">
        ${kpi(list.length, 'empresas')}
        ${kpi(list.filter((c) => c.status === 'activo').length, 'activas')}
        ${kpi(res.length, 'reservas registradas')}
        ${kpi(people, 'personas esperadas')}
      </section>
      <section class="company-grid">
        ${list.map((c) => companyCard(c, res.filter((r) => r.companyId === c.id).length)).join('')}
        <button class="new-card" type="button" data-act="new"><b>+</b>Nueva empresa</button>
      </section>`;
  }

  /* =========================================================
     Vista: Editor de empresa
     ========================================================= */
  function ehMain(c) {
    return `<span class="cc-logo sm" style="--c1:${attr(c.brand.accent)}">${esc(c.brand.logoLetter)}</span>
      <div><h1>${esc(c.brand.name)}</h1><span>@${esc(c.brand.handle)} · ${esc(c.brand.category)}</span></div>`;
  }

  function renderEditor(slug, tab) {
    if (!TABS.some((t) => t.key === tab)) tab = 'marca';
    const c = editing && editing.company.slug === slug ? editing.company : S.getCompany(slug);
    if (!c) {
      editing = null;
      view.innerHTML = '<div class="empty"><strong>No encontramos esa empresa</strong><p>Puede que se haya eliminado.</p><p style="margin-top:14px"><a class="btn ghost" href="#/">Volver a empresas</a></p></div>';
      return;
    }
    if (!editing || editing.company.id !== c.id) {
      editing = { company: c };
      preview = null;
    }
    editing.tab = tab;

    view.innerHTML = `
      <header class="editor-head">
        <a class="back" href="#/">← Empresas</a>
        <div class="eh-main" id="ehMain">${ehMain(c)}</div>
        <div class="eh-actions">
          <span class="save-state" id="saveState">Guardado ✓</span>
          <select class="in sm" data-path="status" style="width:auto" aria-label="Estado">
            <option value="activo" ${c.status === 'activo' ? 'selected' : ''}>Activo</option>
            <option value="borrador" ${c.status !== 'activo' ? 'selected' : ''}>Borrador</option>
          </select>
          <a class="btn ghost" id="ehLanding" href="${landingHref(c)}" target="_blank" rel="noopener">Abrir landing ↗</a>
        </div>
      </header>
      <nav class="tabs" aria-label="Secciones">
        ${TABS.map((t) => `<a href="#/empresa/${encodeURIComponent(c.slug)}/${t.key}" class="${t.key === tab ? 'active' : ''}">${t.label}</a>`).join('')}
      </nav>
      <div class="editor-grid">
        <div class="editor-form" id="editorForm">${TAB_RENDER[tab](c)}</div>
        <aside class="preview" id="preview"></aside>
      </div>`;
    mountPreview();
  }

  function rerenderTab() {
    const f = $('#editorForm');
    if (f && editing) f.innerHTML = TAB_RENDER[editing.tab](editing.company);
  }

  function updateHeader() {
    const c = editing.company;
    const m = $('#ehMain');
    if (m) m.innerHTML = ehMain(c);
    const l = $('#ehLanding');
    if (l) l.href = landingHref(c);
    pvRenderTop();
  }

  /* ---------- Pestaña: Marca y landing ---------- */
  function tabMarca(c) {
    return `
      <section class="card">
        <div class="card-head"><div><h2>Identidad</h2><p>Cómo se ve la empresa en su landing y en el chat.</p></div></div>
        <div class="grid-2">
          ${fld('Nombre del negocio', inp('brand.name', c.brand.name, { max: 40 }))}
          ${fld('Usuario de Instagram', `<div class="prefix-in"><span>@</span>${inp('brand.handle', c.brand.handle, { type: 'handle', max: 30 })}</div>`)}
          ${fld('Categoría', inp('brand.category', c.brand.category, { max: 40 }))}
          ${fld('Letra del logo', inp('brand.logoLetter', c.brand.logoLetter, { max: 2 }))}
          ${fld('Color principal', colorIn('brand.accent', c.brand.accent), 'Botones y resaltados.')}
          ${fld('Color secundario', colorIn('brand.accent2', c.brand.accent2), 'Degradado del titular.')}
          ${fld('Nombre del asistente', inp('bot.name', c.bot.name, { max: 30 }), 'Aparece como “… está respondiendo”.')}
        </div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>Textos de la landing</h2><p>Inicio y cierre de la página pública.</p></div></div>
        <div class="stack">
          ${fld('Etiqueta superior', inp('landing.eyebrow', c.landing.eyebrow, { max: 60 }))}
          ${fld('Titular', inp('landing.title', c.landing.title, { max: 90 }), 'Encierra entre <code>*asteriscos*</code> la parte que va resaltada.')}
          ${fld('Descripción', area('landing.lead', c.landing.lead, 3))}
          ${fldDiv('Frases de la cinta animada', chips('landing.marquee', c.landing.marquee, 'Agrega una frase y presiona Enter'))}
          <div class="grid-2">
            ${fld('Título final', inp('landing.finalTitle', c.landing.finalTitle))}
            ${fld('Texto final', inp('landing.finalLead', c.landing.finalLead))}
          </div>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>Beneficios</h2><p>Lista que aparece en “Cómo funciona”.</p></div></div>
        <div class="rows">
          ${c.landing.features.map((f, i) => `<div class="row-item row-feat">
            ${inp(`landing.features.${i}.icon`, f.icon, { max: 4 })}
            ${inp(`landing.features.${i}.text`, f.text, { ph: 'Texto del beneficio' })}
            ${delBtn('landing.features', i)}
          </div>`).join('')}
          <button class="add-btn" type="button" data-act="list-add" data-list="landing.features" data-kind="feat">+ Agregar beneficio</button>
        </div>
      </section>`;
  }

  /* ---------- Pestaña: Reservas ---------- */
  function tabReservas(c) {
    const b = c.booking;
    return `
      <section class="card">
        <div class="card-head"><div><h2>Horario</h2><p>El bot solo ofrece los días en que la empresa abre.</p></div></div>
        <div class="stack">
          ${fld('Horario (como lo dice el bot)', inp('hours.text', c.hours.text), 'Ej. “jueves a sábado de 6:00 p. m. a 2:00 a. m.”')}
          <div class="fld"><span class="fld-label">Días abiertos</span>
            <div class="days">${DAY_BTNS.map(([d, l]) => {
              const on = c.hours.openDays.includes(d);
              return `<button type="button" class="day-btn ${on ? 'on' : ''}" data-act="toggle-day" data-day="${d}" aria-pressed="${on}" title="${U.cap(U.DAYS[d])}">${l}</button>`;
            }).join('')}</div>
          </div>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>Opciones de reserva</h2><p>Se muestran al cliente como botones de respuesta rápida.</p></div></div>
        <div class="stack">
          ${fldDiv('Cantidad de personas', chips('booking.peopleOptions', b.peopleOptions, 'Ej. 2, 4, 8+'))}
          ${fldDiv('Franjas horarias', chips('booking.timeSlots', b.timeSlots, 'Ej. 8:00 p. m.'))}
          ${fldDiv('Zonas', chips('booking.zones', b.zones, 'Ej. Terraza'))}
          <div class="grid-2">
            ${fld('Máximo de personas por reserva', inp('booking.maxPeople', b.maxPeople, { num: true, type: 'number' }), 'Si piden más, el bot sugiere hablar con un asesor.')}
            ${fld('Prefijo del código', inp('booking.codePrefix', b.codePrefix, { max: 5, type: 'upper' }), `Así se ven los códigos: <code>${esc(b.codePrefix || 'RSV')}-7K2Q</code>`)}
          </div>
        </div>
      </section>`;
  }

  /* ---------- Pestaña: Automatización ---------- */
  function tabAuto(c) {
    const steps = c.booking.steps;
    const m = c.bot.messages;
    const vars = ['negocio', 'horario', 'personas', 'dia', 'hora', 'zona', 'nombre'].map((v) => `<code>{${v}}</code>`).join(' ');
    return `
      <section class="card">
        <div class="card-head"><div><h2>Flujo de la conversación</h2><p>Orden de las preguntas del bot. Desactiva las que este negocio no necesite.</p></div></div>
        <div class="steps-list">
          ${steps.map((s, i) => {
            const meta = STEP_META[s.key] || { label: s.key, desc: '', msg: '' };
            return `<div class="step-row ${s.on ? '' : 'off'}">
              <span class="step-n">${i + 1}</span>
              <div class="step-main">
                <div class="step-title"><strong>${meta.label}</strong><span>${meta.desc}</span></div>
                ${area('bot.messages.' + meta.msg, m[meta.msg], 2)}
              </div>
              <div class="step-side">
                ${moveBtns('booking.steps', i, steps.length)}
                <label class="switch" title="${s.on ? 'Desactivar' : 'Activar'} paso"><input type="checkbox" data-path="booking.steps.${i}.on" data-rerender ${s.on ? 'checked' : ''} aria-label="Paso ${meta.label} activo"><span></span></label>
              </div>
            </div>`;
          }).join('')}
        </div>
        <p class="vars" style="margin-top:12px">Variables: ${vars}</p>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>Mensajes del asistente</h2><p>Lo que responde fuera de las preguntas del flujo.</p></div></div>
        <div class="stack">
          <div class="grid-2">
            ${fld('Saludo', area('bot.messages.greeting', m.greeting))}
            ${fld('Presentación', area('bot.messages.intro', m.intro))}
          </div>
          ${fldDiv('Botones iniciales', chips('bot.quickStart', c.bot.quickStart), 'El primero debería iniciar la reserva. “Ver horarios” responde con el horario.')}
          <div class="grid-2">
            ${fld('Respuesta de horario', area('bot.messages.hours', m.hours))}
            ${fld('Después de una pregunta frecuente', area('bot.messages.afterFaq', m.afterFaq))}
            ${fld('Confirmación', area('bot.messages.confirmed', m.confirmed))}
            ${fld('Paquete sugerido', area('bot.messages.package', m.package), 'Usa <code>{paquete}</code>, <code>{minimo}</code> y <code>{descripcion}</code>.')}
            ${fld('Cantidad no válida', area('bot.messages.invalidPeople', m.invalidPeople))}
            ${fld('Grupo demasiado grande', area('bot.messages.tooMany', m.tooMany), 'Usa <code>{max}</code>.')}
            ${fld('Teléfono no válido', area('bot.messages.invalidPhone', m.invalidPhone))}
            ${fld('Botón para otra reserva', inp('bot.messages.another', m.another))}
          </div>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>Traspaso a una persona</h2><p>Si el cliente escribe una de estas palabras, el bot avisa al equipo.</p></div></div>
        <div class="stack">
          ${fldDiv('Palabras clave', chips('bot.handoffKeywords', c.bot.handoffKeywords))}
          ${fld('Mensaje', area('bot.messages.handoff', m.handoff))}
        </div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>Preguntas frecuentes</h2><p>Si el mensaje contiene una palabra clave, el bot responde y luego retoma la reserva.</p></div></div>
        <div class="rows">
          ${c.bot.faqs.map((f, i) => `<div class="row-item row-faq">
            ${fld('Palabras clave', inp(`bot.faqs.${i}.keywords`, (f.keywords || []).join(', '), { type: 'csv', ph: 'wifi, internet' }), 'Separadas por coma.')}
            ${fld('Respuesta', area(`bot.faqs.${i}.answer`, f.answer, 2))}
            ${delBtn('bot.faqs', i)}
          </div>`).join('') || '<p class="hint">Aún no hay preguntas frecuentes.</p>'}
          <button class="add-btn" type="button" data-act="list-add" data-list="bot.faqs" data-kind="faq">+ Agregar pregunta</button>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>Paquetes y promociones</h2><p>Se ofrecen solos según el tamaño del grupo.</p></div></div>
        <div class="rows">
          ${c.bot.packages.map((p, i) => `<div class="row-item row-pkg">
            ${fld('Nombre', inp(`bot.packages.${i}.name`, p.name))}
            ${fld('Desde (personas)', inp(`bot.packages.${i}.minPeople`, p.minPeople, { num: true, type: 'number' }))}
            ${fld('Qué incluye', area(`bot.packages.${i}.description`, p.description, 2))}
            ${delBtn('bot.packages', i)}
          </div>`).join('') || '<p class="hint">Sin paquetes.</p>'}
          <button class="add-btn" type="button" data-act="list-add" data-list="bot.packages" data-kind="pkg">+ Agregar paquete</button>
        </div>
      </section>`;
  }

  /* ---------- Pestaña: Chats demo ---------- */
  function lineEditor(s, list, j, n) {
    const p = `${list}.${j}`;
    const who = `<select class="in sm who" data-path="${p}.from" data-rerender aria-label="Quién escribe">
      <option value="in" ${s.from === 'in' ? 'selected' : ''}>Cliente</option>
      <option value="out" ${s.from === 'out' ? 'selected' : ''}>Negocio</option>
      <option value="card" ${s.from === 'card' ? 'selected' : ''}>Tarjeta</option>
    </select>`;
    let fields;
    if (s.from === 'card') {
      const c = s.card || {};
      fields = `<div class="line-card">
        ${inp(`${p}.card.name`, c.name, { cls: 'sm', ph: 'Nombre' })}
        ${inp(`${p}.card.people`, c.people, { cls: 'sm', num: true, type: 'number', ph: 'Pers.' })}
        <select class="in sm" data-path="${p}.card.day" aria-label="Día">${DAY_KEYS.map((d) => `<option value="${d}" ${U.norm(d) === U.norm(c.day) ? 'selected' : ''}>${d}</option>`).join('')}</select>
        ${inp(`${p}.card.time`, c.time, { cls: 'sm', ph: 'Hora' })}
        ${inp(`${p}.card.zone`, c.zone, { cls: 'sm', ph: 'Zona' })}
        <select class="in sm" data-path="${p}.card.status" aria-label="Estado">${['Confirmada', 'Reprogramada'].map((x) => `<option ${c.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
      </div>`;
    } else {
      fields = inp(`${p}.text`, s.text, { cls: 'sm', ph: s.from === 'in' ? 'Mensaje del cliente' : 'Respuesta del negocio' });
      if (s.from === 'out') fields += inp(`${p}.options`, (s.options || []).join(', '), { cls: 'sm', type: 'csv', ph: 'Opciones como botones (separadas por coma, opcional)' });
      if (s.from === 'in') fields += inp(`${p}.pick`, s.pick || '', { cls: 'sm', num: true, type: 'number', ph: 'Marca la opción # del mensaje anterior (opcional)', style: 'max-width:340px' });
    }
    return `<div class="line ${s.from}-l">${who}<div class="line-fields">${fields}</div>
      <div class="line-actions">${moveBtns(list, j, n)}${delBtn(list, j, 'Eliminar mensaje')}</div></div>`;
  }

  function chatEditor(ch, i, n) {
    const p = `demoChats.${i}`;
    return `<div class="chat-ed">
      <div class="chat-ed-head">
        <span class="av" style="--h:${Number(ch.hue) || 0}" id="av-${i}">${esc(U.initials(ch.name))}</span>
        ${fld('Nombre del cliente', inp(`${p}.name`, ch.name))}
        ${fld('Usuario', inp(`${p}.handle`, ch.handle, { type: 'handle' }))}
        ${fld('Color', `<input type="range" class="range" min="0" max="359" data-path="${p}.hue" data-type="number" value="${Number(ch.hue) || 0}" aria-label="Color del avatar">`)}
        <div class="line-actions">${moveBtns('demoChats', i, n)}${delBtn('demoChats', i, 'Eliminar conversación')}</div>
      </div>
      <div class="chat-ed-flags">
        <label><input type="checkbox" data-path="${p}.story" ${ch.story ? 'checked' : ''}> Anillo de historia</label>
        <label><input type="checkbox" data-path="${p}.static" data-rerender ${ch.static ? 'checked' : ''}> Chat antiguo (no se anima)</label>
        ${ch.static ? `<label>Hace ${inp(`${p}.hoursAgo`, ch.hoursAgo || 3, { cls: 'sm', num: true, type: 'number', style: 'width:70px' })} horas</label>` : ''}
      </div>
      <div class="script">${(ch.script || []).map((s, j) => lineEditor(s, `${p}.script`, j, ch.script.length)).join('') || '<p class="hint">Sin mensajes.</p>'}</div>
      <div class="script-add">
        <button class="btn ghost sm" type="button" data-act="list-add" data-list="${p}.script" data-kind="in">+ Cliente</button>
        <button class="btn ghost sm" type="button" data-act="list-add" data-list="${p}.script" data-kind="out">+ Negocio</button>
        <button class="btn ghost sm" type="button" data-act="list-add" data-list="${p}.script" data-kind="card">+ Tarjeta de reserva</button>
      </div>
    </div>`;
  }

  function tabChats(c) {
    return `
      <section class="card">
        <div class="card-head"><div><h2>Conversaciones de la demo</h2><p>Se reproducen solas en la landing, en este orden, para mostrar cómo funciona el servicio.</p></div></div>
        ${c.demoChats.map((ch, i) => chatEditor(ch, i, c.demoChats.length)).join('') || '<div class="empty"><strong>Sin conversaciones</strong>La landing solo mostrará el chat “Prueba tú mismo”.</div>'}
        <button class="btn ghost" type="button" style="margin-top:14px" data-act="list-add" data-list="demoChats" data-kind="chat">+ Agregar conversación</button>
        <p class="vars" style="margin-top:12px">Puedes usar <code>{negocio}</code>, <code>{horario}</code> y días como <code>{sábado}</code> → “sábado ${U.nextDow(6).getDate()}”.</p>
      </section>`;
  }

  /* ---------- Pestaña: Publicar ---------- */
  function tabPublicar(c) {
    const activeSteps = c.booking.steps.filter((s) => s.on);
    const zoneOn = activeSteps.some((s) => s.key === 'zone');
    const checks = [
      [!!(c.brand.name && c.brand.handle), 'Nombre y usuario de Instagram'],
      [activeSteps.length > 0, `${activeSteps.length} pasos activos en el flujo`],
      [c.hours.openDays.length > 0, `${c.hours.openDays.length} días abiertos a la semana`],
      [c.booking.timeSlots.length > 0, `${c.booking.timeSlots.length} franjas horarias`],
      [!zoneOn || c.booking.zones.length > 0, zoneOn ? `${c.booking.zones.length} zonas` : 'Sin paso de zona'],
      [c.bot.faqs.length > 0, `${c.bot.faqs.length} preguntas frecuentes`],
      [c.demoChats.length > 0, `${c.demoChats.length} chats demo`],
      [c.status === 'activo', c.status === 'activo' ? 'Empresa activa' : 'Empresa en borrador'],
    ];
    return `
      <section class="card">
        <div class="card-head"><div><h2>Landing de la empresa</h2><p>El enlace para mostrarle el servicio al cliente.</p></div></div>
        <div class="stack">
          <div class="link-box">
            <input class="in" readonly value="${attr(landingUrl(c))}" id="landingUrl" aria-label="Enlace de la landing">
            <button class="btn ghost" type="button" data-act="copy-link">Copiar</button>
            <a class="btn primary" href="${landingHref(c)}" target="_blank" rel="noopener">Abrir ↗</a>
          </div>
          ${fld('Identificador en la URL', inp('slug', c.slug, { max: 40 }), 'Solo minúsculas, números y guiones. Se aplica al salir del campo.')}
          <div class="notice">ℹ️ <span>Es un prototipo: la configuración vive en este navegador. Para abrir la landing en otro equipo, exporta el JSON e impórtalo allá desde <strong>Empresas → Importar JSON</strong>.</span></div>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>Revisión antes de mostrar</h2><p>Lo que falta aparece en amarillo.</p></div></div>
        <ul class="checklist">${checks.map(([ok, t]) => `<li><span class="ck ${ok ? 'ok' : 'warn'}">${ok ? '✓' : '!'}</span>${esc(t)}</li>`).join('')}</ul>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>Copia de seguridad</h2><p>Descarga la configuración completa de ${esc(c.brand.name)}.</p></div></div>
        <div class="actions">
          <button class="btn ghost" type="button" data-act="export-one">Exportar JSON</button>
          <button class="btn ghost" type="button" data-act="dup" data-id="${c.id}">Duplicar empresa</button>
        </div>
      </section>
      <section class="card danger-zone">
        <div class="card-head"><div><h2>Eliminar empresa</h2><p>Borra su configuración y sus reservas de este navegador.</p></div></div>
        <button class="btn danger" type="button" data-act="del" data-id="${c.id}">Eliminar ${esc(c.brand.name)}</button>
      </section>`;
  }

  const TAB_RENDER = { marca: tabMarca, reservas: tabReservas, automatizacion: tabAuto, chats: tabChats, publicar: tabPublicar };

  /* =========================================================
     Vista previa del bot (usa la configuración en edición)
     ========================================================= */
  const pvSleep = (ms, run) => new Promise((resolve, reject) => setTimeout(() => (run === pvRun ? resolve() : reject(STALE)), ms));

  function mountPreview() {
    const box = $('#preview');
    if (!box) return;
    box.innerHTML = `
      <div class="pv-head"><strong>Vista previa del bot</strong><button class="btn ghost sm" type="button" data-act="pv-reset">↺ Reiniciar</button></div>
      <div class="pv-phone">
        <div class="pv-top" id="pvTop"></div>
        <div class="pv-body" id="pvBody"></div>
        <div class="pv-quick" id="pvQuick"></div>
        <form class="pv-input" id="pvForm" autocomplete="off">
          <input id="pvInput" placeholder="Mensaje…" aria-label="Mensaje de prueba">
          <button type="submit">Enviar</button>
        </form>
      </div>
      <p class="pv-foot">Responde con la configuración actual, al instante. Las reservas de prueba quedan registradas con origen “Vista previa”.</p>`;
    if (preview) { preview.shown = 0; pvRender(); } else startPreview();
  }

  function startPreview() {
    pvRun++;
    preview = { msgs: [], quick: [], typing: false, placeholder: '', busy: false, shown: 0, bot: IR.createBot(editing.company) };
    pvPlay(preview.bot.start());
  }

  async function pvPlay(out) {
    const run = pvRun;
    const p = preview;
    p.busy = true;
    p.quick = [];
    p.placeholder = '';
    try {
      for (const m of out.messages) {
        p.typing = true;
        pvRender();
        await pvSleep(m.type === 'card' ? 700 : 350 + Math.min((m.text || '').length * 6, 600), run);
        p.typing = false;
        if (m.type === 'card') {
          if (editing) S.addReservation({ ...m.res, companyId: editing.company.id, source: 'Vista previa' });
          p.msgs.push({ who: 'bot', card: m.res });
        } else {
          p.msgs.push({ who: 'bot', text: m.text });
        }
        pvRender();
      }
      if (out.handoff) p.msgs.push({ who: 'note', text: '🔔 Aquí se avisaría al equipo para tomar el chat' });
      p.quick = out.quick || [];
      p.placeholder = out.placeholder || '';
    } catch (e) {
      if (e !== STALE) console.error(e);
      return;
    }
    p.busy = false;
    pvRender();
    if (p.placeholder) { const i = $('#pvInput'); if (i) i.focus({ preventScroll: true }); }
  }

  function pvSend(text) {
    const p = preview;
    if (!p || p.busy || !String(text).trim()) return;
    p.msgs.push({ who: 'me', text: String(text).trim() });
    pvPlay(p.bot.handle(text));
  }

  function pvRenderTop() {
    const top = $('#pvTop');
    if (!top || !editing) return;
    const c = editing.company;
    top.innerHTML = `<span class="pv-avatar" style="color:${attr(c.brand.accent)}">${esc(c.brand.logoLetter)}</span>
      <div><strong>${esc(c.brand.name)}</strong><small>@${esc(c.brand.handle)} · ${esc(c.bot.name)}</small></div>`;
  }

  function pvRender() {
    const p = preview;
    const body = $('#pvBody');
    if (!p || !body || !editing) return;
    const c = editing.company;
    pvRenderTop();
    body.style.setProperty('--pv-accent', c.brand.accent);
    body.innerHTML = p.msgs.map((m, i) => {
      const anim = i >= p.shown ? ' anim' : '';
      if (m.card) return `<div class="pv-card${anim}">${U.cardHTML(m.card, c.brand.name)}</div>`;
      if (m.who === 'note') return `<div class="pv-note-msg${anim}">${esc(m.text)}</div>`;
      return `<div class="pv-msg ${m.who === 'me' ? 'me' : 'bot'}${anim}">${esc(m.text)}</div>`;
    }).join('') + (p.typing ? '<div class="pv-typing"><i></i><i></i><i></i></div>' : '');
    p.shown = p.msgs.length;
    // Primero los botones (cambian la altura del chat) y después el desplazamiento
    $('#pvQuick').innerHTML = p.busy ? '' : p.quick.map((q) => `<button type="button" data-q="${attr(q)}">${esc(q)}</button>`).join('');
    $('#pvInput').placeholder = p.placeholder || 'Mensaje…';
    body.scrollTop = body.scrollHeight;
  }

  /* =========================================================
     Vista: Reservas
     ========================================================= */
  function renderReservas() {
    editing = null;
    preview = null;
    const companies = S.listCompanies();
    view.innerHTML = `
      <header class="page-head">
        <div><h1>Reservas</h1><p>Reservas hechas desde las landings (“Prueba tú mismo”) y desde la vista previa del portal.</p></div>
        <div class="actions"><button class="btn ghost" type="button" data-act="res-clear">Borrar todas</button></div>
      </header>
      <section class="kpis" id="resKpis"></section>
      <div class="filters">
        <select class="in" data-filter="company" aria-label="Filtrar por empresa">
          <option value="">Todas las empresas</option>
          ${companies.map((c) => `<option value="${c.id}" ${resFilter.company === c.id ? 'selected' : ''}>${esc(c.brand.name)}</option>`).join('')}
        </select>
        <select class="in" data-filter="status" aria-label="Filtrar por estado">
          <option value="">Todos los estados</option>
          ${STATUSES.map((s) => `<option ${resFilter.status === s ? 'selected' : ''}>${s}</option>`).join('')}
        </select>
        <input class="in search" data-filter="q" placeholder="Buscar por nombre o código…" value="${attr(resFilter.q)}" aria-label="Buscar">
      </div>
      <div id="resTable"></div>`;
    renderResTable();
  }

  function renderResTable() {
    const box = $('#resTable');
    if (!box) return;
    const byId = Object.fromEntries(S.listCompanies().map((c) => [c.id, c]));
    const q = U.norm(resFilter.q);
    const list = S.listReservations().filter((r) =>
      (!resFilter.company || r.companyId === resFilter.company)
      && (!resFilter.status || r.status === resFilter.status)
      && (!q || U.norm(`${r.name} ${r.code}`).includes(q)));

    const active = list.filter((r) => !/cancel|no asist/i.test(r.status));
    $('#resKpis').innerHTML = kpi(list.length, 'reservas')
      + kpi(list.filter((r) => /confirm|reprog/i.test(r.status)).length, 'por llegar')
      + kpi(active.reduce((s, r) => s + (Number(r.people) || 0), 0), 'personas')
      + kpi(list.length - active.length, 'canceladas o no asistió');

    if (!list.length) {
      box.innerHTML = `<div class="empty"><strong>No hay reservas${resFilter.company || resFilter.status || q ? ' con estos filtros' : ' todavía'}</strong>
        Abre la landing de una empresa y usa “Prueba tú mismo”, o prueba el bot desde el editor.</div>`;
      return;
    }
    box.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>Código</th><th>Cliente</th><th>Empresa</th><th>Fecha</th><th>Personas</th><th>Zona</th><th>Origen</th><th>Creada</th><th>Estado</th></tr></thead>
      <tbody>${list.map((r) => {
        const c = byId[r.companyId];
        return `<tr>
          <td><code>${esc(r.code)}</code></td>
          <td><strong>${esc(r.name)}</strong>${r.phone ? `<span class="td-sub">${esc(r.phone)}</span>` : ''}</td>
          <td><span class="td-co"><span class="dot-logo" style="--c:${attr(c ? c.brand.accent : '#999')}">${esc(c ? c.brand.logoLetter : '?')}</span>${esc(c ? c.brand.name : 'Empresa eliminada')}</span></td>
          <td>${esc(r.date || '—')}<span class="td-sub">${esc(r.time || '')}</span></td>
          <td>${esc(r.people || '—')}</td>
          <td>${esc(r.zone || '—')}${r.package ? `<span class="td-sub">${esc(r.package)}</span>` : ''}</td>
          <td><span class="src">${esc(r.source || '—')}</span></td>
          <td>${U.ago(r.createdAt)}</td>
          <td><select class="status-sel st-${U.slugify(r.status)}" data-res-status="${r.id}" aria-label="Estado de ${attr(r.code)}">
            ${STATUSES.map((s) => `<option ${s === r.status ? 'selected' : ''}>${s}</option>`).join('')}
          </select></td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
  }

  /* =========================================================
     Eventos
     ========================================================= */
  function ensureArr(path) {
    let arr = U.getPath(editing.company, path);
    if (!Array.isArray(arr)) { arr = []; U.setPath(editing.company, path, arr); }
    return arr;
  }

  function rerenderChips(path, focus) {
    const box = view.querySelector(`[data-chips="${CSS.escape(path)}"]`);
    if (!box) return;
    box.outerHTML = chips(path, U.getPath(editing.company, path), box.dataset.ph);
    if (focus) { const i = view.querySelector(`[data-chip-add="${CSS.escape(path)}"]`); if (i) i.focus(); }
  }

  function addChip(input, focus) {
    const path = input.dataset.chipAdd;
    const v = input.value.trim().replace(/,$/, '').trim();
    if (!v || !editing) return;
    ensureArr(path).push(v);
    changed();
    rerenderChips(path, focus);
  }

  function openNew() {
    $('#newFrom').innerHTML = '<option value="">Plantilla genérica (restaurante / café)</option>'
      + S.listCompanies().map((c) => `<option value="${c.id}">Copiar configuración de ${esc(c.brand.name)}</option>`).join('');
    $('#newForm').reset();
    $('#newDialog').showModal();
  }

  function deleteCompany(id) {
    const c = S.getCompany(id);
    if (!c || !confirm(`¿Eliminar ${c.brand.name} y sus reservas? No se puede deshacer.`)) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    S.deleteCompany(c.id);
    editing = null;
    preview = null;
    toast(`Se eliminó ${c.brand.name}`);
    if (location.hash === '' || location.hash === '#/') route(); else location.hash = '#/';
  }

  function onClick(e) {
    if (e.target.closest('a[target=_blank]')) flushSave();

    const q = e.target.closest('[data-q]');
    if (q) { pvSend(q.dataset.q); return; }

    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const list = btn.dataset.list;
    const i = Number(btn.dataset.i);

    switch (act) {
      case 'new': openNew(); break;
      case 'import': $('#importFile').click(); break;
      case 'export-all': download(`insta-reserve-respaldo-${new Date().toISOString().slice(0, 10)}.json`, S.exportData()); break;
      case 'export-one': flushSave(); download(`${editing.company.slug}.json`, S.exportData(editing.company.id)); break;
      case 'dup': {
        flushSave();
        const c = S.duplicateCompany(btn.dataset.id);
        if (!c) break;
        toast(`Se creó ${c.brand.name}`);
        location.hash = `#/empresa/${encodeURIComponent(c.slug)}`;
        break;
      }
      case 'del': deleteCompany(btn.dataset.id); break;
      case 'copy-link': copyText($('#landingUrl').value, $('#landingUrl')); break;
      case 'pv-reset': startPreview(); break;
      case 'res-clear':
        if (confirm('¿Borrar todas las reservas registradas?')) { S.clearReservations(); renderResTable(); toast('Reservas borradas'); }
        break;
      case 'toggle-day': {
        const d = Number(btn.dataset.day);
        const days = editing.company.hours.openDays;
        const k = days.indexOf(d);
        if (k >= 0) days.splice(k, 1); else days.push(d);
        days.sort((a, b) => a - b);
        changed();
        rerenderTab();
        break;
      }
      case 'chip-del': ensureArr(list).splice(i, 1); changed(); rerenderChips(list, false); break;
      case 'list-add': ensureArr(list).push(NEW_ITEMS[btn.dataset.kind]()); changed(); rerenderTab(); break;
      case 'list-del': {
        const arr = ensureArr(list);
        if (list === 'demoChats' && !confirm(`¿Eliminar la conversación de ${arr[i].name}?`)) break;
        arr.splice(i, 1);
        changed();
        rerenderTab();
        break;
      }
      case 'list-up':
      case 'list-down': {
        const arr = ensureArr(list);
        const j = act === 'list-up' ? i - 1 : i + 1;
        if (j < 0 || j >= arr.length) break;
        [arr[i], arr[j]] = [arr[j], arr[i]];
        changed();
        rerenderTab();
        break;
      }
      default: break;
    }
  }

  function onInput(e) {
    const el = e.target;

    // Filtros de la tabla de reservas
    if (el.dataset.filter) { resFilter[el.dataset.filter] = el.value; renderResTable(); return; }

    const path = el.dataset.path;
    if (!path || !editing || path === 'slug') return;

    let v = el.type === 'checkbox' ? el.checked : el.value;
    const type = el.dataset.type;
    if (type === 'number') v = v === '' ? '' : Number(v);
    else if (type === 'csv') v = v.split(',').map((s) => s.trim()).filter(Boolean);
    else if (type === 'upper') { v = v.toUpperCase().replace(/[^A-Z0-9]/g, ''); if (el.value !== v) el.value = v; }
    else if (type === 'handle') v = v.replace(/[@\s]/g, '');
    if ((el.type === 'color' || type === 'color-text') && !/^#[0-9a-f]{6}$/i.test(v)) return;

    U.setPath(editing.company, path, v);

    // Mantiene sincronizados los controles que editan el mismo dato (selector de color ↔ texto)
    $$(`[data-path="${CSS.escape(path)}"]`, view).forEach((o) => { if (o !== el && o.type !== 'checkbox') o.value = el.value; });

    // Al convertir un mensaje en tarjeta, se crean sus datos
    if (path.endsWith('.from') && v === 'card') {
      const step = U.getPath(editing.company, path.slice(0, -'.from'.length));
      if (!step.card) step.card = NEW_ITEMS.card().card;
    }

    const av = path.match(/^demoChats\.(\d+)\.(hue|name)$/);
    if (av) {
      const ch = editing.company.demoChats[av[1]];
      const a = $(`#av-${av[1]}`);
      if (a) { a.style.setProperty('--h', Number(ch.hue) || 0); a.textContent = U.initials(ch.name); }
    }

    if (path.startsWith('brand.') || path === 'bot.name') updateHeader();
    if (el.hasAttribute('data-rerender')) rerenderTab();
    changed();
  }

  function onChange(e) {
    const el = e.target;

    if (el.dataset.resStatus) {
      S.updateReservation(el.dataset.resStatus, { status: el.value });
      renderResTable();
      toast(`Estado: ${el.value}`);
      return;
    }

    if (el.dataset.path === 'slug' && editing) {
      const c = editing.company;
      const slug = S.uniqueSlug(U.slugify(el.value || c.brand.name), c.id);
      c.slug = slug;
      saveNow();
      history.replaceState(null, '', `#/empresa/${encodeURIComponent(slug)}/publicar`);
      renderEditor(slug, 'publicar');
      toast('Identificador actualizado');
    }
  }

  function onKeydown(e) {
    const el = e.target;
    if (!el.dataset || !el.dataset.chipAdd || !editing) return;
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addChip(el, true);
    } else if (e.key === 'Backspace' && !el.value) {
      const arr = ensureArr(el.dataset.chipAdd);
      if (arr.length) { arr.pop(); changed(); rerenderChips(el.dataset.chipAdd, true); }
    }
  }

  function bind() {
    view.addEventListener('click', onClick);
    view.addEventListener('input', onInput);
    view.addEventListener('change', onChange);
    view.addEventListener('keydown', onKeydown);
    // Lo escrito en un campo de chips sin presionar Enter también se agrega al salir
    view.addEventListener('focusout', (e) => {
      if (e.target.dataset && e.target.dataset.chipAdd && e.target.value.trim()) addChip(e.target, false);
    });
    view.addEventListener('submit', (e) => {
      if (e.target.id !== 'pvForm') return;
      e.preventDefault();
      const input = $('#pvInput');
      const text = input.value;
      input.value = '';
      pvSend(text);
    });

    $('#newDialog').addEventListener('close', () => {
      if ($('#newDialog').returnValue !== 'create') return;
      const f = new FormData($('#newForm'));
      const c = S.createCompany({ name: f.get('name'), category: f.get('category'), fromId: f.get('fromId') });
      toast(`Empresa “${c.brand.name}” creada`);
      location.hash = `#/empresa/${encodeURIComponent(c.slug)}`;
    });

    $('#importFile').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const n = S.importData(await file.text());
        toast(`Se importaron ${n} empresa(s)`);
        editing = null;
        route();
      } catch (err) {
        toast('No se pudo importar: ' + err.message, true);
      }
    });

    $('#resetData').addEventListener('click', () => {
      if (!confirm('Esto borra todas las empresas y reservas y deja solo el ejemplo de Díscolo. ¿Continuar?')) return;
      clearTimeout(saveTimer);
      saveTimer = null;
      S.resetAll();
      editing = null;
      preview = null;
      pvRun++;
      toast('Datos de ejemplo restaurados');
      if (location.hash === '' || location.hash === '#/') route(); else location.hash = '#/';
    });

    // Si la landing está abierta en otra pestaña, las reservas nuevas aparecen aquí al instante
    window.addEventListener('storage', (e) => {
      if (e.key === S.KEYS.reservations) {
        if ($('#resTable')) renderResTable();
        else if (!editing) route();
      } else if (e.key === S.KEYS.companies && !editing) {
        route();
      }
    });

    window.addEventListener('hashchange', route);
  }

  bind();
  route();
})();
