/* =========================================================
   InstaReserve — utilidades compartidas (landing + portal)
   Scripts clásicos (sin módulos) para que funcione con file://
   ========================================================= */
window.IR = window.IR || {};

(function (IR) {
  'use strict';

  const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

  const addDays = (n, from = new Date()) => { const d = new Date(from); d.setDate(d.getDate() + n); return d; };
  function nextDow(dow) {
    const d = new Date();
    let diff = (dow - d.getDay() + 7) % 7;
    if (!diff) diff = 7;
    d.setDate(d.getDate() + diff);
    return d;
  }
  const dayLabel = (d) => `${cap(DAYS[d.getDay()])} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  const clock = (d) => d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
  const genCode = (prefix) => `${(prefix || 'RSV').toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const initials = (name) => String(name || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const titleCase = (s) => String(s).trim().replace(/\s+/g, ' ').split(' ').map((w) => cap(w.toLowerCase())).join(' ');
  const slugify = (s) => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'empresa';
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const clone = (o) => JSON.parse(JSON.stringify(o));

  function ago(ts) {
    const s = (Date.now() - ts) / 1000;
    if (s < 60) return 'ahora';
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d`;
  }

  const dayIndex = (key) => DAYS.findIndex((d) => norm(d) === norm(key));

  /** 'hoy' | 'mañana' | 'sábado'… → etiqueta de fecha completa ("Sábado 28 nov") */
  function dayFromKey(key) {
    const k = norm(key);
    if (k === 'hoy') return 'Hoy · ' + dayLabel(new Date());
    if (k === 'manana') return dayLabel(addDays(1));
    const i = dayIndex(k);
    return i >= 0 ? dayLabel(nextDow(i)) : String(key || '');
  }

  /**
   * Reemplaza fichas {clave} en un texto.
   * - Las claves de ctx van normalizadas (sin tildes): negocio, horario, personas, dia, nombre…
   * - {hoy}, {mañana} y los días de la semana ({sábado} → "sábado 28") se resuelven solos.
   * - Una ficha desconocida se deja tal cual para que se note en el editor.
   */
  function fillTokens(text, ctx = {}) {
    return String(text ?? '').replace(/\{([^{}]+)\}/g, (match, raw) => {
      const k = norm(raw.trim());
      if (Object.prototype.hasOwnProperty.call(ctx, k)) return ctx[k] == null ? '' : String(ctx[k]);
      if (k === 'hoy') return 'hoy';
      if (k === 'manana') return 'mañana';
      const i = dayIndex(k);
      if (i >= 0) return `${DAYS[i]} ${nextDow(i).getDate()}`;
      return match;
    });
  }

  /** Titular con *resaltado* → HTML seguro */
  const richTitle = (text) => esc(text).replace(/\*([^*]+)\*/g, '<span class="hl">$1</span>');

  function getPath(obj, path) {
    return String(path).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  }
  function setPath(obj, path, value) {
    const keys = String(path).split('.');
    let o = obj;
    keys.slice(0, -1).forEach((k, i) => {
      if (o[k] == null) o[k] = /^\d+$/.test(keys[i + 1]) ? [] : {};
      o = o[k];
    });
    o[keys[keys.length - 1]] = value;
  }

  /** Tarjeta de reserva confirmada (misma marca en landing y portal) */
  function cardHTML(r, businessName) {
    const moved = r.status === 'Reprogramada';
    const rows = [
      ['Nombre', r.name], ['Fecha', r.date], ['Hora', r.time], ['Personas', r.people],
      ['Zona', r.zone], ['Teléfono', r.phone], ['Paquete', r.package],
    ].filter(([, v]) => v != null && v !== '');
    return `<div class="res-card">
      <div class="res-card-top">
        <span class="res-check ${moved ? 'warn' : ''}">✓</span>
        <div><strong>Reserva ${moved ? 'reprogramada' : 'confirmada'}</strong><span>${esc(businessName)} · ${esc(r.code)}</span></div>
      </div>
      <dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <div class="res-card-foot">Agregar al calendario</div>
    </div>`;
  }

  IR.utils = {
    DAYS, MONTHS, esc, norm, cap, addDays, nextDow, dayLabel, clock, genCode, initials, titleCase,
    slugify, uid, clone, ago, dayIndex, dayFromKey, fillTokens, richTitle, getPath, setPath, cardHTML,
  };
})(window.IR);
