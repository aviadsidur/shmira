// ===== אבטחה חמושה – מעבר ארז · סידור עבודה =====
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const uid = () => Math.random().toString(36).slice(2, 10);
const DAYS_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const LS_KEY = 'shmira.db';
const COLORS = ['#2f6fdb', '#1f9d55', '#d97706', '#9b4dca', '#d64545', '#0e9aa7', '#c2185b', '#5d6d7e'];
const { toMin, toTime } = Solver;

// ---------- Data ----------
function defaultDb() {
  return {
    version: 2, updatedAt: 0, metaUpdatedAt: 0,
    settings: { start: '07:00', end: '16:00', sw: 0, style: 'spread' },
    guards: [],
    positions: ["א'", "ב'", 'רחבה', "ג'"].map(name => ({ id: uid(), name, active: true })),
    days: {}
  };
}
function loadLocal() {
  try {
    const d = JSON.parse(localStorage.getItem(LS_KEY));
    if (!d) return defaultDb();
    if (d.version !== 2) { const n = defaultDb(); n.guards = (d.guards || []).map(g => ({ id: g.id, name: g.name, phone: g.phone || '', active: g.active !== false })); return n; }
    return Object.assign(defaultDb(), d);
  } catch { return defaultDb(); }
}
let db = loadLocal();
if (!localStorage.getItem(LS_KEY)) localStorage.setItem(LS_KEY, JSON.stringify(db));
let currentDate = isoDate(new Date());
let mode = 'pos';

function writeLocal() { localStorage.setItem(LS_KEY, JSON.stringify(db)); }
// ----- Day sections: each part of a day is versioned separately, so two managers editing
// different parts of the same day (e.g. one fills the schedule, the other marks who works) never erase each other.
function daySections(day) {
  const sec = {
    roster: { roster: day.roster || {}, opening: day.opening || [], early: day.early ?? null },
    hours: { start: day.start, end: day.end, sw: day.sw },
    closedAll: { closedAll: day.closedAll || [] },
    notes: { notes: day.notes || '' }
  };
  const keys = new Set([...Object.keys(day.grid || {}), ...Object.keys(day.closed || {}),
    ...Object.keys(day.locked || {}).map(k => k.split('|')[0])]);
  keys.forEach(k => {
    const locked = {};
    Object.keys(day.locked || {}).forEach(l => { if (l.startsWith(k + '|') && day.locked[l]) locked[l] = true; });
    sec['slot:' + k] = { grid: day.grid?.[k] || {}, closed: day.closed?.[k] || [], locked };
  });
  return sec;
}
function applySection(day, name, v) {
  if (name === 'roster') { day.roster = v.roster; day.opening = v.opening; day.early = v.early; }
  else if (name === 'hours') { day.start = v.start; day.end = v.end; day.sw = v.sw; }
  else if (name === 'closedAll') day.closedAll = v.closedAll;
  else if (name === 'notes') day.notes = v.notes;
  else if (name.startsWith('slot:')) {
    const k = name.slice(5);
    day.grid = day.grid || {}; day.closed = day.closed || {}; day.locked = day.locked || {};
    day.grid[k] = v.grid; day.closed[k] = v.closed;
    Object.keys(day.locked).forEach(l => { if (l.startsWith(k + '|')) delete day.locked[l]; });
    Object.assign(day.locked, v.locked);
  }
}
const lastSaved = {}; // iso -> JSON of each section as last saved, to send only what changed
function snapshot(iso) {
  const d = db.days[iso]; if (!d) return;
  lastSaved[iso] = Object.fromEntries(Object.entries(daySections(d)).map(([k, v]) => [k, JSON.stringify(v)]));
}
function saveDay() {
  const d = db.days[currentDate], prev = lastSaved[currentDate] || {};
  const cur = daySections(d), changed = [];
  new Set([...Object.keys(cur), ...Object.keys(prev)]).forEach(n => { if (JSON.stringify(cur[n] ?? null) !== (prev[n] ?? null)) changed.push(n); });
  if (!d.updatedAt) ['roster', 'hours', 'closedAll', 'notes'].forEach(n => { if (!changed.includes(n)) changed.push(n); });
  d.updatedAt = Date.now(); db.updatedAt = d.updatedAt;
  snapshot(currentDate); writeLocal();
  if (window.Cloud && Cloud.user() && changed.length) Cloud.saveDay(currentDate, d, changed);
}
function saveMeta() {
  db.metaUpdatedAt = db.updatedAt = Date.now(); writeLocal();
  if (window.Cloud && Cloud.user()) Cloud.saveMeta({ guards: db.guards, positions: db.positions, settings: db.settings, metaUpdatedAt: db.metaUpdatedAt });
}

// ---------- Dates ----------
function isoDate(d) { const z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; }
function shiftDate(iso, n) { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoDate(d); }
function prettyDate(iso) { const d = new Date(iso + 'T12:00:00'); return `יום ${DAYS_HE[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`; }

const guardById = id => db.guards.find(g => g.id === id);
const posById = id => db.positions.find(p => p.id === id);
const posColor = id => COLORS[Math.max(0, db.positions.findIndex(p => p.id === id)) % COLORS.length];
const ltr = s => '\u2066' + s + '\u2069'; // keeps times like 07:00–16:00 in the right order inside Hebrew text
const gName = id => guardById(id)?.name || '?';

// ---------- Day ----------
function prevDayWithRoster(iso) {
  return Object.keys(db.days).filter(d => d < iso && db.days[d].updatedAt && Object.keys(db.days[d].roster || {}).length).sort().pop();
}
function newDay(iso) {
  const s = db.settings, prev = prevDayWithRoster(iso), roster = {};
  if (prev) Object.keys(db.days[prev].roster).forEach(g => { if (guardById(g)?.active !== false && guardById(g)) roster[g] = { from: s.start, to: s.end }; });
  return { start: s.start, end: s.end, sw: s.sw, roster, early: null, opening: [], closedAll: [], closed: {}, grid: {}, locked: {}, notes: '', updatedAt: 0 };
}
function getDay(iso = currentDate) {
  if (!db.days[iso]) db.days[iso] = newDay(iso);
  return db.days[iso];
}
const daySlots = day => Solver.slots(day.start, day.end, +day.sw);
const activePositions = () => db.positions.filter(p => p.active !== false);
function openPositions(day, slot) {
  return activePositions().map(p => p.id).filter(p => !day.closedAll.includes(p) && !(day.closed[slot.key] || []).includes(p));
}
const rosterIds = day => Object.keys(day.roster).filter(g => guardById(g));
const isPresent = (day, g, slot) => { const r = day.roster[g]; return !!r && toMin(r.from) <= slot.start && toMin(r.to) >= slot.end; };

