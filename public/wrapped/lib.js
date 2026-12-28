// Shared helpers: colors, numbers, a stage with a tooltip, derived values
// The neon tones live in style.css, where screens with a P3 gamut get stronger ones
const C = {g: 'var(--g, #CCFF00)', b: 'var(--b, #2EFBFF)', p: 'var(--p, #D45FFF)', ink: '#FFFFFF', mute: '#A8A8A8', line: '#3A3A3A', soft: '#262626', dim: '#303030', bg: '#000000'};
// Three tones per color for the large areas: pale, neon, deep
const TONES = {[C.g]: ['var(--g1, #E2FF4B)', C.g, 'var(--g2, #A6FA00)'], [C.b]: ['var(--b1, #6EFDFB)', C.b, 'var(--b2, #1EC6FF)'], [C.p]: ['var(--p1, #E785FB)', C.p, 'var(--p2, #A945FF)'], [C.ink]: ['#FFFFFF', '#E4E4E4', '#8C8C8C'], [C.dim]: ['#565656', '#303030', '#1A1A1A']};
const nf = new Intl.NumberFormat('en-US', {maximumFractionDigits: 1});
const W = window.W = {C};
W.num = (v) => nf.format(v);
W.day = (s) => new Date(String(s).slice(0, 10) + 'T00:00:00Z');
const dfLong = new Intl.DateTimeFormat('en-US', {day: 'numeric', month: 'long', timeZone: 'UTC'});
const dfFull = new Intl.DateTimeFormat('en-US', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'});
const dfMon = new Intl.DateTimeFormat('en-US', {month: 'short', timeZone: 'UTC'});
W.date = (s) => dfLong.format(W.day(s)).replace(' ', '\u00A0');
W.pct = (p) => `${Math.round(p * 100)}%`;
W.clock = (h) => `${h % 12 || 12} ${h % 24 < 12 ? 'a.m.' : 'p.m.'}`;
W.dateFull = (s) => dfFull.format(W.day(s));
W.month = (d) => dfMon.format(d);
W.calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
W.vendor = (v) => ({OpenAI: C.g, Anthropic: C.p, Google: C.b}[v] || null);
// Text color on a fill: black on neon and white, white on the dim gray
W.on = (fill) => (fill === C.dim ? C.ink : C.bg);

let uid = 0;

// Entry motion. A chart is drawn finished, set back to its start and plays once it is in view.
// Reduced motion skips it, printing jumps to the end, a redraw after it has played shows the finished chart.
// An entrance is armed (start state, waiting), played or still (drawn again while on screen). It plays each time its element comes into view:
// once the element has left the screen completely, it goes back to the start state unseen
const intro = new WeakMap(), staged = new Set();
let printing = false;
const seen = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const s = intro.get(e.target);
    if (!s?.on || printing) continue;
    if (!e.isIntersecting) { if (s.mode !== 'armed') { if (s.mode === 'played') s.acts.forEach((a) => a.end()); s.acts.forEach((a) => a.start()); s.mode = 'armed'; } continue; }
    if (s.mode !== 'armed' || e.intersectionRect.height < Math.min(e.boundingClientRect.height, 700) * 0.35) continue;
    s.mode = 'played'; s.at = performance.now();
    s.acts.forEach((a) => a.run());
  }
}, {threshold: d3.range(0, 1.01, 0.05)});
W.begin = (el) => {
  const s = intro.get(el);
  if (W.calm()) { intro.set(el, {on: false, acts: []}); return; }
  intro.set(el, {on: true, acts: [], at: 0, mode: s?.at && performance.now() - s.at > 500 ? 'still' : 'armed'});
  if (s?.at) intro.get(el).at = s.at;
  staged.add(el);
  seen.unobserve(el);
  seen.observe(el);
};
W.entry = (el) => intro.get(el);
const flat = (el) => !intro.get(el)?.solid;
// In a chart that builds up in 3D, labels wait until the camera has swung to the front
const late = (el, o) => (flat(el) ? o : {...o, delay: intro.get(el).land || 0});
const act = W.act = (el, start, run, end) => { const s = intro.get(el); if (!s?.on) return; if (s.mode === 'armed') start(); s.acts.push({start, run, end}); };
window.addEventListener('beforeprint', () => { printing = true; staged.forEach((el) => { const s = intro.get(el); if (s.on && s.mode !== 'still') s.acts.forEach((a) => a.end()); s.mode = 'still'; }); });
window.addEventListener('afterprint', () => { printing = false; });
const pick = (v, node, d, i) => (typeof v === 'function' ? v.call(node, d, i) : v);
const go = (sel, name, o) => sel.transition(name).duration(o.d || 600).delay(o.delay || 0).ease(o.ease || d3.easeCubicOut);

