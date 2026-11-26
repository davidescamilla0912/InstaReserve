/* =========================================================
   InstaReserve — motor del bot de reservas
   Sin DOM ni tiempos: recibe texto y devuelve lo que el bot responde.
   La interfaz (landing o portal) se encarga de las animaciones.

   const bot = IR.createBot(company);
   bot.start()        → { messages, quick }
   bot.handle(texto)  → { messages, quick, placeholder?, reservation?, handoff? }
   messages: [{ text } | { type: 'card', res }]
   ========================================================= */
(function (IR) {
  'use strict';
  const U = IR.utils;

  const PLACEHOLDERS = { name: 'Escribe tu nombre…', phone: 'Escribe tu número…' };
  const NUMBER_WORDS = {
    un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
    diez: 10, once: 11, doce: 12, quince: 15, veinte: 20, pareja: 2, solo: 1, sola: 1,
  };
  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /** La palabra clave debe aparecer como palabra (o inicio de palabra): "dj" no coincide con "adjunto" */
  const hasWord = (t, kw) => {
    const k = U.norm(kw).trim();
    return !!k && new RegExp(`(^|[^a-z0-9])${reEsc(k)}`).test(t);
  };
  function parsePeople(t) {
    const digits = parseInt(t.replace(/\D+/g, ' ').trim(), 10);
    if (digits) return digits;
    const word = t.split(/[^a-z]+/).find((w) => NUMBER_WORDS[w]);
    return word ? NUMBER_WORDS[word] : 0;
  }

  IR.createBot = function createBot(company) {
    // Se lee la configuración en cada mensaje: si el portal la edita, el bot la usa al instante.
    const cfg = () => company;
    const msg = (key) => {
      const m = cfg().bot.messages || {};
      return m[key] != null ? m[key] : (IR.store ? IR.store.DEFAULT_MESSAGES[key] : '') || '';
    };

    let step = 'start';
    let data = {};

    const activeSteps = () => (cfg().booking.steps || []).filter((s) => s.on).map((s) => s.key);

    const ctx = (extra = {}) => ({
      negocio: cfg().brand.name,
      horario: cfg().hours.text,
      max: cfg().booking.maxPeople,
      personas: data.people,
      dia: data.daySay,
      hora: data.time,
      zona: data.zone,
      nombre: data.name ? data.name.split(' ')[0] : '',
      ...extra,
    });
    const say = (text, extra) => ({ text: U.fillTokens(text, ctx(extra)) });

    function dayOptions() {
      const open = (cfg().hours.openDays || []).length ? cfg().hours.openDays : [0, 1, 2, 3, 4, 5, 6];
      const out = [];
      for (let i = 0; i < 21 && out.length < 4; i++) {
        const d = U.addDays(i);
        if (!open.includes(d.getDay())) continue;
        const dayName = U.DAYS[d.getDay()];
        out.push({
          label: i === 0 ? 'Hoy' : i === 1 ? 'Mañana' : `${U.cap(dayName)} ${d.getDate()}`,
          say: i === 0 ? 'hoy' : i === 1 ? 'mañana' : `el ${dayName} ${d.getDate()}`,
          value: i === 0 ? 'Hoy · ' + U.dayLabel(d) : U.dayLabel(d),
          keys: [i === 0 ? 'hoy' : i === 1 ? 'manana' : '', U.norm(dayName)].filter(Boolean),
          date: d.getDate(),
        });
      }
      return out;
    }

    function question(key) {
      const b = cfg().booking;
      switch (key) {
        case 'people': return { m: say(msg('askPeople')), quick: b.peopleOptions };
        case 'day': return { m: say(msg('askDay')), quick: dayOptions().map((d) => d.label) };
        case 'time': return { m: say(msg('askTime')), quick: b.timeSlots };
        case 'zone': return { m: say(msg('askZone')), quick: b.zones };
        case 'name': return { m: say(msg('askName')), quick: [], placeholder: PLACEHOLDERS.name };
        case 'phone': return { m: say(msg('askPhone')), quick: [], placeholder: PLACEHOLDERS.phone };
        default: return { m: say(''), quick: [] };
      }
    }

    function ask(out, key) {
      const q = question(key);
      out.messages.push(q.m);
      out.quick = q.quick || [];
      out.placeholder = q.placeholder;
      return out;
    }

    function finish(out) {
      const res = {
        name: data.name || 'Cliente',
        people: data.people || '',
        date: data.date || '',
        time: data.time || '',
        zone: data.zone || '',
        phone: data.phone || '',
        package: data.package || '',
        code: U.genCode(cfg().booking.codePrefix),
        status: 'Confirmada',
      };
      out.messages.push({ type: 'card', res });
      out.messages.push(say(msg('confirmed')));
      out.quick = [msg('another') || 'Hacer otra reserva'];
      out.reservation = res;
      step = 'done';
      return out;
    }

    function advance(out) {
      const list = activeSteps();
      const i = step === 'start' ? -1 : list.indexOf(step);
      const next = list[i + 1];
      if (!next) return finish(out);
      step = next;
      return ask(out, next);
    }

    function matchFaq(t) {
      return (cfg().bot.faqs || []).find((f) =>
        (f.keywords || []).some((k) => hasWord(t, k)) && (f.answer || '').trim());
    }

    function startQuick() {
      return cfg().bot.quickStart && cfg().bot.quickStart.length ? cfg().bot.quickStart : ['Quiero reservar'];
    }

    return {
      get step() { return step; },

      start() {
        step = 'start';
        data = {};
        return { messages: [say(msg('greeting')), say(msg('intro'))].filter((m) => m.text), quick: startQuick() };
      },

      handle(text) {
        const raw = String(text || '').trim();
        const t = U.norm(raw);
        const out = { messages: [], quick: [] };
        const freeText = step === 'name' || step === 'phone';

        // 1. Traspaso a una persona del equipo
        const hk = (cfg().bot.handoffKeywords || []).filter(Boolean);
        if (!freeText && hk.some((k) => hasWord(t, k))) {
          out.messages.push(say(msg('handoff')));
          out.handoff = true;
          out.quick = step === 'start' || step === 'done' ? startQuick() : question(step).quick;
          return out;
        }

        // 2. Preguntas frecuentes (y el horario, que viene incluido)
        const atRest = step === 'start' || step === 'done';
        const faq = !freeText && matchFaq(t);
        const asksHours = atRest && /horario|a que hora|abren|abierto|cierran/.test(t);
        if (faq || asksHours) {
          out.messages.push(say(faq ? faq.answer : msg('hours')));
          if (atRest) {
            out.messages.push(say(msg('afterFaq')));
            out.quick = startQuick();
            return out;
          }
          return ask(out, step);
        }

        // 3. Inicio o nueva reserva
        if (atRest) {
          data = {};
          step = 'start';
          return advance(out);
        }

        // 4. Respuesta al paso actual
        const b = cfg().booking;
        switch (step) {
          case 'people': {
            const n = parsePeople(t);
            if (!n || n < 1) {
              out.messages.push(say(msg('invalidPeople')));
              out.quick = b.peopleOptions;
              return out;
            }
            if (b.maxPeople && n > Number(b.maxPeople)) {
              out.messages.push(say(msg('tooMany')));
              out.quick = b.peopleOptions;
              return out;
            }
            data.people = n;
            const pkg = (cfg().bot.packages || [])
              .filter((p) => p.name && n >= Number(p.minPeople || 0))
              .sort((a, c) => Number(c.minPeople) - Number(a.minPeople))[0];
            data.package = pkg ? pkg.name : '';
            if (pkg) out.messages.push(say(msg('package'), { paquete: pkg.name, minimo: pkg.minPeople, descripcion: pkg.description }));
            break;
          }
          case 'day': {
            const opts = dayOptions();
            const match = opts.find((o) => o.keys.some((k) => t.includes(k)))
              || opts.find((o) => new RegExp(`\\b${o.date}\\b`).test(t));
            data.date = match ? match.value : U.cap(raw);
            data.daySay = match ? match.say : raw;
            break;
          }
          case 'time': {
            const first = t.split(/\s/)[0];
            data.time = (b.timeSlots || []).find((x) => U.norm(x) === t)
              || (b.timeSlots || []).find((x) => first && U.norm(x).startsWith(first))
              || raw;
            break;
          }
          case 'zone':
            data.zone = (b.zones || []).find((z) => U.norm(z) === t) || U.cap(raw);
            break;
          case 'name':
            if (raw.length < 2) return ask(out, 'name');
            data.name = U.titleCase(raw);
            break;
          case 'phone':
            if (raw.replace(/\D/g, '').length < 7) {
              out.messages.push(say(msg('invalidPhone')));
              out.placeholder = PLACEHOLDERS.phone;
              return out;
            }
            data.phone = raw;
            break;
          default:
            break;
        }
        return advance(out);
      },
    };
  };
})(window.IR);