// History: what each guard did on previous days (for variety)
function dayPattern(day, g) {
  let full = '';
  daySlots(day).forEach(s => {
    const row = day.grid[s.key] || {};
    const p = Object.keys(row).find(k => row[k] === g);
    full += p ? p + ',' : (isPresent(day, g, s) ? 'R,' : 'X,');
  });
  const mask = full.split(',').map(x => (x === 'R' || x === 'X' || !x) ? x : 'W').join(',');
  return { full, mask };
}
function buildCtx(day, fromIdx = 0) {
  const slots = daySlots(day), guards = rosterIds(day);
  const histPos = {}, histPat = {};
  for (let age = 1; age <= 21; age++) {
    const d = db.days[shiftDate(currentDate, -age)];
    if (!d || !d.updatedAt) continue;
    const w = age <= 7 ? 2 : 1;
    for (const [key, row] of Object.entries(d.grid || {}))
      for (const [p, g] of Object.entries(row)) histPos[g + key + p] = (histPos[g + key + p] || 0) + w;
    if (age <= 10) guards.forEach(g => { if (d.roster && d.roster[g]) (histPat[g] = histPat[g] || []).push(dayPattern(d, g)); });
  }
  const preMin = toMin(day.start) - toMin('06:00');
  return {
    slots, guards, early: day.early, style: db.settings.style || 'spread',
    present: (g, s) => isPresent(day, g, s),
    open: i => openPositions(day, slots[i]),
    locked: i => {
      const row = day.grid[slots[i].key] || {}, open = openPositions(day, slots[i]), out = {};
      // before the re-plan hour: keep what happened. From that hour on: rebuild from scratch
      // (manual locks only count when planning the whole day from the start)
      Object.entries(row).forEach(([p, g]) => { if (open.includes(p) && (i < fromIdx || (fromIdx === 0 && day.locked[slots[i].key + '|' + p]))) out[p] = g; });
      return out;
    },
    histPos: (g, key, p) => histPos[g + key + p] || 0,
    histPatterns: g => histPat[g] || [],
    // opening team: gets the easier slots only as a tie-breaker – never at the expense of the other guards
    opening: (day.opening || []).filter(g => g !== day.early && day.roster[g]),
    // whoever stood 06:00–07:00 really worked that hour, so it counts in the fair split
    preWork: day.early && preMin > 0 ? { [day.early]: Math.round(preMin / 60) } : {}
  };
}
function gridArray(day) { return daySlots(day).map(s => day.grid[s.key] || {}); }

// ---------- UI helpers ----------
function toast(msg, ms = 2400) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  kids.flat().forEach(k => k != null && e.append(k));
  return e;
}
function timeSelect(options, value, onchange) {
  const s = el('select', { class: 'mini', onchange: e => onchange(e.target.value) });
  options.forEach(t => s.append(el('option', { value: t, selected: t === value }, t)));
  return s;
}

// ---------- Tabs ----------
$$('.tabbar button').forEach(b => b.addEventListener('click', () => {
  $$('.tabbar button').forEach(x => x.classList.toggle('active', x === b));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + b.dataset.view));
  renderAll(); window.scrollTo(0, 0);
}));
$$('.seg button').forEach(b => b.addEventListener('click', () => {
  mode = b.dataset.mode; $$('.seg button').forEach(x => x.classList.toggle('on', x === b)); renderGrid();
}));

// ---------- Daily view ----------
function renderDay() {
  // a day nobody edited yet is rebuilt fresh (so it picks up the latest roster and settings)
  if (db.days[currentDate] && !db.days[currentDate].updatedAt) delete db.days[currentDate];
  const day = getDay();
  $('#dateLabel').textContent = prettyDate(currentDate) + (currentDate === isoDate(new Date()) ? ' · היום' : '');
  $('#dateInput').value = currentDate;
  $('#dayStart').value = day.start; $('#dayEnd').value = day.end; $('#daySw').value = String(day.sw);
  $('#hoursSummary').textContent = `(${ltr(day.start + '–' + day.end)}${+day.sw ? ', חילוף ב-' + ltr(':' + String(day.sw).padStart(2, '0')) : ''})`;
  renderRoster(); renderGrid();
  $('#dayNotes').value = day.notes || '';
}

function renderRoster() {
  const day = getDay(), list = $('#rosterList'); list.innerHTML = '';
  const times = Solver.boundaries(day.start, day.end, +day.sw);
  const guards = db.guards.filter(g => g.active !== false);
  if (!guards.length) list.append(el('div', { class: 'empty-state' }, 'עדיין אין מאבטחים – הוסף במסך "מאבטחים"'));
  guards.forEach(g => {
    const r = day.roster[g.id];
    const row = el('div', { class: 'roster-row' + (r ? ' on' : '') },
      el('label', { class: 'roster-name' },
        el('input', { type: 'checkbox', checked: !!r, onchange: e => {
          if (e.target.checked) day.roster[g.id] = { from: day.start, to: day.end };
          else {
            delete day.roster[g.id];
            if (day.early === g.id) day.early = null;
            day.opening = (day.opening || []).filter(x => x !== g.id);
            for (const row of Object.values(day.grid)) for (const [p, x] of Object.entries(row)) if (x === g.id) delete row[p];
          }
          saveDay(); renderDay();
        } }), el('span', {}, g.name), r && g.id === earlySuggestion(day)?.g ? el('span', { class: 'rec-tag' }, '⭐') : null));
    if (r) {
      row.append(
        el('span', { class: 'times' },
          timeSelect(times.slice(0, -1), r.from, v => { r.from = v; saveDay(); renderDay(); }), '–',
          timeSelect(times.slice(1), r.to, v => { r.to = v; saveDay(); renderDay(); })),
        el('button', { class: 'early' + ((day.opening || []).includes(g.id) ? ' on open' : ''), title: 'צוות פתיחה מוקדמת', onclick: () => {
          const op = day.opening = day.opening || [];
          if (op.includes(g.id)) { day.opening = op.filter(x => x !== g.id); if (day.early === g.id) day.early = null; }
          else op.push(g.id);
          saveDay(); renderDay();
        } }, '🌅'),
        el('button', { class: 'early' + (day.early === g.id ? ' on' : ''), title: 'עומד מ-06:00 – מתחיל במנוחה', onclick: () => {
          day.early = day.early === g.id ? null : g.id;
          if (day.early) { day.opening = day.opening || []; if (!day.opening.includes(g.id)) day.opening.push(g.id); }
          saveDay(); renderDay();
        } }, '⏰'));
    }
    list.append(row);
  });
  renderEarlyHint(day);
  const n = rosterIds(day).length;
  const nOpen = (day.opening || []).filter(g => day.roster[g]).length;
  $('#rosterCount').textContent = `(${n} עובדים${nOpen ? ' · 🌅 ' + nOpen : ''}${day.early ? ' · ⏰ ' + gName(day.early) : ''})`;
}
// Who should stand from 06:00: whoever did it least in the last 30 days, and longest ago
// Who from the opening team should stand from 06:00: lowest share of "06:00" out of their opening days, then longest ago
function earlySuggestion(day) {
  const cands = rosterIds(day).filter(g => (day.opening || []).includes(g));
  if (cands.length < 2) return null;
  const info = cands.map(g => {
    let count = 0, opened = 0, last = null;
    for (let age = 1; age <= 120; age++) {
      const d = db.days[shiftDate(currentDate, -age)];
      if (!d || !d.updatedAt) continue;
      const inOpen = (d.opening || []).includes(g) || d.early === g;
      if (d.early === g && last === null) last = age;
      if (age <= 60 && inOpen) { opened++; if (d.early === g) count++; }
    }
    return { g, count, opened, rate: opened ? count / opened : 0, last };
  });
  info.sort((x, y) => x.rate - y.rate || x.count - y.count || (y.last ?? 1e9) - (x.last ?? 1e9) || gName(x.g).localeCompare(gName(y.g), 'he'));
  return info[0];
}
function renderEarlyHint(day) {
  const box = $('#earlyHint'); box.innerHTML = '';
  const nOpen = rosterIds(day).filter(g => (day.opening || []).includes(g)).length;
  if (rosterIds(day).length && nOpen < 2 && !day.early) {
    box.append(el('div', { class: 'rec info-rec' }, '🌅 סמן את צוות הפתיחה המוקדמת – ואמליץ מי מהם יעמוד מ-06:00'));
    return;
  }
  const s = earlySuggestion(day);
  if (!s) return;
  const why = s.last === null ? 'עוד לא עמד מ-06:00' : `פעם אחרונה לפני ${s.last === 1 ? 'יום' : s.last + ' ימים'} · ${s.count} מתוך ${s.opened} פתיחות בחודשיים האחרונים`;
  if (day.early === s.g) { box.append(el('div', { class: 'rec ok-rec' }, `⭐ ⏰ ${gName(s.g)} – בהתאם להמלצה (${why})`)); return; }
  box.append(el('div', { class: 'rec' },
    el('span', {}, `⭐ מצוות הפתיחה, מומלץ לעמוד מ-06:00: `, el('b', {}, gName(s.g)), el('small', {}, ` (${why})`)),
    el('button', { class: 'chip accent', onclick: () => { day.early = s.g; saveDay(); renderDay(); } }, 'סמן ⏰')));
}
$('#rosterAll').onclick = () => {
  const day = getDay();
  db.guards.filter(g => g.active !== false).forEach(g => { if (!day.roster[g.id]) day.roster[g.id] = { from: day.start, to: day.end }; });
  saveDay(); renderDay();
};
$('#rosterPrev').onclick = () => {
  const prev = prevDayWithRoster(currentDate);
  if (!prev) return toast('אין יום קודם');
  const day = getDay(); day.roster = {};
  Object.keys(db.days[prev].roster).forEach(g => { if (guardById(g)) day.roster[g] = { from: day.start, to: day.end }; });
  day.early = null; day.opening = []; saveDay(); renderDay(); toast('הועתק מ' + prettyDate(prev));
};

