/* =========================================================
   InstaReserve — Landing de una empresa (plantilla)
   index.html?empresa=<slug>  → carga la configuración del portal.
   Sin parámetro → Díscolo. Todo corre en el navegador.
   ========================================================= */
(() => {
  'use strict';
  const U = IR.utils;

  /* ---------- Empresa ---------- */
  const params = new URLSearchParams(location.search);
  const company = IR.store.getCompany(params.get('empresa') || 'discolo')
    || IR.store.listCompanies()[0]
    || IR.store.template('Mi negocio');

  const BUSINESS = {
    name: company.brand.name,
    handle: company.brand.handle,
    bot: company.bot.name || 'InstaReserve',
    prefix: company.booking.codePrefix,
  };
  const ctxBase = {
    negocio: company.brand.name,
    handle: company.brand.handle,
    horario: company.hours.text,
    prefijo: company.booking.codePrefix,
    hora1: company.booking.timeSlots[1] || company.booking.timeSlots[0] || '8:00 p. m.',
    zona1: (company.booking.zones[0] || 'interior').toLowerCase(),
  };
  const fill = (text) => U.fillTokens(text, ctxBase);

  /* ---------- Utilidades locales ---------- */
  const $ = (s, el = document) => el.querySelector(s);
  const esc = U.esc;
  const isMobile = () => window.matchMedia('(max-width: 720px)').matches;

  const ICON = {
    back: '<svg class="icon" viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>',
    phone: '<svg class="icon" viewBox="0 0 24 24"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>',
    video: '<svg class="icon" viewBox="0 0 24 24"><path d="m23 7-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg>',
    info: '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
    send: '<svg class="icon" viewBox="0 0 24 24"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7z"/></svg>',
  };

  /* ---------- Marca ---------- */
  function applyBranding() {
    const root = document.documentElement;
    if (company.brand.accent) root.style.setProperty('--accent', company.brand.accent);
    if (company.brand.accent2) root.style.setProperty('--accent-2', company.brand.accent2);
    document.title = `${company.brand.name} · Reservas por Instagram`;

    document.querySelectorAll('[data-bind]').forEach((el) => {
      const v = U.getPath(company, el.dataset.bind);
      if (v != null) el.textContent = v;
    });
    document.querySelectorAll('[data-rich]').forEach((el) => {
      el.innerHTML = U.richTitle(U.getPath(company, el.dataset.rich) || '');
    });
    document.querySelectorAll('[data-tpl]').forEach((el) => { el.textContent = fill(el.dataset.tpl); });

    const marquee = (company.landing.marquee || []).map((t) => `<span>${esc(t)}</span><span>✦</span>`).join('');
    $('#marqueeTrack').innerHTML = marquee + marquee;
    $('#featuresList').innerHTML = (company.landing.features || [])
      .filter((f) => f.text)
      .map((f) => `<li><span>${esc(f.icon)}</span>${esc(f.text)}</li>`).join('');

    if (company.status === 'borrador') {
      const b = document.createElement('div');
      b.className = 'draft-badge';
      b.textContent = 'Borrador · vista previa';
      document.body.appendChild(b);
    }
  }

  /* ---------- Estado ---------- */
  const STALE = Symbol('stale');
  const state = {
    convs: [],
    activeId: null,
    reservations: [],
    speed: 1,
    run: 0,           // se incrementa al reiniciar para cancelar timers viejos
    started: false,
    autoFollow: true, // la vista sigue la actividad hasta que el usuario elige un chat
    animated: new Set(),
  };
  let seq = 0;

  const sleep = (ms, run) => new Promise((resolve, reject) =>
    setTimeout(() => (run === state.run ? resolve() : reject(STALE)), ms / state.speed));

  /* =========================================================
     Conversaciones demo (vienen de company.demoChats)
     ========================================================= */
  const stepIn = (text, wait, extra = {}) => ({ from: 'in', text, wait, ...extra });
  const stepOut = (text, extra = {}) => ({ from: 'out', text, wait: 400, ...extra });
  const stepCard = (res) => ({ from: 'out', type: 'card', res, wait: 400 });

  function convertStep(s, first) {
    if (s.from === 'card') {
      const c = s.card || {};
      return stepCard({
        name: c.name || 'Cliente',
        people: c.people || 2,
        date: U.dayFromKey(c.day || 'hoy'),
        time: c.time || '',
        zone: c.zone || '',
        status: c.status === 'Reprogramada' ? 'Reprogramada' : undefined,
      });
    }
    if (s.from === 'in') return stepIn(fill(s.text), first ? 0 : 1600, s.pick ? { pick: Number(s.pick) - 1 } : {});
    const options = (s.options || []).filter(Boolean).map(fill);
    return stepOut(fill(s.text), options.length ? { options } : {});
  }

  function buildConversations() {
    const now = Date.now();
    const list = [{ id: 'demo', interactive: true, name: 'Prueba tú mismo', handle: BUSINESS.handle, updated: Infinity, quick: [] }];
    let animatedCount = 0;

    (company.demoChats || []).forEach((chat, i) => {
      const steps = (chat.script || []).filter((s) => (s.from === 'card' ? s.card : String(s.text || '').trim()));
      if (!steps.length) return;
      const base = { id: 'c' + i, name: chat.name || 'Cliente', handle: chat.handle || 'cliente', hue: Number(chat.hue) || 200, story: !!chat.story };

      if (chat.static) {
        const t0 = now - (Number(chat.hoursAgo) || 3) * 36e5;
        list.push({
          ...base,
          static: true,
          updated: t0 + steps.length * 60000,
          messages: steps.filter((s) => s.from !== 'card').map((s, j) => ({ id: ++seq, from: s.from, text: fill(s.text), time: new Date(t0 + j * 60000) })),
        });
      } else {
        list.push({ ...base, start: 600 + animatedCount++ * 5600, script: steps.map((s, j) => convertStep(s, j === 0)) });
      }
    });

    return list.map((c) => ({ messages: [], unread: 0, typing: false, done: false, updated: 0, ...c }));
  }

  const active = () => state.convs.find((c) => c.id === state.activeId) || null;

  /* =========================================================
     Motor de la simulación
     ========================================================= */
  async function runConv(c, run) {
    try {
      await sleep(c.start, run);
      for (const step of c.script) {
        await sleep(step.wait, run);
        if (!c.messages.length) c.updated = Date.now();
        c.typing = step.from;
        refresh(c);
        const len = (step.text || '').length;
        const typingMs = step.type === 'card' ? 1300
          : step.from === 'in' ? 900 + Math.min(len * 30, 1800)
          : 650 + Math.min(len * 8, 900);
        await sleep(typingMs, run);
        c.typing = false;
        if (step.pick != null) pickOption(c, step.pick);
        if (step.type === 'card') {
          pushMsg(c, { from: 'out', type: 'card', res: addReservation(step.res, c, false) });
        } else {
          pushMsg(c, { from: step.from, text: step.text, options: step.options });
        }
      }
      c.done = true;
      refresh(c);
    } catch (e) {
      if (e !== STALE) console.error(e);
    }
  }

  function pickOption(c, index) {
    for (let i = c.messages.length - 1; i >= 0; i--) {
      if (c.messages[i].options) { c.messages[i].selected = index; return; }
    }
  }

  function pushMsg(c, m) {
    m.id = ++seq;
    m.time = new Date();
    c.messages.push(m);
    c.updated = Date.now();

    if (c.id !== state.activeId && m.from === 'in' && !c.interactive) {
      if (shouldFollow()) {
        setActive(c.id, false);
      } else {
        c.unread++;
        if (c.messages.filter((x) => x.from === 'in').length === 1) {
          toast(`${avatarHTML(c, 'sm')}<div><strong>${esc(c.name)}</strong><span>${esc(m.text)}</span></div>`, c.id);
        }
      }
    }
    refresh(c);
    renderStats();
  }

  function shouldFollow() {
    if (!state.autoFollow || isMobile()) return false;
    const a = active();
    return !a || a.done || a.static;
  }

  /** persist = true solo para reservas reales del chat "Prueba tú mismo" (las ve el portal) */
  function addReservation(res, c, persist) {
    const r = {
      ...res,
      id: ++seq,
      code: res.code || U.genCode(BUSINESS.prefix),
      status: res.status || 'Confirmada',
      convId: c.id,
    };
    state.reservations.unshift(r);
    if (persist) {
      IR.store.addReservation({
        companyId: company.id, code: r.code, name: r.name, people: r.people, date: r.date,
        time: r.time, zone: r.zone, phone: r.phone, package: r.package, status: r.status, source: 'Landing',
      });
    }
    renderReservations();
    renderStats(true);
    const label = r.status === 'Reprogramada' ? 'Reserva reprogramada' : 'Nueva reserva';
    toast(`<span class="res-check ${r.status === 'Reprogramada' ? 'warn' : ''}">✓</span><div><strong>${label} · ${esc(r.code)}</strong><span>${esc(r.name)} · ${esc(r.people)} personas · ${esc(r.time)}</span></div>`, c.id);
    return r;
  }

  function startSim() {
    if (state.started) return;
    state.started = true;
    const run = state.run;
    state.convs.filter((c) => c.script).forEach((c) => runConv(c, run));
  }

  function reset() {
    state.run++;
    state.started = false;
    state.reservations = [];
    state.animated.clear();
    state.convs = buildConversations();
    state.activeId = null;
    state.autoFollow = true;
    $('#dmApp').classList.remove('show-thread');
    renderAll();
    startSim();
  }

  /* =========================================================
     Chat interactivo: usa el motor del bot con la config de la empresa
     ========================================================= */
  async function playBot(c, out) {
    const run = state.run;
    c.quick = [];
    c.placeholder = '';
    for (const it of out.messages) {
      c.typing = 'out';
      refresh(c);
      await sleep(it.type === 'card' ? 1200 : 550 + Math.min((it.text || '').length * 9, 900), run);
      c.typing = false;
      if (it.type === 'card') pushMsg(c, { from: 'out', type: 'card', res: addReservation(it.res, c, true) });
      else pushMsg(c, { from: 'out', text: it.text });
    }
    c.quick = out.quick || [];
    c.placeholder = out.placeholder || '';
    refresh(c);
    if (c.placeholder && c.id === state.activeId && !isMobile()) $('#composerInput').focus({ preventScroll: true });
  }

  async function startDemo(c) {
    c.busy = true;
    try {
      c.bot = IR.createBot(company);
      await playBot(c, c.bot.start());
    } catch (e) { if (e !== STALE) console.error(e); }
    c.busy = false;
  }

  async function handleDemoInput(c, text) {
    if (c.busy || !c.bot) return;
    c.busy = true;
    pushMsg(c, { from: 'in', text });
    try {
      await playBot(c, c.bot.handle(text));
    } catch (e) { if (e !== STALE) console.error(e); }
    c.busy = false;
    refresh(c);
  }

  /* =========================================================
     Render
     ========================================================= */
  function avatarHTML(c, size = '', opts = {}) {
    if (c.interactive) return `<span class="avatar brand ${size}">${esc(company.brand.logoLetter)}</span>`;
    const story = c.story && !opts.noStory ? 'story' : '';
    const online = opts.online && !c.static ? '<span class="online"></span>' : '';
    return `<span class="avatar ${story} ${size}" style="--h:${c.hue}">${esc(U.initials(c.name))}${online}</span>`;
  }

  const isMine = (c, m) => (c.interactive ? m.from === 'in' : m.from === 'out');

  function preview(c) {
    if (c.typing === 'in') return { text: 'Escribiendo…', typing: true };
    const last = c.messages[c.messages.length - 1];
    if (!last) return { text: c.interactive ? 'Reserva como si fueras cliente' : '' };
    const body = last.type === 'card' ? `✅ Reserva ${last.res.status.toLowerCase()} · ${last.res.code}` : last.text;
    return { text: (isMine(c, last) ? 'Tú: ' : '') + body, time: U.ago(last.time.getTime()) };
  }

  function renderInbox() {
    const list = state.convs
      .filter((c) => c.interactive || c.messages.length || c.typing)
      .sort((a, b) => b.updated - a.updated);

    $('#convList').innerHTML = list.map((c) => {
      const p = preview(c);
      const cls = ['conv', c.id === state.activeId ? 'active' : '', c.unread ? 'unread' : ''].join(' ');
      return `<li class="${c.interactive ? 'conv-pinned' : ''}">
        <button class="${cls}" data-id="${c.id}" type="button">
          ${avatarHTML(c, '', { online: true })}
          <span class="conv-main">
            <span class="conv-name">${esc(c.name)}${c.interactive ? '<span class="tag">Demo</span>' : ''}</span>
            <span class="conv-prev ${p.typing ? 'typing' : ''}">
              <span class="prev-text">${esc(p.text)}</span>${p.time ? `<span class="prev-time">· ${p.time}</span>` : ''}
            </span>
          </span>
          ${c.unread ? '<span class="unread-dot"></span>' : ''}
        </button>
      </li>`;
    }).join('');
  }

  function renderThread() {
    const c = active();
    const head = $('#threadHead');
    const body = $('#threadBody');
    const qr = $('#quickReplies');
    const composer = $('#composer');

    if (!c) {
      head.innerHTML = '';
      body.innerHTML = `<div class="t-empty"><span class="ring">${ICON.send}</span><strong>Tus mensajes</strong><span>Los chats aparecerán aquí en cuanto lleguen.</span></div>`;
      qr.hidden = true;
      composer.hidden = true;
      return;
    }
    composer.hidden = false;

    // Cabecera
    const name = c.interactive ? BUSINESS.name : c.name;
    const sub = c.interactive ? 'Vista del cliente · respuestas automáticas'
      : c.typing === 'in' ? 'Escribiendo…'
      : c.static ? `Activo hace ${U.ago(c.updated)}` : 'Activo ahora';
    head.innerHTML = `
      <button class="back-btn" data-back type="button" aria-label="Volver a mensajes">${ICON.back}</button>
      ${avatarHTML(c, 'md', { noStory: true })}
      <div class="th-meta">
        <strong>${esc(name)}${c.interactive ? '<span class="verified">✓</span>' : ''}</strong>
        <span class="${c.typing === 'in' ? 'typing' : ''}">${sub}</span>
      </div>
      <div class="th-actions">${ICON.phone}${ICON.video}${ICON.info}</div>`;

    // Cuerpo
    const handle = c.interactive ? BUSINESS.handle : c.handle;
    let html = `<div class="t-intro">${avatarHTML(c, 'xl', { noStory: true })}<strong>${esc(name)}</strong><span>${esc(handle)} · Instagram</span><span class="t-intro-btn">Ver perfil</span></div>`;
    if (c.interactive) html += '<div class="pov-banner">👀 Estás viendo el chat como cliente. Toca una opción o escribe tu mensaje.</div>';
    if (c.messages.length) {
      const t = c.messages[0].time;
      const sameDay = t.toDateString() === new Date().toDateString();
      html += `<div class="t-sep">${sameDay ? 'Hoy' : 'Ayer'} ${U.clock(t)}</div>`;
    }

    const side = (m) => (isMine(c, m) ? 'right' : 'left');
    c.messages.forEach((m, i) => {
      const s = side(m);
      const prev = c.messages[i - 1];
      const next = c.messages[i + 1];
      const gPrev = prev && side(prev) === s && prev.type !== 'card' && m.type !== 'card';
      const gNext = next && side(next) === s && next.type !== 'card' && m.type !== 'card';
      const isNew = !state.animated.has(m.id);
      state.animated.add(m.id);

      let inner;
      if (m.type === 'card') {
        inner = U.cardHTML(m.res, BUSINESS.name);
      } else {
        inner = `<div class="bubble">${esc(m.text)}</div>`;
        if (m.options && !c.interactive) {
          inner += `<div class="opts">${m.options.map((o, k) => `<span class="opt ${m.selected === k ? 'sel' : ''}">${esc(o)}</span>`).join('')}</div>`;
        }
        if (m.manual) inner += '<span class="msg-note">Enviado por el equipo</span>';
      }
      const avatar = s === 'left' ? (gNext ? '<span class="avatar-spacer"></span>' : avatarHTML(c, 'xs', { noStory: true })) : '';
      html += `<div class="msg ${s} ${gPrev ? 'g-prev' : ''} ${gNext ? 'g-next' : ''} ${isNew ? 'new' : ''}">${avatar}<div class="msg-col">${inner}</div></div>`;
    });

    // Indicadores de escritura
    if (c.typing) {
      const typingSide = side({ from: c.typing });
      if (typingSide === 'left') {
        html += `<div class="msg left new">${avatarHTML(c, 'xs', { noStory: true })}<div class="typing-bubble"><i></i><i></i><i></i></div></div>`;
      } else {
        html += `<div class="bot-typing"><span class="spark">✦</span> ${esc(BUSINESS.bot)} está respondiendo <span class="dots"><i></i><i></i><i></i></span></div>`;
      }
    } else if (!c.interactive && !c.static) {
      const last = c.messages[c.messages.length - 1];
      if (last && last.from === 'out') html += '<div class="seen">Visto</div>';
    }

    body.innerHTML = html;
    body.scrollTop = body.scrollHeight;

    // Respuestas rápidas (solo en el chat de prueba)
    if (c.interactive && c.quick && c.quick.length && !c.typing) {
      qr.innerHTML = c.quick.map((q) => `<button type="button" class="qr">${esc(q)}</button>`).join('');
      qr.hidden = false;
    } else {
      qr.hidden = true;
      qr.innerHTML = '';
    }

    $('#composerInput').placeholder = c.interactive ? (c.placeholder || 'Mensaje…') : `Responder como ${BUSINESS.handle}…`;
  }

  function renderStats(bump = false) {
    const people = state.reservations.reduce((s, r) => s + (Number(r.people) || 0), 0);
    const chats = state.convs.filter((c) => !c.static && c.messages.length).length;
    const set = (id, v) => {
      const el = $(id);
      if (el.textContent === String(v)) return;
      el.textContent = v;
      if (bump) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
    };
    set('#statRes', state.reservations.length);
    set('#statPeople', people);
    set('#statChats', chats);
  }

  function renderReservations() {
    const ul = $('#resList');
    if (!state.reservations.length) {
      ul.innerHTML = '<li class="res-empty">Las reservas confirmadas por DM aparecerán aquí en tiempo real.</li>';
      return;
    }
    ul.innerHTML = state.reservations.map((r) => {
      const key = 'r' + r.id;
      const isNew = !state.animated.has(key);
      state.animated.add(key);
      const [hh, ...ampm] = String(r.time || '—').split(' ');
      const moved = r.status === 'Reprogramada';
      return `<li><button class="res-item ${isNew ? 'new' : ''}" data-conv="${r.convId}" type="button">
        <span class="res-time"><strong>${esc(hh)}</strong><small>${esc(ampm.join(' '))}</small></span>
        <span class="res-info">
          <span class="res-row"><strong>${esc(r.name)}</strong><span class="res-badge ${moved ? 'warn' : ''}">${esc(r.status)}</span></span>
          <span>${esc(r.date)}</span>
          <span>${esc(r.people)} pers.${r.zone ? ' · ' + esc(r.zone) : ''}</span>
          <code>${esc(r.code)}</code>
        </span>
      </button></li>`;
    }).join('');
  }

  function refresh(c) {
    renderInbox();
    if (c && c.id === state.activeId) renderThread();
  }

  function renderAll() {
    renderInbox();
    renderThread();
    renderStats();
    renderReservations();
  }

  function setActive(id, manual) {
    state.activeId = id;
    const c = active();
    if (manual) state.autoFollow = false;
    if (c) {
      c.unread = 0;
      if (c.interactive && !c.flowStarted) {
        c.flowStarted = true;
        startDemo(c);
      }
    }
    if (manual && isMobile()) $('#dmApp').classList.add('show-thread');
    renderInbox();
    renderThread();
    if (manual && c && c.interactive && !isMobile()) $('#composerInput').focus({ preventScroll: true });
  }

  /* ---------- Toasts ---------- */
  function toast(html, convId) {
    const wrap = $('#toasts');
    const t = document.createElement('div');
    t.className = 'toast';
    t.innerHTML = html;
    if (convId) t.dataset.conv = convId;
    wrap.appendChild(t);
    while (wrap.children.length > 3) wrap.firstElementChild.remove();
    setTimeout(() => t.classList.add('out'), 4000);
    setTimeout(() => t.remove(), 4500);
  }

  /* =========================================================
     Eventos
     ========================================================= */
  function bind() {
    $('#convList').addEventListener('click', (e) => {
      const btn = e.target.closest('.conv');
      if (btn) setActive(btn.dataset.id, true);
    });

    $('#threadHead').addEventListener('click', (e) => {
      if (e.target.closest('[data-back]')) $('#dmApp').classList.remove('show-thread');
    });

    $('#quickReplies').addEventListener('click', (e) => {
      const btn = e.target.closest('.qr');
      const c = active();
      if (btn && c && c.interactive) handleDemoInput(c, btn.textContent);
    });

    $('#composer').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('#composerInput');
      const text = input.value.trim();
      const c = active();
      if (!text || !c) return;
      if (c.interactive) {
        if (c.busy) return;
        input.value = '';
        handleDemoInput(c, text);
      } else {
        // El equipo toma el control y responde manualmente
        input.value = '';
        pushMsg(c, { from: 'out', text, manual: true });
      }
    });

    $('#resList').addEventListener('click', (e) => {
      const btn = e.target.closest('.res-item');
      if (btn) setActive(btn.dataset.conv, true);
    });

    $('#toasts').addEventListener('click', (e) => {
      const t = e.target.closest('.toast');
      if (!t || !t.dataset.conv) return;
      $('#chat').scrollIntoView({ behavior: 'smooth' });
      setActive(t.dataset.conv, true);
      t.remove();
    });

    document.querySelectorAll('[data-try]').forEach((a) => a.addEventListener('click', () => {
      startSim();
      setActive('demo', true);
    }));

    $('#speedBtn').addEventListener('click', (e) => {
      state.speed = state.speed === 1 ? 2 : 1;
      e.currentTarget.textContent = `Velocidad ${state.speed}×`;
    });

    $('#resetBtn').addEventListener('click', reset);

    // La simulación arranca cuando el chat entra en pantalla
    const io = new IntersectionObserver((entries) => {
      if (entries.some((en) => en.isIntersecting)) { startSim(); io.disconnect(); }
    }, { threshold: 0.25 });
    io.observe($('#dmApp'));

    // Actualiza los "hace X min" de la bandeja
    setInterval(renderInbox, 30000);
  }

  /* ---------- Inicio ---------- */
  applyBranding();
  state.convs = buildConversations();
  bind();
  renderAll();
})();
