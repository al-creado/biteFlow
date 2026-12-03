/* Date and time pickers in the Amylicious style (replacing the browser's own date and time boxes).
   The helpers at the top are pure and unit tested; the components below build the pop-ups in the page.
   UMD: module.exports in node (tests), window.Pickers in the browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Pickers = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const MONTHS_SHORT = MONTHS_LONG.map(m => m.slice(0, 3));
  const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
  const pad = n => String(n).padStart(2, '0');

  // ---------- dates (all local, as 'YYYY-MM-DD') ----------
  const toKey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parseKey = key => { const [y, m, d] = key.split('-').map(Number); return { y, m, d }; };
  const dateOf = key => { const { y, m, d } = parseKey(key); return new Date(y, m - 1, d, 12, 0, 0, 0); };
  function isKey(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
    const { y, m, d } = parseKey(s), t = new Date(y, m - 1, d, 12);
    return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d;
  }
  // Six Monday-first weeks (42 days) covering a month, so the pop-up never changes height.
  function monthGrid(year, month) {
    const first = new Date(year, month, 1, 12);
    const start = new Date(year, month, 1 - ((first.getDay() + 6) % 7), 12);
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start); d.setDate(start.getDate() + i);
      return { key: toKey(d), day: d.getDate(), inMonth: d.getMonth() === month && d.getFullYear() === year };
    });
  }
  function shiftMonth(year, month, n) { const t = year * 12 + month + n; return { year: Math.floor(t / 12), month: ((t % 12) + 12) % 12 }; }
  const monthLabel = (year, month) => MONTHS_LONG[month] + ' ' + year;
  const weekdayHeads = () => ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  function moveDay(key, n) { const d = dateOf(key); d.setDate(d.getDate() + n); return toKey(d); }
  function moveMonth(key, n) {                                   // keeps the day of the month where it exists, else the last day
    const { y, m, d } = parseKey(key), t = shiftMonth(y, m - 1, n);
    const last = new Date(t.year, t.month + 1, 0).getDate();
    return t.year + '-' + pad(t.month + 1) + '-' + pad(Math.min(d, last));
  }
  const longDate = key => { const d = dateOf(key); return WEEKDAYS_LONG[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS_LONG[d.getMonth()] + ' ' + d.getFullYear(); };
  const buttonDate = key => { if (!isKey(key)) return 'Choose a date'; const d = dateOf(key); return WEEKDAYS_LONG[d.getDay()].slice(0, 3) + ', ' + d.getDate() + ' ' + MONTHS_SHORT[d.getMonth()] + ' ' + d.getFullYear(); };

  // ---------- times ('HH:MM', 24 hour) ----------
  const validTime = s => /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(s));
  function to12h(hhmm) {
    const t = validTime(hhmm) ? hhmm : '09:00', [h24, m] = t.split(':').map(Number);
    return { h: h24 % 12 || 12, m, pm: h24 >= 12 };
  }
  const from12h = (h, m, pm) => pad((h % 12) + (pm ? 12 : 0)) + ':' + pad(m);
  function timeText(hhmm) { if (!validTime(hhmm)) return 'Choose a time'; const t = to12h(hhmm); return t.h + ':' + pad(t.m) + ' ' + (t.pm ? 'pm' : 'am'); }

  const helpers = { MINUTES, toKey, isKey, monthGrid, shiftMonth, monthLabel, weekdayHeads, moveDay, moveMonth, longDate, buttonDate, validTime, to12h, from12h, timeText };
  if (typeof document === 'undefined') return helpers;

  // ---------- the pop-ups ----------
  const CAL = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16"/></svg>';
  const CLOCK = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>';
  const LEFT = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
  const RIGHT = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
  let openPop = null;                                           // only one pop-up is open at a time

  function closeAny(focusBack) { if (openPop) openPop.close(focusBack); }
  document.addEventListener('pointerdown', e => { if (openPop && !openPop.contains(e.target)) closeAny(false); });
  window.addEventListener('resize', () => closeAny(false));
  window.addEventListener('scroll', e => { if (openPop && !openPop.pop.contains(e.target)) closeAny(false); }, true);

  function place(pop, button) {
    pop.style.left = '0px'; pop.style.top = '0px'; pop.hidden = false;
    const r = button.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    const below = window.innerHeight - r.bottom - 8, above = r.top - 8;
    const top = below >= h || below >= above ? r.bottom + 6 : Math.max(8, r.top - h - 6);
    pop.style.left = left + 'px'; pop.style.top = top + 'px';
  }
  // shared bits: the button that opens it, and opening/closing
  function wire(button, pop, state, onOpen) {
    const handle = {
      pop, contains: t => pop.contains(t) || button.contains(t),
      close(focusBack) {
        if (pop.hidden) return;
        pop.hidden = true; button.setAttribute('aria-expanded', 'false'); if (openPop === handle) openPop = null;
        if (focusBack) button.focus();
      },
      open() {                                                  // draw it, show it, then move the focus into it
        closeAny(false);
        const host = button.closest('dialog') || document.body;      // inside a modal window it has to live in that window to be seen
        if (pop.parentNode !== host) host.appendChild(pop);
        const focusSel = onOpen();
        place(pop, button); button.setAttribute('aria-expanded', 'true'); openPop = handle;
        const el = focusSel && pop.querySelector(focusSel); if (el) el.focus();
      }
    };
    button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => (pop.hidden ? handle.open() : handle.close(false)));
    pop.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); handle.close(true); } });
    return handle;
  }
  function makePop(kind, label) {
    const pop = document.createElement('div');
    pop.className = 'pk-pop pk-' + kind; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', label); pop.hidden = true;
    document.body.appendChild(pop);
    return pop;
  }
  const setButton = (button, icon, text, value, label) => {
    button.classList.add('picker-btn'); button.dataset.value = value || '';
    button.innerHTML = icon + '<span class="pk-text">' + text + '</span>';
    button.setAttribute('aria-label', (label ? label + ': ' : '') + text);
  };

  // ---- date picker: a month calendar ----
  function createDatePicker({ button, value, onChange, label }) {
    let current = isKey(value) ? value : '';
    let view = null, focusKey = '';
    const pop = makePop('date', 'Choose a date');
    const today = () => toKey(new Date());
    const sync = () => setButton(button, CAL, buttonDate(current), current, label);

    function render(focusSel) {
      const grid = monthGrid(view.year, view.month), t = today();
      pop.innerHTML =
        '<div class="pk-head"><button type="button" class="pk-nav" data-nav="-1" aria-label="Previous month">' + LEFT + '</button>' +
        '<b class="pk-title" aria-live="polite">' + monthLabel(view.year, view.month) + '</b>' +
        '<button type="button" class="pk-nav" data-nav="1" aria-label="Next month">' + RIGHT + '</button></div>' +
        '<div class="pk-weekdays" aria-hidden="true">' + weekdayHeads().map(w => '<span>' + w + '</span>').join('') + '</div>' +
        '<div class="pk-days" role="grid">' + grid.map(c =>
          '<button type="button" class="pk-day' + (c.inMonth ? '' : ' out') + (c.key === current ? ' sel' : '') + (c.key === t ? ' today' : '') + '" data-date="' + c.key +
          '" tabindex="' + (c.key === focusKey ? 0 : -1) + '" aria-label="' + longDate(c.key) + '"' + (c.key === current ? ' aria-pressed="true"' : '') + (c.key === t ? ' aria-current="date"' : '') + '>' + c.day + '</button>').join('') + '</div>' +
        '<div class="pk-foot"><button type="button" class="pk-today">Today</button><button type="button" class="pk-close">Close</button></div>';
      const el = focusSel && pop.querySelector(focusSel); if (el) el.focus();
    }
    const show = key => { const p = parseKey(key); view = { year: p.y, month: p.m - 1 }; };
    function choose(key) { current = key; sync(); handle.close(true); if (onChange) onChange(key); }
    function moveFocus(key) { focusKey = key; show(key); render('.pk-day[data-date="' + key + '"]'); }

    const handle = wire(button, pop, null, () => { focusKey = current || today(); show(focusKey); render(); return '.pk-day[data-date="' + focusKey + '"]'; });
    pop.addEventListener('click', e => {
      const nav = e.target.closest('[data-nav]'), day = e.target.closest('[data-date]');
      if (nav) { view = shiftMonth(view.year, view.month, Number(nav.dataset.nav)); render('[data-nav="' + nav.dataset.nav + '"]'); }
      else if (day) choose(day.dataset.date);
      else if (e.target.closest('.pk-today')) choose(today());
      else if (e.target.closest('.pk-close')) handle.close(true);
    });
    pop.addEventListener('keydown', e => {
      const day = e.target.closest('.pk-day'); if (!day) return;
      const k = day.dataset.date, step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (step) { e.preventDefault(); moveFocus(moveDay(k, step)); }
      else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); moveFocus(moveMonth(k, e.key === 'PageUp' ? -1 : 1)); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); const dow = (dateOf(k).getDay() + 6) % 7; moveFocus(moveDay(k, e.key === 'Home' ? -dow : 6 - dow)); }
    });
    sync();
    return { setValue(key) { current = isKey(key) ? key : ''; sync(); }, getValue: () => current, button };
  }

  // ---- time picker: hour, minute and am/pm ----
  function createTimePicker({ button, value, onChange, label }) {
    let current = validTime(value) ? value : '09:00';
    const pop = makePop('time', 'Choose a time');
    const sync = () => setButton(button, CLOCK, timeText(current), current, label);
    function render(focusSel) {
      const t = to12h(current);
      pop.innerHTML =
        '<div class="pk-cols"><div><div class="pk-sub">Hour</div><div class="pk-grid">' +
        Array.from({ length: 12 }, (_, i) => i + 1).map(h => '<button type="button" class="pk-opt' + (h === t.h ? ' sel' : '') + '" data-h="' + h + '" aria-pressed="' + (h === t.h) + '">' + h + '</button>').join('') + '</div></div>' +
        '<div><div class="pk-sub">Minute</div><div class="pk-grid">' +
        MINUTES.map(m => '<button type="button" class="pk-opt' + (m === t.m ? ' sel' : '') + '" data-m="' + m + '" aria-pressed="' + (m === t.m) + '">' + pad(m) + '</button>').join('') + '</div></div></div>' +
        '<div class="pk-ampm" role="group" aria-label="AM or PM">' +
        '<button type="button" class="pk-opt' + (!t.pm ? ' sel' : '') + '" data-pm="0" aria-pressed="' + (!t.pm) + '">AM</button>' +
        '<button type="button" class="pk-opt' + (t.pm ? ' sel' : '') + '" data-pm="1" aria-pressed="' + t.pm + '">PM</button></div>' +
        '<div class="pk-foot"><span class="pk-preview">' + timeText(current) + '</span><button type="button" class="pk-close pk-done">Done</button></div>';
      const el = focusSel && pop.querySelector(focusSel); if (el) el.focus();
    }
    const handle = wire(button, pop, null, () => { render(); return '.pk-opt[data-h="' + to12h(current).h + '"]'; });
    pop.addEventListener('click', e => {
      const o = e.target.closest('.pk-opt'); 
      if (o) {
        const t = to12h(current);
        if (o.dataset.h) t.h = Number(o.dataset.h); else if (o.dataset.m) t.m = Number(o.dataset.m); else t.pm = o.dataset.pm === '1';
        current = from12h(t.h, t.m, t.pm); sync(); render('.pk-opt[data-' + (o.dataset.h ? 'h' : o.dataset.m ? 'm' : 'pm') + '="' + (o.dataset.h || o.dataset.m || o.dataset.pm) + '"]');
        if (onChange) onChange(current);
      } else if (e.target.closest('.pk-close')) handle.close(true);
    });
    sync();
    return { setValue(v) { if (validTime(v)) { current = v; sync(); } }, getValue: () => current, button };
  }

  return Object.assign(helpers, { createDatePicker, createTimePicker });
});