// Changing the day's hours keeps everything that still fits (e.g. extending the end adds hours, nothing is erased)
function changeHours(field, value) {
  const day = getDay();
  const old = { start: day.start, end: day.end, sw: day.sw }, oldSlots = daySlots(day);
  const next = { ...old, [field]: field === 'sw' ? +value : value };
  if (toMin(next.end) <= toMin(next.start)) { toast('שעת הסיום חייבת להיות אחרי ההתחלה'); return renderDay(); }
  const newSlots = Solver.slots(next.start, next.end, +next.sw);
  const same = s => newSlots.find(n => n.key === s.key && n.end === s.end);
  const lost = oldSlots.filter(s => !same(s) && Object.keys(day.grid[s.key] || {}).length);
  if (lost.length && !confirm(`השינוי ימחק את השיבוץ בשעות: ${lost.map(s => s.key).join(', ')}. להמשיך?`)) return renderDay();
  Object.assign(day, next);
  // drop only hours that no longer exist in the same form
  oldSlots.forEach(s => {
    if (same(s)) return;
    delete day.grid[s.key]; delete day.closed[s.key];
    Object.keys(day.locked).forEach(k => { if (k.startsWith(s.key + '|')) delete day.locked[k]; });
  });
  // guards who started/ended with the day follow the new hours; late arrivals / early leavers keep their times
  Object.values(day.roster).forEach(r => {
    if (r.from === old.start || toMin(r.from) < toMin(day.start)) r.from = day.start;
    if (r.to === old.end || toMin(r.to) > toMin(day.end)) r.to = day.end;
  });
  saveDay(); renderDay();
  // new hours at the end of the day: point "from" at them so one tap on ⚡ fills them fairly
  const firstNew = newSlots.findIndex(n => !oldSlots.find(o => o.key === n.key && o.end === n.end));
  if (firstNew > 0 && oldSlots.some(s => Object.keys(day.grid[s.key] || {}).length)) {
    $('#fromSlot').value = String(firstNew);
    toast(`נוספו שעות מ-${newSlots[firstNew].key} · לחץ ⚡ לשיבוץ שוויוני`, 4000);
  }
}
$('#dayStart').onchange = e => changeHours('start', e.target.value);
$('#dayEnd').onchange = e => changeHours('end', e.target.value);
$('#daySw').onchange = e => changeHours('sw', e.target.value);

function renderGrid() {
  const day = getDay(), slots = daySlots(day), table = $('#grid');
  const ctx = buildCtx(day), issues = Solver.validate(ctx, gridArray(day));
  table.innerHTML = '';
  // "from" select for re-planning
  const fs = $('#fromSlot'), prevVal = fs.value; fs.innerHTML = '';
  slots.forEach((s, i) => fs.append(el('option', { value: i }, s.key)));
  const nowIdx = currentDate === isoDate(new Date()) ? slots.findIndex(s => { const m = new Date().getHours() * 60 + new Date().getMinutes(); return m >= s.start && m < s.end; }) : -1;
  // default "from": the current hour, but only if the earlier hours already have a schedule
  const earlierFilled = nowIdx > 0 && slots.slice(0, nowIdx).some(s => Object.keys(day.grid[s.key] || {}).length);
  fs.value = prevVal && +prevVal < slots.length && renderGrid._date === currentDate ? prevVal : String(earlierFilled ? nowIdx : 0);
  renderGrid._date = currentDate;

  const positions = activePositions();
  if (mode === 'pos') {
    $('#gridHint').textContent = 'לחיצה על משבצת = שינוי ידני (🔒 נשמר בשיבוץ אוטומטי) או סגירת עמדה משעה מסוימת. לחיצה על שם עמדה = סגירה/פתיחה לכל היום.';
    const head = el('tr', {}, el('th', {}, 'שעה'));
    positions.forEach(p => {
      const closed = day.closedAll.includes(p.id);
      head.append(el('th', { class: 'pos-head' + (closed ? ' closed' : ''), style: `--c:${posColor(p.id)}`, onclick: () => {
        day.closedAll = closed ? day.closedAll.filter(x => x !== p.id) : [...day.closedAll, p.id];
        if (!closed) Object.values(day.grid).forEach(r => delete r[p.id]);
        saveDay(); renderGrid();
      } }, p.name, closed ? el('small', {}, 'סגורה') : null));
    });
    table.append(el('thead', {}, head));
    const body = el('tbody');
    slots.forEach((s, i) => {
      const tr = el('tr', {}, el('th', { class: 'time' }, s.key));
      positions.forEach(p => {
        const closedAll = day.closedAll.includes(p.id), closed = closedAll || (day.closed[s.key] || []).includes(p.id);
        const g = (day.grid[s.key] || {})[p.id], locked = day.locked[s.key + '|' + p.id], iss = issues[i + '|' + p.id];
        const td = el('td', {
          class: 'cell' + (closed ? ' closed' : g ? ' filled' : ' empty') + (iss ? ' bad' : ''),
          title: iss ? iss.join('\n') : '',
          onclick: () => closedAll ? null : openCell(i, p.id)
        }, closed ? '—' : g ? gName(g) : '+', locked && !closed ? el('i', { class: 'lock' }, '🔒') : null);
        tr.append(td);
      });
      body.append(tr);
    });
    table.append(body);
  } else {
    $('#gridHint').textContent = 'לחיצה על שם מאבטח ⇄ = החלפה עם מאבטח אחר (שעה, מהשעה עד הסוף או כל היום). זו גם הטבלה שנשלחת כתמונה.';
    buildGuardTable(table, day, issues, true);
  }
  renderWarnings(day, issues, ctx);
}

function guardRows(day) {
  const slots = daySlots(day);
  return rosterIds(day).map(g => {
    const cells = slots.map(s => {
      const row = day.grid[s.key] || {};
      const p = Object.keys(row).find(k => row[k] === g);
      return { p, present: isPresent(day, g, s) };
    });
    return { g, cells, hours: cells.filter(c => c.p).length };
  }).sort((a, b) => gName(a.g).localeCompare(gName(b.g), 'he'));
}
function buildGuardTable(table, day, issues = {}, tappable = false) {
  const slots = daySlots(day);
  table.innerHTML = '';
  table.append(el('thead', {}, el('tr', {}, el('th', {}, 'מאבטח'), slots.map(s => el('th', { class: 'time-h' }, s.key)), el('th', {}, 'שעות'))));
  const body = el('tbody');
  guardRows(day).forEach(({ g, cells, hours }) => {
    body.append(el('tr', {},
      el('th', { class: 'gname' + (tappable ? ' tap' : ''), onclick: tappable ? () => openSwap(g) : null }, gName(g), day.early === g ? ' ⏰' : (day.opening || []).includes(g) ? ' 🌅' : '', tappable ? el('span', { class: 'swap-ic' }, ' ⇄') : null),
      cells.map(c => c.p
        ? el('td', { class: 'gcell', style: `--c:${posColor(c.p)}` }, posById(c.p)?.name || '?')
        : el('td', { class: 'gcell ' + (c.present ? 'rest' : 'absent') }, c.present ? 'מנוחה' : '')),
      el('td', { class: 'total' }, hours)));
  });
  table.append(body);
}

