// ===== מנוע השיבוץ =====
// Builds an hourly rotation. Hard rules:
//   1. A guard works at most 2 consecutive slots, then must rest.
//   2. A guard never stands at the same position in two consecutive slots.
//   3. A guard is placed only while present (arrival/departure) and only once per slot.
//   4. The "early" guard (on duty since 06:00) rests in the first slot.
// Goals (in order): fill every open position, spread the work evenly (= max rest for everyone),
// and vary schedules compared with previous days.
const Solver = (() => {
  const MAX_CONSEC = 2;
  const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const toTime = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

  // Slot boundaries: day start, every hour at the switch minute, day end
  function slots(start, end, sw) {
    const S = toMin(start), E = toMin(end), b = [S];
    for (let t = S + 1; t < E; t++) if (t % 60 === sw) b.push(t);
    b.push(E);
    const out = [];
    for (let i = 0; i < b.length - 1; i++) out.push({ key: toTime(b[i]), start: b[i], end: b[i + 1], label: `${toTime(b[i])}–${toTime(b[i + 1])}` });
    return out;
  }
  function boundaries(start, end, sw) {
    const s = slots(start, end, sw);
    return s.length ? [s[0].key, ...s.map(x => toTime(x.end))] : [start, end];
  }

  // ctx: { slots, guards:[id], present(g, slot)->bool, open(slotIdx)->[posId in priority order],
  //        locked(slotIdx)->{posId:guardId}, early, histPos(g,key,pos)->n, histPatterns(g)->[string], preWork{g:n} }
  function evaluate(ctx, grid) {
    let empty = 0, viol = 0, hist = 0, varietyToday = 0;
    const work = {}, consec = {}, last = {}, seenPos = {}, pattern = {};
    ctx.guards.forEach(g => { work[g] = ctx.preWork[g] || 0; consec[g] = 0; last[g] = null; seenPos[g] = {}; pattern[g] = ''; });
    ctx.slots.forEach((s, i) => {
      const row = grid[i] || {}, used = {};
      ctx.open(i).forEach(p => { if (!row[p]) empty++; });
      ctx.guards.forEach(g => {
        const p = Object.keys(row).find(k => row[k] === g);
        if (p) {
          if (used[g]) viol++; used[g] = 1;
          if (!ctx.present(g, s)) viol++;
          if (i === 0 && g === ctx.early) viol++;
          if (last[g] === p) viol++;
          consec[g]++; if (consec[g] > MAX_CONSEC) viol++;
          work[g]++; hist += ctx.histPos(g, s.key, p);
          if (seenPos[g][p]) varietyToday += seenPos[g][p]; seenPos[g][p] = (seenPos[g][p] || 0) + 1;
          last[g] = p; pattern[g] += p + ',';
        } else { consec[g] = 0; last[g] = null; pattern[g] += ctx.present(g, s) ? 'R,' : 'X,'; }
      });
    });
    // fairness: work relative to presence (late arrivals naturally work less)
    let fair = 0;
    ctx.guards.forEach(g => {
      const pres = ctx.slots.filter(s => ctx.present(g, s)).length || 1;
      fair += Math.pow(work[g] / pres, 2) * 100 + work[g] * work[g];
    });
    // spread: prefer 1-hour stints and short rests spread through the day
    let spread = 0;
    ctx.guards.forEach(g => {
      const seq = pattern[g].split(',').filter(Boolean).map(x => x === 'R' ? 'R' : x === 'X' ? 'X' : 'W');
      let run = 0, prev = null;
      seq.concat(['END']).forEach(x => {
        if (x === prev) { run++; return; }
        if (ctx.style === 'blocks') {
          // blocks: prefer 2 hours on, then rest
          if (prev === 'W' && run === 1) spread += 30;
        } else {
          if (prev === 'W' && run >= 2) spread += 30 * (run - 1);
          if (prev === 'R' && run >= 2) spread += 20 * (run - 1);
        }
        prev = x; run = 1;
      });
    });
    // opening team (on site since early morning): prefer rest at the start of the day
    // Kept smaller than any fairness change, so it only decides between equally fair schedules
    // and never adds an hour (or a 2-hour stint) to the other guards.
    let opening = 0;
    (ctx.opening || []).forEach(g => {
      const row0 = grid[0] || {}, row1 = grid[1] || {};
      opening += (work[g] - (ctx.preWork[g] || 0)) * (ctx.W_HOUR ?? 12);
      if (Object.values(row0).includes(g)) opening += ctx.W_START0 ?? 20;
      if (Object.values(row1).includes(g)) opening += ctx.W_START1 ?? 6;
    });
    // same full-day schedule as a recent day
    let repeat = 0;
    ctx.guards.forEach(g => {
      const mask = pattern[g].split(',').map(x => (x === 'R' || x === 'X' || !x) ? x : 'W').join(',');
      ctx.histPatterns(g).forEach(h => { if (h.full === pattern[g]) repeat += 40; else if (h.mask === mask) repeat += 8; });
    });
    return { score: empty * 100000 + viol * 1000000 + fair * 10 + spread * 3 + opening + hist * 6 + varietyToday * 4 + repeat, empty, viol, work, spread };
  }

  function permutations(arr) {
    if (arr.length <= 1) return [arr.slice()];
    const out = [];
    arr.forEach((x, i) => permutations(arr.slice(0, i).concat(arr.slice(i + 1))).forEach(p => out.push([x, ...p])));
    return out;
  }

  function buildOnce(ctx, noise) {
    const grid = [], work = {}, consec = {}, last = {}, seenPos = {}, rested = {};
    ctx.guards.forEach(g => { work[g] = ctx.preWork[g] || 0; consec[g] = 0; last[g] = null; seenPos[g] = {}; rested[g] = 0; });
    ctx.slots.forEach((s, i) => {
      const open = ctx.open(i), locked = ctx.locked(i), row = {};
      Object.entries(locked).forEach(([p, g]) => { row[p] = g; });
      const lockedGuards = new Set(Object.values(locked));
      const need = open.filter(p => !row[p]);
      const cand = ctx.guards.filter(g => !lockedGuards.has(g) && ctx.present(g, s) && consec[g] < MAX_CONSEC && !(i === 0 && g === ctx.early));
      const next = ctx.slots[i + 1];
      const K = {};
      cand.forEach(g => {
        const pres = ctx.slots.filter(x => ctx.present(g, x)).length || 1;
        // rested guards first, then whoever worked least (relative to presence), plus randomness
        K[g] = (ctx.style === 'blocks' ? (consec[g] === 1 ? -4 : 0) : (consec[g] === 1 ? 4 : 0) - Math.min(rested[g], 3) * 1.5) + (work[g] / pres) * 6 + work[g] * 0.5
          - (next && !ctx.present(g, next) ? 1.5 : 0) + Math.random() * noise
          + ((ctx.opening || []).includes(g) ? (i === 0 ? 3 : i === 1 ? 1 : 0) : 0);
      });
      cand.sort((a, b) => K[a] - K[b]);
      const chosen = cand.slice(0, need.length);
      // positions: if not enough guards, the lowest-priority positions stay empty
      const fillable = need.slice(0, chosen.length);
      let best = null, bestCost = Infinity;
      const perms = chosen.length <= 6 ? permutations(chosen) : [chosen.slice().sort(() => Math.random() - 0.5)];
      for (const perm of perms) {
        let cost = 0;
        for (let j = 0; j < fillable.length; j++) {
          const g = perm[j], p = fillable[j];
          if (last[g] === p) { cost += 1e6; break; }
          cost += (seenPos[g][p] || 0) * 4 + ctx.histPos(g, s.key, p) * 6 + Math.random() * noise;
        }
        if (cost < bestCost) { bestCost = cost; best = perm; }
      }
      fillable.forEach((p, j) => { if (best && best[j]) row[p] = best[j]; });
      ctx.guards.forEach(g => {
        const p = Object.keys(row).find(k => row[k] === g);
        if (p) { consec[g]++; work[g]++; last[g] = p; seenPos[g][p] = (seenPos[g][p] || 0) + 1; rested[g] = 0; }
        else { consec[g] = 0; last[g] = null; if (ctx.present(g, s)) rested[g]++; }
      });
      grid.push(row);
    });
    return grid;
  }

  // Local improvement: try swapping who stands where, keep changes that make the schedule better
  function improve(ctx, start, steps) {
    let grid = start.grid.map(r => ({ ...r })), ev = start.ev;
    const free = i => { const row = ctx.locked(i); return ctx.open(i).filter(p => !(p in row)); };
    for (let n = 0; n < steps; n++) {
      const i = Math.floor(Math.random() * ctx.slots.length), ps = free(i);
      if (!ps.length) continue;
      const row = { ...grid[i] }, p = ps[Math.floor(Math.random() * ps.length)];
      if (Math.random() < 0.5) {
        // replace with someone who isn't working this hour
        const idle = ctx.guards.filter(g => !Object.values(row).includes(g) && ctx.present(g, ctx.slots[i]));
        if (!idle.length) continue;
        row[p] = idle[Math.floor(Math.random() * idle.length)];
      } else {
        // swap positions between two guards in the same hour
        const q = ps[Math.floor(Math.random() * ps.length)];
        if (q === p) continue;
        [row[p], row[q]] = [row[q], row[p]];
        if (!row[p]) delete row[p]; if (!row[q]) delete row[q];
      }
      const trial = grid.slice(); trial[i] = row;
      const e2 = evaluate(ctx, trial);
      if (e2.score <= ev.score) { grid = trial; ev = e2; }
    }
    return { grid, ev };
  }

  function solve(ctx, iterations = 600) {
    const found = [];
    for (let it = 0; it < iterations; it++) {
      const grid = buildOnce(ctx, it === 0 ? 0.01 : 1.5);
      found.push({ grid, ev: evaluate(ctx, grid) });
    }
    found.sort((a, b) => a.ev.score - b.ev.score);
    let best = null;
    for (const f of found.slice(0, 6)) {
      const r = improve(ctx, f, 2500);
      if (!best || r.ev.score < best.ev.score) best = r;
    }
    return best;
  }

  // Checks a grid (including manual edits) and returns problems per cell
  function validate(ctx, grid) {
    const issues = {}; // "slotIdx|posId" -> [msg]
    const add = (i, p, m) => { (issues[i + '|' + p] = issues[i + '|' + p] || []).push(m); };
    const consec = {}, last = {};
    ctx.guards.forEach(g => { consec[g] = 0; last[g] = null; });
    ctx.slots.forEach((s, i) => {
      const row = grid[i] || {}, count = {};
      Object.values(row).forEach(g => { count[g] = (count[g] || 0) + 1; });
      Object.entries(row).forEach(([p, g]) => {
        if (count[g] > 1) add(i, p, 'משובץ פעמיים באותה שעה');
        if (ctx.guards.includes(g) && !ctx.present(g, s)) add(i, p, 'לא נמצא במשמרת בשעה הזו');
        if (!ctx.guards.includes(g)) add(i, p, 'לא ברשימת העובדים היום');
        if (i === 0 && g === ctx.early) add(i, p, 'עומד מ-06:00 – אמור לנוח עכשיו');
        if (last[g] === p) add(i, p, 'אותה עמדה שעה שנייה ברצף');
      });
      ctx.guards.forEach(g => {
        const p = Object.keys(row).find(k => row[k] === g);
        if (p) { consec[g]++; if (consec[g] > MAX_CONSEC) add(i, p, `עומד ${consec[g]} שעות ברצף בלי מנוחה`); last[g] = p; }
        else { consec[g] = 0; last[g] = null; }
      });
    });
    return issues;
  }

  return { slots, boundaries, solve, validate, evaluate, toMin, toTime };
})();