// Moves attributes from a start value to the drawn one
W.from = (el, sel, start, o = {}) => {
  if (!flat(el) && !o.label) return;
  const keys = Object.keys(start), name = 'in' + (uid += 1), end = new Map();
  act(el, () => sel.each(function (d, i) { end.set(this, keys.map((k) => this.getAttribute(k) ?? '1')); keys.forEach((k) => this.setAttribute(k, pick(start[k], this, d, i))); }),
    () => { const t = go(sel, name, late(el, o)); keys.forEach((k, j) => t.attr(k, function () { return end.get(this)[j]; })); },
    () => { sel.interrupt(name); sel.each(function () { keys.forEach((k, j) => this.setAttribute(k, end.get(this)[j])); }); });
};
// Moves one attribute along fn(d, u) while u runs from 0 to 1
W.along = (el, sel, key, fn, o = {}) => {
  if (!flat(el)) return;
  const name = 'in' + (uid += 1), at = (u) => () => { sel.interrupt(name); sel.attr(key, (d) => fn(d, u)); };
  act(el, at(0), () => go(sel, name, o).attrTween(key, (d) => (u) => fn(d, u)), at(1));
};
// Start size of dots and tiles: small, so the place of a chart never looks empty before it plays
W.seed = (key, k = 0.2) => function () { return this.getAttribute(key) * k; };
// A band whose gradient follows its shape: pale along the upper edge, deep along the lower one.
// shape(a, b) returns the path between two depths, 0 the upper and 1 the lower edge
W.band = (g, color, shape, n = 14) => {
  const [pale, , deep] = TONES[color], put = (d, fill, alpha) => g.append('path').attr('d', d).attr('fill', fill).attr('fill-opacity', alpha);
  put(shape(0, 1), color, 1);
  for (let k = 1; k <= n; k += 1) { put(shape(0, 0.5 * k / n), pale, 0.13); put(shape(1 - 0.55 * k / n, 1), deep, 0.13); }
};
W.fade = (el, sel, delay, d = 400) => W.from(el, sel, {opacity: 0}, {delay, d, label: true});
// Uncovers a group from left to right
W.wipe = (el, svg, g, [x, w, h], o = {}) => {
  if (!intro.get(el)?.on || !flat(el)) return;
  const id = 'sw-wipe-' + (uid += 1), r = svg.append('clipPath').attr('id', id).append('rect').attr('x', x).attr('y', -20).attr('width', w).attr('height', h + 40);
  g.attr('clip-path', `url(#${id})`);
  W.from(el, r, {width: 0}, {d: 1500, ease: d3.easeCubicInOut, ...o});
};
// Counts a text up to its value
W.count = (el, sel, value, fmt, o = {}) => {
  const name = 'in' + (uid += 1), from = o.from || 0, put = (u) => function (d) { this.textContent = fmt(Math.round(from + (pick(value, this, d) - from) * u)); };
  act(el, () => sel.each(put(0)), () => go(sel, name, late(el, o)).tween('text', function (d) { return (u) => put(u).call(this, d); }), () => { sel.interrupt(name); sel.each(put(1)); });
};
// Lets the rows of a list flip up in 3D one after the other
W.cascade = (el, kids, step = 60) => {
  W.begin(el);
  const show = (v) => kids.forEach((k) => { k.style.opacity = v; });
  act(el, () => show(0), () => { show(''); kids.forEach((k, i) => k.animate([{opacity: 0, transform: 'perspective(700px) translateZ(-160px) rotateX(-85deg)', transformOrigin: '50% 0'}, {opacity: 1, transform: 'perspective(700px) translateZ(0) rotateX(0deg)', transformOrigin: '50% 0'}], {duration: 850, delay: i * step, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)', fill: 'backwards'})); }, () => show(''));
};

// Empties the element and adds an SVG and a tooltip. Coordinates are CSS pixels. Whole numbers for its size, so the 3D canvas and the SVG meet to the pixel
W.stage = (el, width, height, label) => {
  const w = Math.ceil(width), h = Math.ceil(height);
  el.replaceChildren();
  W.begin(el);
  const entry = intro.get(el);
  entry.solid = entry.on && W.can3d();
  const scene = d3.select(el).append('div').attr('class', 'sw-scene').style('width', w + 'px');
  const svg = scene.append('svg').attr('class', 'sw-svg').attr('width', w).attr('height', h)
    .attr('viewBox', `0 0 ${w} ${h}`).attr('role', 'img').attr('aria-label', label);
  const id = 'sw-dither-' + (uid += 1);
  const pat = svg.append('defs').append('pattern').attr('id', id).attr('width', 4).attr('height', 4).attr('patternUnits', 'userSpaceOnUse');
  pat.append('rect').attr('width', 4).attr('height', 4).attr('fill', C.bg);
  pat.append('rect').attr('width', 1).attr('height', 1).attr('fill', C.ink);
  pat.append('rect').attr('x', 2).attr('y', 2).attr('width', 1).attr('height', 1).attr('fill', C.ink);
  // paint(color, way, box): a gradient in the color's three tones. Without a box it fits each shape, with one it runs across [x0, y0, x1, y1]
  const tones = new Map();
  const paint = (color, way = 'slant', box = null) => {
    if (!TONES[color]) return color;
    const key = [color, way, box].join('|');
    if (!tones.has(key)) {
      const gid = 'sw-tone-' + (uid += 1), round = way === 'orb' || way === 'ring';
      const g = svg.select('defs').append(round ? 'radialGradient' : 'linearGradient').attr('id', gid);
      if (box) g.attr('gradientUnits', 'userSpaceOnUse');
      if (way === 'ring') g.attr('cx', 0).attr('cy', 0).attr('r', box[1]);
      else if (way === 'orb') g.attr('cx', 0.34).attr('cy', 0.3).attr('r', 0.78);
      else { const [x0, y0, x1, y1] = box || [0, 0, way === 'down' ? 0 : 1, way === 'across' ? 0 : 1]; g.attr('x1', x0).attr('y1', y0).attr('x2', x1).attr('y2', y1); }
      TONES[color].forEach((c, i) => g.append('stop').attr('offset', way === 'ring' ? box[0] / box[1] + (1 - box[0] / box[1]) * i / 2 : i / 2).attr('stop-color', c));
      tones.set(key, `url(#${gid})`);
    }
    return tones.get(key);
  };
  const tip = document.createElement('div');
  tip.className = 'sw-tip';
  tip.hidden = true;
  el.append(tip);
  const show = (e, title, lines) => {
    const t = document.createElement('div');
    t.className = 'sw-tip-title';
    t.textContent = title;
    tip.replaceChildren(t, ...lines.map((l) => { const d = document.createElement('div'); d.textContent = l; return d; }));
    tip.hidden = false;
    const box = el.getBoundingClientRect();
    const x = e.clientX - box.left, y = e.clientY - box.top;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.max(0, Math.min(box.width - tw, x + 14)) + 'px';
    tip.style.top = (y - th - 12 < 0 ? y + 18 : y - th - 12) + 'px';
  };
  const hide = () => { tip.hidden = true; };
  svg.on('pointerleave', hide);
  const bind = (sel, fn) => sel.on('pointerenter pointermove click', (e, d) => { const r = fn(d); show(e, r[0], r.slice(1)); }).on('pointerleave', hide);
  return {svg, scene, show, hide, bind, paint, dither: `url(#${id})`};
};

// A drawing that waits for its sources and otherwise puts the placeholder back
W.draw = (name, ids, fn) => dash.draw(name, (el) => {
  const rs = ids.map((id) => dash.data(id));
  if (rs.some((r) => r.status !== 'ok')) {
    el.replaceChildren(document.createTextNode(rs.some((r) => r.status === 'error' || r.status === 'missing') ? 'This data did not load.' : '—'));
    return;
  }
  if (el.clientWidth < 40 && fn.length > 1 && el.classList.contains('sw-chart')) return;
  fn(el, ...rs.map((r) => r.data));
});

// Single values: source, column and row are on the element
dash.draw('wert', (el) => {
  const {source, field, row, form} = el.dataset;
  const r = dash.data(source);
  const v = r.status === 'ok' && r.data ? (r.data[Number(row || 0)] || {})[field] : null;
  if (v === null || v === undefined) { el.textContent = '—'; return; }
  el.textContent = form === 'date' ? W.date(v) : form === 'text' ? String(v) : W.num(v);
});

// Line breaks in SVG text by character budget
W.wrap = (s, max, lines) => {
  const out = []; let cur = '';
  for (const w of String(s).split(' ')) {
    if ((cur + ' ' + w).trim().length > max && cur) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) out.push(cur);
  if (lines && out.length > lines) { const k = out.slice(0, lines); k[lines - 1] = k[lines - 1].replace(/[\s,.:;–-]+$/, '') + ' …'; return k; }
  return out;
};
// Like wrap, but also breaks after hyphens and at soft hyphens
const seam = (t) => t.trimEnd().replace(/\u00AD$/, '-').replace(/\u00AD/g, '');
W.wrapH = (s, max) => {
  const out = []; let cur = '';
  for (const w of String(s).split(/(?<= )|(?<=[^\s-]{4}-)|(?<=\u00AD)/)) {
    if ((cur + w).trimEnd().length > max && cur) { out.push(seam(cur)); cur = w; } else cur += w;
  }
  if (cur) out.push(seam(cur));
  return out;
};
W.legend = (el, items) => {
  const ul = document.createElement('ul');
  ul.className = 'sw-legend';
  for (const [label, fill] of items) {
    const li = document.createElement('li'), k = document.createElement('i');
    k.className = 'sw-key' + (fill ? '' : ' sw-key-dither');
    if (fill) k.style.background = fill;
    li.append(k, document.createTextNode(label));
    ul.append(li);
  }
  el.prepend(ul);
};

// Derived values
const desc = (k) => (a, b) => b[k] - a[k];
dash.calc('top_ausgaben', {title: 'Most-read issues', description: 'The five issues with the most readers', inputs: ['ausgaben'],
  fn: (ausgaben) => [...ausgaben].sort((a, b) => b.readers - a.readers).slice(0, 5)});
dash.calc('top_folgen', {title: 'Strongest podcast episodes', description: 'The five episodes with the most downloads, in percent of the strongest one', inputs: ['podcast'],
  fn: (podcast) => [...podcast].sort((a, b) => b.percent - a.percent).slice(0, 5)});
dash.calc('top_anbieter', {title: 'Most-read AI vendors', description: 'Vendors with more than one product, by visits', inputs: ['anbieter'],
  fn: (anbieter) => anbieter.filter((r) => r.products > 1).sort((a, b) => b.visits - a.visits).slice(0, 5)});
dash.calc('top_genannt', {title: 'Most-mentioned products', description: 'Products by mentions in news items', inputs: ['produkte'],
  fn: (produkte) => produkte.filter((r) => r.mentions).sort((a, b) => b.mentions - a.mentions).slice(0, 5)});
dash.calc('momentum', {title: 'Strongest weekly jump', description: 'The week whose visits grew most against the week before, and the week with the most visits', inputs: ['wochen'],
  fn: (wochen) => {
    let best = null;
    for (let i = 1; i < wochen.length; i += 1) {
      const plus = wochen[i].visitors - wochen[i - 1].visitors;
      if (!best || (wochen[i - 1].visitors && wochen[i].visitors / wochen[i - 1].visitors > best.factor)) best = {week: wochen[i].week, before: wochen[i - 1].visitors, visits: wochen[i].visitors, plus, factor: wochen[i].visitors / wochen[i - 1].visitors};
    }
    const max = [...wochen].sort((a, b) => b.visitors - a.visitors)[0];
    return [{...best, factor: Math.round(best.factor * 10) / 10, record_week: max.week, record: max.visitors}];
  }});
dash.calc('rekordwoche', {title: 'Strongest week since the launch phase', description: 'Best week by visits since March, against the median of the other fully counted weeks since March and the launch week of January 19; podcast downloads as a share of the year', inputs: ['tage', 'ausgaben'],
  fn: (tage, ausgaben) => {
    const monday = (s) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10); };
    const readers = {};
    for (const a of ausgaben) readers[a.date] = (readers[a.date] || 0) + a.readers;
    const weeks = {};
    for (const t of tage) (weeks[monday(t.date)] = weeks[monday(t.date)] || []).push({date: t.date, visits: t.visitors, signups: t.signups, podcast: t.podcast_percent, readers: readers[t.date] || 0});
    const sum = (days, k) => days.reduce((s, d) => s + d[k], 0);
    const since = Object.keys(weeks).filter((w) => w >= '2026-03-02' && weeks[w].length === 7 && weeks[w].every((d) => d.visits !== null));
    const best = since.reduce((a, b) => (sum(weeks[b], 'visits') > sum(weeks[a], 'visits') ? b : a));
    return ['visits', 'signups', 'podcast', 'readers'].map((k) => {
      const rest = since.filter((w) => w !== best).map((w) => sum(weeks[w], k)).sort((a, b) => a - b), n = rest.length;
      const middle = (rest[Math.floor((n - 1) / 2)] + rest[Math.floor(n / 2)]) / 2, typical = k === 'podcast' ? middle : Math.round(middle), short = (v) => Math.round(10 * v) / 10;
      const top = weeks[best].reduce((a, b) => (b[k] > a[k] ? b : a)), value = sum(weeks[best], k);
      return {kpi: k, week: best, value: short(value), typical: short(typical), factor: short(value / typical), plus: Math.round(100 * (value / typical - 1)), launch: sum(weeks['2026-01-19'], k), peak: short(top[k]), peak_date: top.date};
    });
  }});
dash.calc('rekordtage', {title: 'Strongest week, day by day', description: 'The seven days of that week with the issue of each day; podcast downloads as a share of the year', inputs: ['tage', 'ausgaben', 'rekordwoche'],
  fn: (tage, ausgaben, rekordwoche) => {
    const from = tage.findIndex((t) => t.date === rekordwoche[0].week);
    return tage.slice(from, from + 7).map((t) => {
      const a = ausgaben.find((x) => x.date === t.date);
      return {date: t.date, visits: t.visitors, signups: t.signups, podcast: t.podcast_percent, readers: a ? a.readers : 0, recipients: t.recipients, issue: a ? a.title : ''};
    });
  }});
dash.calc('anteile', {title: 'Shares in percent', description: 'Agreement among all take votes, Germany among all visits, Apple Podcasts among all downloads, AI agents among all comments; the strongest episode above the average one, and daily podcast downloads in December above March', inputs: ['kennzahlen', 'laender', 'podcast_apps', 'podcast', 'tage'],
  fn: (kennzahlen, laender, apps, podcast, tage) => {
    const sum = (rows, k) => rows.reduce((s, r) => s + r[k], 0), perDay = (m) => { const days = tage.filter((t) => t.date.startsWith(m)); return sum(days, 'podcast_percent') / days.length; };
    return [{
      agree: Math.round(100 * kennzahlen[0].agree / kennzahlen[0].votes),
      germany: Math.round(100 * laender.find((r) => r.country === 'Germany').visitors / sum(laender, 'visitors')),
      apple: apps.find((r) => r.app === 'Apple Podcasts').percent,
      best_episode: Math.round(100 * (100 * podcast.length / sum(podcast, 'percent') - 1)),
      podcast_growth: Math.round(100 * (perDay('2026-12') / perDay('2026-03') - 1)),
      agent_comments: Math.round(100 * kennzahlen[0].comments_by_agents / kennzahlen[0].comments)
    }];
  }});
dash.calc('lexikon_themen', {title: 'Glossary visits by topic', description: 'Total visits per topic among the 48 most-read terms', inputs: ['lexikon'],
  fn: (lexikon) => {
    const t = {};
    for (const r of lexikon) { t[r.topic] = t[r.topic] || {topic: r.topic, visits: 0, terms: 0}; t[r.topic].visits += r.visits; t[r.topic].terms += 1; }
    return ['Math and cryptography', 'AI and models', 'Everything else'].map((k) => t[k]);
  }});
dash.calc('morgen', {title: 'Morning reading', description: 'Share of page views between 7 and 10 a.m. Berlin time', inputs: ['leseuhr'],
  fn: (leseuhr) => {
    const all = leseuhr.reduce((s, r) => s + r.views, 0);
    const early = leseuhr.filter((r) => r.hour >= 7 && r.hour < 10).reduce((s, r) => s + r.views, 0);
    return [{share: Math.round(100 * early / all)}];
  }});