function renderWarnings(day, issues, ctx) {
  const w = $('#warnings'); w.innerHTML = '';
  const slots = daySlots(day);
  let empty = 0;
  slots.forEach((s, i) => ctx.open(i).forEach(p => { if (!(day.grid[s.key] || {})[p]) empty++; }));
  const nIssues = Object.keys(issues).length;
  if (!rosterIds(day).length) return w.append(el('div', { class: 'warn' }, 'סמן קודם מי עובד היום (שלב 1)'));
  if (empty) w.append(el('div', { class: 'warn' }, `⚠️ ${empty} משבצות לא מאוישות`));
  if (nIssues) w.append(el('div', { class: 'warn bad' }, `⛔ ${nIssues} משבצות שוברות כלל (מסומנות באדום – לחיצה מציגה את הסיבה)`));
  // capacity check: with max 2 hours in a row, each guard can cover at most 2 of every 3 slots
  const need = slots.reduce((a, s, i) => a + ctx.open(i).length, 0);
  const cap = rosterIds(day).reduce((a, g) => {
    const pres = slots.filter(s => isPresent(day, g, s)).length - (g === day.early ? 1 : 0);
    return a + Math.max(0, pres - Math.floor(pres / 3));
  }, 0);
  if (need > cap) w.append(el('div', { class: 'warn' }, `ℹ️ לפי כלל השעתיים אפשר לאייש לכל היותר ${cap} מתוך ${need} משבצות. שקול לסגור עמדה בחלק מהשעות.`));
  else if (rosterIds(day).length && !empty && !nIssues && Object.keys(day.grid).length) w.append(el('div', { class: 'ok' }, '✅ הסידור מלא ותקין'));
}

// ----- Cell editor -----
let cellCtx = null;
function openCell(i, pid) {
  const day = getDay(), s = daySlots(day)[i];
  cellCtx = { i, pid, key: s.key };
  $('#cellTitle').textContent = `${posById(pid).name} · ${ltr(s.label)}`;
  const box = $('#cellOptions'); box.innerHTML = '';
  const row = day.grid[s.key] || {}, cur = row[pid];
  const prevRow = i > 0 ? day.grid[daySlots(day)[i - 1].key] || {} : {};
  rosterIds(day).sort((a, b) => gName(a).localeCompare(gName(b), 'he')).forEach(g => {
    const elsewhere = Object.keys(row).find(p => row[p] === g && p !== pid);
    const notes = [];
    if (!isPresent(day, g, s)) notes.push('לא במשמרת');
    if (elsewhere) notes.push('יתחלף איתו מ' + posById(elsewhere)?.name);
    if (prevRow[pid] === g) notes.push('היה כאן שעה קודמת');
    box.append(el('button', { class: 'toggle' + (cur === g ? ' on' : '') + (notes.length ? ' dim' : ''), onclick: () => setCell(g) },
      gName(g), notes.length ? el('small', {}, ' (' + notes.join(', ') + ')') : null));
  });
  box.append(el('button', { class: 'toggle', onclick: () => setCell(null) }, 'ריק'));
  // open / close the position: this hour only, or from this hour to the end of the day
  const isClosed = (day.closed[s.key] || []).includes(pid), last = i === daySlots(day).length - 1;
  const act = el('div', { class: 'close-row' }, el('b', {}, isClosed ? `🔓 פתיחת ${posById(pid).name}:` : `⛔ סגירת ${posById(pid).name}:`));
  act.append(el('button', { class: 'toggle', onclick: () => setRange(!isClosed, false) }, 'רק בשעה זו'));
  if (!last) act.append(el('button', { class: 'toggle', onclick: () => setRange(!isClosed, true) }, `מ-${s.key} עד סוף היום`));
  $('#cellActions').innerHTML = ''; $('#cellActions').append(act);
  $('#cellSheet').hidden = false;
}
function setRange(close, toEnd) {
  const day = getDay(), { i, pid } = cellCtx, slots = daySlots(day);
  slots.forEach((s, j) => {
    if (j < i || (!toEnd && j > i)) return;
    const list = day.closed[s.key] = (day.closed[s.key] || []).filter(x => x !== pid);
    if (close) {
      list.push(pid);
      if (day.grid[s.key]) delete day.grid[s.key][pid];
      delete day.locked[s.key + '|' + pid];
    }
  });
  $('#cellSheet').hidden = true; saveDay(); renderGrid();
  const name = posById(pid).name, when = toEnd ? `מ-${slots[i].key} עד סוף היום` : `ב-${slots[i].key}`;
  toast(`${name} ${close ? 'נסגרה' : 'נפתחה'} ${when} · לחץ ⚡ לשיבוץ מחדש`, 3500);
  $('#fromSlot').value = String(i);
}
function setCell(v) {
  const day = getDay(), { key, pid } = cellCtx;
  day.grid[key] = day.grid[key] || {};
  day.closed[key] = day.closed[key] || [];
  if (v === '__closed') { day.closed[key].push(pid); delete day.grid[key][pid]; delete day.locked[key + '|' + pid]; }
  else if (v === '__open') { day.closed[key] = day.closed[key].filter(x => x !== pid); }
  else {
    if (v) {
      // the chosen guard stands elsewhere this hour -> the two simply trade places
      const cur = day.grid[key][pid];
      for (const [p, g] of Object.entries(day.grid[key])) if (g === v && p !== pid) {
        if (cur) { day.grid[key][p] = cur; day.locked[key + '|' + p] = true; } else { delete day.grid[key][p]; delete day.locked[key + '|' + p]; }
      }
      day.grid[key][pid] = v;
    } else delete day.grid[key][pid];
    day.locked[key + '|' + pid] = true;
  }
  $('#cellSheet').hidden = true; saveDay(); renderGrid();
}
// ----- Swap two guards -----
let swapCtx = null;
function openSwap(g) {
  const day = getDay(), slots = daySlots(day);
  swapCtx = { a: g, b: null };
  $('#swapTitle').textContent = `⇄ החלפה: ${gName(g)} עם…`;
  const box = $('#swapGuards'); box.innerHTML = '';
  rosterIds(day).filter(x => x !== g).sort((x, y) => gName(x).localeCompare(gName(y), 'he')).forEach(x => box.append(
    el('button', { class: 'toggle', onclick: e => { swapCtx.b = x; $$('#swapGuards .toggle').forEach(t => t.classList.toggle('on', t === e.currentTarget)); $('#swapRange').hidden = false; } }, gName(x))));
  const sel = $('#swapHour'); sel.innerHTML = '';
  slots.forEach((s, i) => sel.append(el('option', { value: i }, s.label)));
  sel.value = $('#fromSlot').value || '0';
  $('#swapRange').hidden = true;
  $('#swapSheet').hidden = false;
}
function doSwap(mode) {
  const day = getDay(), slots = daySlots(day), { a, b } = swapCtx;
  if (!b) return;
  const h = +$('#swapHour').value;
  const [from, to] = mode === 'hour' ? [h, h] : mode === 'rest' ? [h, slots.length - 1] : [0, slots.length - 1];
  for (let i = from; i <= to; i++) {
    const k = slots[i].key, row = day.grid[k] || (day.grid[k] = {});
    Object.keys(row).forEach(p => {
      if (row[p] === a) { row[p] = b; day.locked[k + '|' + p] = true; }
      else if (row[p] === b) { row[p] = a; day.locked[k + '|' + p] = true; }
    });
  }
  if (mode === 'day') {
    // whole day: they also trade arrival/departure times and the ⏰ / 🌅 marks
    [day.roster[a], day.roster[b]] = [day.roster[b], day.roster[a]];
    if (day.early === a) day.early = b; else if (day.early === b) day.early = a;
    const op = day.opening || [], ia = op.includes(a), ib = op.includes(b);
    day.opening = op.filter(x => x !== a && x !== b).concat(ia ? [b] : [], ib ? [a] : []);
  }
  $('#swapSheet').hidden = true; saveDay(); renderDay();
  const issues = Object.keys(Solver.validate(buildCtx(day), gridArray(day))).length;
  const what = mode === 'hour' ? `ב-${slots[h].key}` : mode === 'rest' ? `מ-${slots[h].key} עד הסוף` : 'לכל היום';
  toast(`${gName(a)} ⇄ ${gName(b)} ${what}` + (issues ? ` · ⚠️ ${issues} משבצות שוברות כלל (באדום)` : ' ✅'), 4000);
}
$('#swapHourBtn').onclick = () => doSwap('hour');
$('#swapRestBtn').onclick = () => doSwap('rest');
$('#swapDayBtn').onclick = () => doSwap('day');
$('#swapCancel').onclick = () => { $('#swapSheet').hidden = true; };
$('#swapSheet').onclick = e => { if (e.target.id === 'swapSheet') $('#swapSheet').hidden = true; };

$('#cellUnlock').onclick = () => { const day = getDay(); delete day.locked[cellCtx.key + '|' + cellCtx.pid]; $('#cellSheet').hidden = true; saveDay(); renderGrid(); };
$('#cellClose').onclick = () => { $('#cellSheet').hidden = true; };
$('#cellSheet').onclick = e => { if (e.target.id === 'cellSheet') $('#cellSheet').hidden = true; };

// ----- Auto schedule -----
$('#autoBtn').onclick = () => {
  const day = getDay();
  if (!rosterIds(day).length) return toast('סמן קודם מי עובד היום');
  const fromIdx = +$('#fromSlot').value || 0;
  const ctx = buildCtx(day, fromIdx);
  $('#autoBtn').disabled = true; $('#autoBtn').textContent = '⏳ מחשב…';
  setTimeout(() => {
    const best = Solver.solve(ctx, 1500);
    const d = getDay(), slots = daySlots(d);
    slots.forEach((s, i) => {
      if (i < fromIdx) return;
      d.grid[s.key] = best.grid[i];
      if (fromIdx > 0) Object.keys(d.locked).forEach(k => { if (k.startsWith(s.key + '|')) delete d.locked[k]; });
    });
    $('#autoBtn').disabled = false; $('#autoBtn').textContent = '⚡ שבץ אוטומטית';
    saveDay(); renderGrid();
    toast(best.ev.empty ? `שובץ · ${best.ev.empty} משבצות נשארו ריקות` : (fromIdx ? `שובץ מחדש מ-${slots[fromIdx].key}` : 'הסידור מוכן ✅'));
  }, 30);
};
$('#clearBtn').onclick = () => {
  const day = getDay(), fromIdx = +$('#fromSlot').value || 0, slots = daySlots(day);
  if (!confirm(`לנקות את השיבוץ מ-${slots[fromIdx].key} ועד סוף היום (כולל שינויים ידניים)?`)) return;
  slots.forEach((s, i) => { if (i >= fromIdx) { delete day.grid[s.key]; Object.keys(day.locked).forEach(k => k.startsWith(s.key + '|') && delete day.locked[k]); } });
  saveDay(); renderGrid();
};

$('#prevDay').onclick = () => { currentDate = shiftDate(currentDate, -1); renderDay(); };
$('#nextDay').onclick = () => { currentDate = shiftDate(currentDate, 1); renderDay(); };
$('#dateInput').onchange = e => { if (e.target.value) { currentDate = e.target.value; renderDay(); } };
$('#dayNotes').oninput = e => { getDay().notes = e.target.value; saveDay(); };
$('#printBtn').onclick = () => { if (mode !== 'guard') $('.seg button[data-mode=guard]').click(); setTimeout(() => window.print(), 100); };

// ---------- Image ----------
function drawImage() {
  const day = getDay(), slots = daySlots(day), rows = guardRows(day);
  const S = 2, nameW = 150, cellW = 96, totW = 70, rowH = 52, headH = 120, colH = 44, pad = 24;
  const W = pad * 2 + nameW + cellW * slots.length + totW;
  const notesH = day.notes?.trim() ? 50 : 0;
  const H = headH + colH + rowH * rows.length + pad + notesH + 30;
  const c = document.createElement('canvas'); c.width = W * S; c.height = H * S;
  const x = c.getContext('2d'); x.scale(S, S); x.direction = 'rtl';
  const font = (w, s) => `${w} ${s}px -apple-system, "Segoe UI", Arial, sans-serif`;
  x.fillStyle = '#f2f4f8'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#0f2a4a'; x.fillRect(0, 0, W, 86);
  x.fillStyle = '#fff'; x.textAlign = 'right'; x.textBaseline = 'middle';
  x.font = font(700, 30); x.fillText('🛡️ אבטחה חמושה – מעבר ארז', W - pad, 34);
  x.font = font(400, 20); x.fillStyle = '#f5b731'; x.fillText(prettyDate(currentDate) + '  ·  ' + ltr(`${day.start}–${day.end}`), W - pad, 66);
  let y = headH;
  const right = W - pad;
  const cellX = j => right - nameW - cellW * (j + 1);
  // header
  x.fillStyle = '#1c3d66'; x.fillRect(pad, y, W - pad * 2, colH);
  x.fillStyle = '#fff'; x.font = font(700, 17); x.textAlign = 'center';
  x.fillText('מאבטח', right - nameW / 2, y + colH / 2);
  slots.forEach((s, j) => x.fillText(s.key, cellX(j) + cellW / 2, y + colH / 2));
  x.fillText('שעות', pad + totW / 2, y + colH / 2);
  y += colH;
  rows.forEach((r, i) => {
    x.fillStyle = i % 2 ? '#f7f9fc' : '#fff'; x.fillRect(pad, y, W - pad * 2, rowH);
    x.fillStyle = '#1a2233'; x.font = font(700, 18); x.textAlign = 'right';
    x.fillText(gName(r.g) + (day.early === r.g ? ' ⏰' : (day.opening || []).includes(r.g) ? ' 🌅' : ''), right - 12, y + rowH / 2);
    r.cells.forEach((cl, j) => {
      const cx = cellX(j) + 4, cy = y + 6, w = cellW - 8, h = rowH - 12;
      if (cl.p) {
        x.fillStyle = posColor(cl.p); roundRect(x, cx, cy, w, h, 8); x.fill();
        x.fillStyle = '#fff'; x.font = font(700, 18);
        x.textAlign = 'center'; x.fillText(posById(cl.p)?.name || '?', cx + w / 2, cy + h / 2 + 1);
      } else if (cl.present) {
        x.fillStyle = '#e6eaf1'; roundRect(x, cx, cy, w, h, 8); x.fill();
        x.fillStyle = '#8a94a8'; x.font = font(400, 15); x.textAlign = 'center'; x.fillText('מנוחה', cx + w / 2, cy + h / 2 + 1);
      }
    });
    x.fillStyle = '#0f2a4a'; x.font = font(700, 18); x.textAlign = 'center'; x.fillText(String(r.hours), pad + totW / 2, y + rowH / 2);
    x.strokeStyle = '#dde2ec'; x.beginPath(); x.moveTo(pad, y + rowH); x.lineTo(W - pad, y + rowH); x.stroke();
    y += rowH;
  });
  if (notesH) { x.fillStyle = '#1a2233'; x.font = font(400, 17); x.textAlign = 'right'; x.fillText('📝 ' + day.notes.trim().replace(/\s+/g, ' ').slice(0, 140), right, y + 30); }
  return c;
}
function roundRect(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }
async function shareImage() {
  const day = getDay();
  if (!rosterIds(day).length) return toast('אין עדיין סידור להיום');
  const blob = await new Promise(r => drawImage().toBlob(r, 'image/png'));
  const file = new File([blob], `סידור-${currentDate}.png`, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'אבטחה חמושה – מעבר ארז' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = el('a', { href: URL.createObjectURL(blob), download: file.name }); document.body.append(a); a.click(); a.remove();
  toast('התמונה נשמרה בהורדות');
}
$('#imageBtn').onclick = shareImage;

// ---------- Lottery ----------
let lotteryTimers = [];
function runLottery() {
  const day = getDay(), rows = guardRows(day), slots = daySlots(day);
  if (!rows.length || !Object.keys(day.grid).length) return toast('צריך קודם לשבץ');
  lotteryTimers.forEach(clearTimeout); lotteryTimers = [];
  $('#lottery').hidden = false;
  $('#lotteryDate').textContent = prettyDate(currentDate);
  const t = $('#lotteryGrid'); buildGuardTable(t, day);
  const names = activePositions().map(p => p.name).concat(['מנוחה']);
  const trs = [...t.querySelectorAll('tbody tr')];
  trs.forEach(tr => { tr.classList.add('pending'); tr.querySelectorAll('td').forEach(td => { td.dataset.final = td.textContent; td.dataset.style = td.getAttribute('style') || ''; td.dataset.cls = td.className; td.className = 'gcell spin'; td.removeAttribute('style'); td.textContent = '?'; }); });
  const perRow = 1100 + slots.length * 90;
  trs.forEach((tr, r) => {
    const start = 600 + r * perRow;
    lotteryTimers.push(setTimeout(() => {
      tr.classList.remove('pending'); tr.classList.add('active');
      tr.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      const tds = [...tr.querySelectorAll('td')];
      const spin = setInterval(() => tds.forEach(td => { if (td.classList.contains('spin')) td.textContent = names[Math.floor(Math.random() * names.length)]; }), 70);
      tds.forEach((td, j) => lotteryTimers.push(setTimeout(() => {
        td.className = td.dataset.cls + ' pop'; td.setAttribute('style', td.dataset.style); td.textContent = td.dataset.final;
        if (j === tds.length - 1) { clearInterval(spin); tr.classList.remove('active'); }
      }, 700 + j * 90)));
      lotteryTimers.push(setTimeout(() => clearInterval(spin), perRow));
    }, start));
  });
  lotteryTimers.push(setTimeout(confetti, 600 + trs.length * perRow));
}
function confetti() {
  const c = $('#confetti'), x = c.getContext('2d');
  c.width = innerWidth; c.height = innerHeight;
  const parts = [...Array(160)].map(() => ({ x: Math.random() * c.width, y: -20 - Math.random() * c.height * 0.5, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 4, r: 4 + Math.random() * 6, a: Math.random() * 6, col: COLORS[Math.floor(Math.random() * COLORS.length)] }));
  let frames = 0;
  (function tick() {
    x.clearRect(0, 0, c.width, c.height);
    parts.forEach(p => { p.x += p.vx; p.y += p.vy; p.a += 0.1; x.save(); x.translate(p.x, p.y); x.rotate(p.a); x.fillStyle = p.col; x.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); x.restore(); });
    if (++frames < 240 && !$('#lottery').hidden) requestAnimationFrame(tick); else x.clearRect(0, 0, c.width, c.height);
  })();
}
$('#lotteryBtn').onclick = runLottery;
$('#lotteryAgain').onclick = runLottery;
$('#lotteryClose').onclick = () => { lotteryTimers.forEach(clearTimeout); $('#lottery').hidden = true; };

// ---------- Guards ----------
function renderGuards() {
  const list = $('#guardList'); list.innerHTML = '';
  $('#guardTotal').textContent = `(${db.guards.filter(g => g.active !== false).length} פעילים)`;
  if (!db.guards.length) list.append(el('div', { class: 'empty-state' }, 'אין עדיין מאבטחים'));
  [...db.guards].sort((a, b) => a.name.localeCompare(b.name, 'he')).forEach(g => {
    const active = g.active !== false;
    list.append(el('div', { class: 'item' + (active ? '' : ' inactive') },
      el('div', { class: 'grow' }, el('div', {}, g.name), g.phone ? el('a', { class: 'sub', href: 'tel:' + g.phone }, g.phone) : ''),
      el('label', { class: 'switch' }, el('input', { type: 'checkbox', checked: active, onchange: e => { g.active = e.target.checked; saveMeta(); renderGuards(); } }), 'פעיל'),
      el('button', { onclick: () => {
        const name = prompt('שם', g.name); if (name === null) return;
        const phone = prompt('טלפון', g.phone || ''); if (phone === null) return;
        g.name = name.trim() || g.name; g.phone = phone.trim(); saveMeta(); renderGuards();
      } }, 'ערוך'),
      el('button', { class: 'danger', onclick: () => {
        if (!confirm(`למחוק את ${g.name}? (עדיף "לא פעיל" כדי לשמור היסטוריה)`)) return;
        db.guards = db.guards.filter(x => x !== g); saveMeta(); renderGuards();
      } }, 'מחק')));
  });
}
$('#guardForm').onsubmit = e => {
  e.preventDefault();
  const name = $('#guardName').value.trim(); if (!name) return;
  db.guards.push({ id: uid(), name, phone: $('#guardPhone').value.trim(), active: true });
  $('#guardName').value = ''; $('#guardPhone').value = '';
  saveMeta(); renderGuards(); toast('נוסף: ' + name); $('#guardName').focus();
};
// ---------- Load distribution ----------
let loadRange = null;
function setLoadRange(days) {
  const to = isoDate(new Date());
  loadRange = { from: shiftDate(to, -(days - 1)), to, days };
  renderLoad();
}
function computeLoad(from, to) {
  const st = {}, S = g => st[g] = st[g] || { days: 0, present: 0, work: 0, early: 0, opening: 0, doubles: 0, pos: {} };
  let nDays = 0;
  for (let iso = from; iso <= to; iso = shiftDate(iso, 1)) {
    const d = db.days[iso];
    if (!d || !d.updatedAt || !Object.keys(d.grid || {}).some(k => Object.keys(d.grid[k]).length)) continue;
    nDays++;
    const slots = daySlots(d), pre = Math.max(0, toMin(d.start) - toMin('06:00')) / 60;
    Object.keys(d.roster || {}).forEach(g => {
      const s = S(g); s.days++;
      if (d.early === g) { s.early++; s.present += pre; s.work += pre; }
      if ((d.opening || []).includes(g) || d.early === g) s.opening++;
      let run = 0;
      slots.forEach(sl => {
        const h = (sl.end - sl.start) / 60;
        if (isPresent(d, g, sl)) s.present += h;
        const row = d.grid[sl.key] || {}, p = Object.keys(row).find(k => row[k] === g);
        if (p) { s.work += h; s.pos[p] = (s.pos[p] || 0) + h; run++; if (run === 2) s.doubles++; }
        else run = 0;
      });
    });
  }
  const ids = Object.keys(st).filter(guardById).filter(g => st[g].present > 0);
  const totW = ids.reduce((x, g) => x + st[g].work, 0), totP = ids.reduce((x, g) => x + st[g].present, 0);
  return { st, ids, nDays, avg: totP ? totW / totP : 0 };
}
const fmt = n => (Math.round(n * 10) / 10).toString();
function renderLoad() {
  if (!loadRange) { setLoadRange(30); return; }
  $('#loadFrom').value = loadRange.from; $('#loadTo').value = loadRange.to;
  $$('[data-range]').forEach(b => b.classList.toggle('on', +b.dataset.range === loadRange.days));
  const { st, ids, nDays, avg } = computeLoad(loadRange.from, loadRange.to);
  const bars = $('#loadBars'), stack = $('#loadStack'), table = $('#loadTable'), sum = $('#loadSummary');
  [bars, stack, table, sum].forEach(x => x.innerHTML = '');
  if (!ids.length) { sum.append(el('div', { class: 'empty-state' }, 'אין סידורים בתקופה הזו')); return; }
  ids.forEach(g => { st[g].pct = st[g].work / st[g].present; st[g].diff = (st[g].pct - avg) * 100; });
  const level = d => d > 3 ? 'high' : d < -3 ? 'low' : 'mid';
  const highs = ids.filter(g => level(st[g].diff) === 'high'), lows = ids.filter(g => level(st[g].diff) === 'low');
  sum.append(
    el('div', { class: 'kpis' },
      el('div', { class: 'kpi' }, el('b', {}, nDays), el('span', {}, 'ימי סידור')),
      el('div', { class: 'kpi' }, el('b', {}, Math.round(avg * 100) + '%'), el('span', {}, 'ממוצע זמן בעמדה')),
      el('div', { class: 'kpi' }, el('b', {}, ids.length), el('span', {}, 'מאבטחים'))),
    el('p', { class: 'hint', style: 'margin:10px 0 0' }, highs.length || lows.length
      ? `מעל הממוצע: ${highs.map(gName).join(', ') || '—'} · מתחת לממוצע: ${lows.map(gName).join(', ') || '—'}`
      : '✅ העומס מחולק באופן שוויוני (כולם בטווח של ±3% מהממוצע)'));

  // chart 1: % of shift time in position, with team average line
  const maxPct = Math.max(avg, ...ids.map(g => st[g].pct)) * 1.1 || 1;
  const sorted = [...ids].sort((x, y) => st[y].pct - st[x].pct);
  const chart = el('div', { class: 'bars' });
  sorted.forEach(g => {
    const s = st[g], lv = level(s.diff);
    chart.append(el('div', { class: 'bar-row' },
      el('span', { class: 'bar-name' }, gName(g)),
      el('div', { class: 'bar-track' },
        el('div', { class: 'bar ' + lv, style: `width:${s.pct / maxPct * 100}%` }),
        el('div', { class: 'avg-line', style: `right:${avg / maxPct * 100}%` })),
      el('span', { class: 'bar-val' }, Math.round(s.pct * 100) + '%', el('small', { class: lv }, ` ${s.diff > 0 ? '+' : ''}${fmt(s.diff)}`))));
  });
  bars.append(chart, el('div', { class: 'legend' },
    el('span', {}, el('i', { class: 'sw high' }), 'מעל הממוצע'), el('span', {}, el('i', { class: 'sw mid' }), 'בטווח ±3%'),
    el('span', {}, el('i', { class: 'sw low' }), 'מתחת לממוצע'), el('span', {}, el('i', { class: 'sw line' }), 'ממוצע')));

  // chart 2: hours per position
  const positions = db.positions;
  const maxW = Math.max(...ids.map(g => Object.values(st[g].pos).reduce((x, y) => x + y, 0))) || 1;
  const ch2 = el('div', { class: 'bars' });
  sorted.forEach(g => {
    const s = st[g], tot = Object.values(s.pos).reduce((x, y) => x + y, 0);
    ch2.append(el('div', { class: 'bar-row' },
      el('span', { class: 'bar-name' }, gName(g)),
      el('div', { class: 'bar-track' }, el('div', { class: 'stack', style: `width:${tot / maxW * 100}%` },
        positions.filter(p => s.pos[p.id]).map(p => el('div', { style: `flex:${s.pos[p.id]};background:${posColor(p.id)}`, title: `${p.name}: ${fmt(s.pos[p.id])} ש'` }, s.pos[p.id] / maxW > 0.06 ? fmt(s.pos[p.id]) : '')))),
      el('span', { class: 'bar-val' }, fmt(tot))));
  });
  stack.append(ch2, el('div', { class: 'legend' }, positions.filter(p => ids.some(g => st[g].pos[p.id])).map(p => el('span', {}, el('i', { class: 'sw', style: `background:${posColor(p.id)}` }), p.name))));

  // table
  const t = el('table', { class: 'grid stats' });
  t.append(el('thead', {}, el('tr', {}, ['מאבטח', 'ימים', 'שעות משמרת', 'שעות עמדה', '% בעמדה', 'מול הממוצע', '🌅 פתיחה', '⏰ 06:00', 'שעתיים רצוף'].map(x => el('th', {}, x)), positions.map(p => el('th', {}, p.name)))));
  const b = el('tbody');
  sorted.forEach(g => { const s = st[g]; b.append(el('tr', {},
    el('th', { class: 'gname' }, gName(g)), el('td', {}, s.days), el('td', {}, fmt(s.present)), el('td', {}, fmt(s.work)),
    el('td', {}, Math.round(s.pct * 100) + '%'), el('td', { class: level(s.diff) }, `${s.diff > 0 ? '+' : ''}${fmt(s.diff)}%`),
    el('td', {}, s.opening), el('td', {}, s.early), el('td', {}, s.doubles), positions.map(p => el('td', {}, fmt(s.pos[p.id] || 0))))); });
  t.append(b); table.append(el('div', { class: 'grid-scroll' }, t),
    el('p', { class: 'hint', style: 'margin-top:8px' }, 'שעות המשמרת כוללות את השעה 06:00–07:00 של מי שסומן ⏰ (היא נספרת גם כשעת עמדה).'));
}
$$('[data-range]').forEach(b => b.onclick = () => setLoadRange(+b.dataset.range));
$('#loadFrom').onchange = $('#loadTo').onchange = () => {
  const f = $('#loadFrom').value, t = $('#loadTo').value;
  if (f && t && f <= t) { loadRange = { from: f, to: t, days: 0 }; renderLoad(); }
};

// ---------- Positions ----------
function renderPositions() {
  const list = $('#posList'); list.innerHTML = '';
  $('#posTotal').textContent = `(${activePositions().length} פעילות)`;
  db.positions.forEach((p, i) => {
    const active = p.active !== false;
    list.append(el('div', { class: 'item' + (active ? '' : ' inactive') },
      el('span', { class: 'swatch', style: `background:${posColor(p.id)}` }),
      el('div', { class: 'grow' }, p.name),
      el('button', { disabled: i === 0, onclick: () => { [db.positions[i - 1], db.positions[i]] = [db.positions[i], db.positions[i - 1]]; saveMeta(); renderPositions(); } }, '⬆️'),
      el('button', { disabled: i === db.positions.length - 1, onclick: () => { [db.positions[i + 1], db.positions[i]] = [db.positions[i], db.positions[i + 1]]; saveMeta(); renderPositions(); } }, '⬇️'),
      el('label', { class: 'switch' }, el('input', { type: 'checkbox', checked: active, onchange: e => { p.active = e.target.checked; saveMeta(); renderPositions(); } }), 'פעילה'),
      el('button', { onclick: () => { const n = prompt('שם העמדה', p.name); if (n && n.trim()) { p.name = n.trim(); saveMeta(); renderPositions(); } } }, 'ערוך'),
      el('button', { class: 'danger', onclick: () => { if (!confirm(`למחוק את "${p.name}"?`)) return; db.positions.splice(i, 1); saveMeta(); renderPositions(); } }, 'מחק')));
  });
}
$('#posForm').onsubmit = e => {
  e.preventDefault();
  const name = $('#posName').value.trim(); if (!name) return;
  db.positions.push({ id: uid(), name, active: true });
  $('#posName').value = ''; saveMeta(); renderPositions(); toast('נוספה עמדה: ' + name);
};

// ---------- Settings ----------
function renderSettings() {
  $('#defStyle').value = db.settings.style || 'spread';
  $('#defStart').value = db.settings.start; $('#defEnd').value = db.settings.end; $('#defSw').value = String(db.settings.sw);
  renderAccount();
}
$('#defStyle').onchange = e => { db.settings.style = e.target.value; saveMeta(); toast('נשמר – ישפיע בשיבוץ הבא'); };
$('#defStart').onchange = e => { db.settings.start = e.target.value; saveMeta(); };
$('#defEnd').onchange = e => { db.settings.end = e.target.value; saveMeta(); };
$('#defSw').onchange = e => { db.settings.sw = +e.target.value; saveMeta(); };
$('#exportBtn').onclick = () => {
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `shmira-backup-${isoDate(new Date())}.json` });
  document.body.append(a); a.click(); a.remove();
};
$('#importFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.version !== 2 || !Array.isArray(data.guards)) throw 0;
    if (!confirm('הייבוא יחליף את כל הנתונים. להמשיך?')) return;
    db = Object.assign(defaultDb(), data); db.metaUpdatedAt = db.updatedAt = Date.now();
    Object.keys(db.days).forEach(snapshot); writeLocal(); renderAll();
    if (window.Cloud && Cloud.user()) { await Cloud.migrate(db); toast('הנתונים יובאו ונשמרו בענן'); } else toast('הנתונים יובאו');
  } catch { toast('קובץ לא תקין'); }
  e.target.value = '';
};

// ---------- Cloud (Firebase) ----------
let managers = null, metaMissing = false, cloudError = '';
const isOwner = () => !!(window.Cloud && Cloud.user()) && (Cloud.user().email || '').toLowerCase() === String(window.OWNER_EMAIL || '').toLowerCase();
function setSync(state, text) { $('#syncDot').className = 'dot ' + state; $('#syncText').textContent = text; }
window.addEventListener('cloud-status', e => {
  const s = e.detail;
  if (!window.Cloud || !Cloud.user()) return setSync('off', 'לא מחובר');
  if (!s.online) setSync('err', 'אין רשת – יישמר אוטומטית');
  else if (s.pending) setSync('busy', 'שומר…');
  else setSync('ok', 'מסונכרן');
});
window.addEventListener('cloud-error', e => { cloudError = e.detail; toast(e.detail, 4000); renderGate(); });

let renderTimer = null;
function renderSoon() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    const notesFocused = document.activeElement === $('#dayNotes');
    const notes = $('#dayNotes').value;
    renderAll();
    if (notesFocused) { $('#dayNotes').value = notes; $('#dayNotes').focus(); }
  }, 80);
}
function startCloud() {
  Cloud.listen({
    onMeta: (m, fromCache) => {
      if (m) {
        metaMissing = false;
        db.guards = m.guards || []; db.positions = m.positions || []; db.settings = Object.assign(db.settings, m.settings || {}); db.metaUpdatedAt = m.metaUpdatedAt || 0;
      } else if (!fromCache) metaMissing = true;
      writeLocal(); renderSoon(); renderMigrate();
    },
    onDays: changes => {
      changes.forEach(({ iso, removed, day }) => {
        if (removed) { delete db.days[iso]; return; }
        const cur = db.days[iso];
        if (cur) { Object.keys(cur).forEach(k => delete cur[k]); Object.assign(cur, day); } else db.days[iso] = day;
        snapshot(iso);
      });
      writeLocal(); renderSoon();
    },
    onManagers: list => { managers = list; renderAccount(); }
  });
}

// Login screen
function renderGate() {
  const u = window.Cloud && Cloud.user(), gate = $('#loginGate');
  gate.hidden = !!u && !cloudError;
  $('#gateMsg').textContent = !window.Cloud ? 'טוען…' : u && cloudError ? `${u.email}: ${cloudError}. בקש מהמנהל הראשי להוסיף אותך.` : '';
  $('#gateSignIn').hidden = !!u; $('#gateSignOut').hidden = !u;
}
$('#gateSignIn').onclick = async () => {
  try { cloudError = ''; await Cloud.signIn(); }
  catch (e) { $('#gateMsg').textContent = 'ההתחברות נכשלה: ' + (e.code || e.message); }
};
$('#gateSignOut').onclick = () => { cloudError = ''; Cloud.signOut(); };

// Account + managers (settings)
function renderAccount() {
  const u = window.Cloud && Cloud.user();
  $('#accountInfo').textContent = u ? `מחובר כ-${u.email}${isOwner() ? ' (מנהל ראשי)' : ''}` : 'לא מחובר';
  const box = $('#managerList'); box.innerHTML = '';
  const list = managers || [];
  const all = [...new Set([String(window.OWNER_EMAIL || '').toLowerCase(), ...list])].filter(Boolean);
  all.forEach(m => box.append(el('div', { class: 'item' },
    el('div', { class: 'grow', dir: 'ltr', style: 'text-align:right' }, m),
    m === String(window.OWNER_EMAIL).toLowerCase() ? el('span', { class: 'sub' }, 'מנהל ראשי') :
      isOwner() ? el('button', { class: 'danger', onclick: async () => {
        if (!confirm(`להסיר את ${m} מרשימת המנהלים?`)) return;
        await Cloud.setManagers(list.filter(x => x !== m)); toast('הוסר');
      } }, 'הסר') : null)));
  $('#managerAdd').hidden = !isOwner();
}
$('#managerAdd').onsubmit = async e => {
  e.preventDefault();
  const m = $('#managerEmail').value.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(m)) return toast('כתובת מייל לא תקינה');
  try { await Cloud.setManagers([...(managers || []), m]); $('#managerEmail').value = ''; toast('נוסף: ' + m); }
  catch (err) { toast('שגיאה: ' + (err.code || err.message)); }
};
$('#signOutBtn').onclick = () => { if (confirm('להתנתק מהאפליקציה במכשיר הזה?')) Cloud.signOut(); };

// One-time data move from this device into the cloud
function renderMigrate() {
  const show = metaMissing && window.Cloud && Cloud.user();
  const banner = $('#migrateBanner'); banner.innerHTML = ''; banner.hidden = !show;
  if (!show) return;
  const days = Object.values(db.days).filter(d => d.updatedAt).length;
  if (!isOwner()) { banner.append(el('div', { class: 'rec info-rec' }, 'ממתין שהמנהל הראשי יעביר את הנתונים לענן…')); return; }
  banner.append(el('div', { class: 'rec' },
    el('span', {}, `☁️ ברוך הבא ל-Firebase! להעביר את הנתונים מהמכשיר הזה לענן? (${db.guards.length} מאבטחים, ${days} ימים)`),
    el('button', { class: 'chip accent', onclick: async e => {
      e.target.disabled = true; e.target.textContent = '⏳ מעביר…';
      try {
        const n = await Cloud.migrate(db);
        if (!managers) await Cloud.setManagers([]);
        toast(`הועברו ${db.guards.length} מאבטחים ו-${n} ימים ✅`, 3500);
      } catch (err) { toast('שגיאה: ' + (err.code || err.message), 4000); e.target.disabled = false; e.target.textContent = 'העבר'; }
    } }, 'העבר')));
}

function onCloudReady() {
  Cloud.onAuth(u => {
    cloudError = ''; managers = null; metaMissing = false;
    renderGate(); renderAccount(); renderMigrate();
    if (u) { startCloud(); setSync('busy', 'מתחבר…'); } else { Cloud.stop(); setSync('off', 'לא מחובר'); }
  });
}
if (window.Cloud) onCloudReady(); else window.addEventListener('cloud-ready', onCloudReady, { once: true });
$('#syncBtn').onclick = () => { if (!Cloud.user()) renderGate(); else toast(navigator.onLine ? 'כל שינוי נשמר מיד ומופיע אצל כל המנהלים' : 'אין רשת – השינויים יישלחו כשהחיבור יחזור', 3000); };

// ---------- Install prompt ----------
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; $('#installBtn').hidden = false; });
$('#installBtn').onclick = () => { if (deferredInstall) { deferredInstall.prompt(); deferredInstall = null; $('#installBtn').hidden = true; } };

// ---------- Start ----------
function renderAll() { renderDay(); renderGuards(); renderPositions(); renderSettings(); renderMigrate(); if ($('#view-load').classList.contains('active')) renderLoad(); }
renderAll();
renderGate();
setSync('off', 'לא מחובר');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
