const {C, num, date, day, stage, draw, wrap} = W;
const TAU = 2 * Math.PI;

// 1 The year as a record: one line per day, three grooves
draw('platte', ['tage'], (el, rows) => {
  const s = Math.min(el.clientWidth, 860), m = 4, R = s / 2 - m;
  const {svg, paint} = stage(el, s, s, 'Vinyl record with one line per day: visits outside, podcast downloads in the middle, new subscribers inside');
  const g = svg.append('g').attr('transform', `translate(${s / 2},${s / 2})`);
  const a = (i) => (i / rows.length) * TAU - Math.PI / 2;
  const rings = [['visitors', C.g, 0.63, 1], ['podcast_percent', C.b, 0.44, 0.61], ['signups', C.p, 0.285, 0.42]];
  const bw = (r) => Math.max(1, (r * TAU / rows.length) * 0.72), grooves = [];
  for (const [k, col, r0, r1] of rings) {
    const y = d3.scaleSqrt([0, d3.max(rows, (d) => d[k])], [0, (r1 - r0) * R]);
    g.append('circle').attr('r', r0 * R).attr('fill', 'none').attr('stroke', C.ink).attr('stroke-width', 0.75);
    const l = g.append('g').attr('stroke', paint(col, 'ring', [r0 * R, r1 * R])).selectAll('line').data(rows).join('line').attr('stroke-width', bw((r0 + r1) / 2 * R))
      .attr('x1', (d, i) => Math.cos(a(i)) * r0 * R).attr('y1', (d, i) => Math.sin(a(i)) * r0 * R);
    l.attr('x2', (d, i) => Math.cos(a(i)) * (r0 * R + y(d[k] ?? 0))).attr('y2', (d, i) => Math.sin(a(i)) * (r0 * R + y(d[k] ?? 0)));
    grooves.push({marks: l, thick: bw((r0 + r1) / 2 * R), h: (d) => 12 + y(d[k] ?? 0) * 0.55, t: (d, i) => i / rows.length});
    W.from(el, l, {x2: (d, i) => Math.cos(a(i)) * r0 * R, y2: (d, i) => Math.sin(a(i)) * r0 * R}, {d: 600, delay: (d, i) => i * 5});
  }
  rows.forEach((d, i) => {
    if (d.date.slice(8) !== '01') return;
    const t = a(i + 15), r = R * 0.945;
    g.append('text').attr('class', 'sw-t sw-t-s').attr('x', Math.cos(t) * r).attr('y', Math.sin(t) * r).attr('dy', '0.35em').attr('text-anchor', 'middle').text(W.month(day(d.date)));
    g.append('line').attr('stroke', C.ink).attr('stroke-width', 0.75).attr('x1', Math.cos(a(i)) * R * 0.915).attr('y1', Math.sin(a(i)) * R * 0.915).attr('x2', Math.cos(a(i)) * R * 0.975).attr('y2', Math.sin(a(i)) * R * 0.975);
  });
  g.append('circle').attr('r', R * 0.255).attr('fill', paint(C.dim, 'orb'));
  const big = Math.max(11, R * 0.039), lab = g.append('g').attr('text-anchor', 'middle').attr('fill', C.ink).attr('class', 'sw-t');
  const hand = g.append('line').attr('stroke', C.ink).attr('stroke-width', 1.5).attr('visibility', 'hidden');
  const say = (d) => {
    const lines = d ? [date(d.date), d.visitors === null ? 'Visits not counted' : `${num(d.visitors)} visits`, `${num(d.podcast_percent)}% of downloads`, `${num(d.signups)} new subscribers`] : [`${rows.length} days`, 'Synthszr'];
    lab.selectAll('text').data(lines).join('text').attr('font-size', big).attr('y', (l, i) => (i - (lines.length - 1) / 2) * big * 1.3).attr('dy', '0.35em').text((l) => l);
  };
  say(null);
  W.solid(el, svg, {layers: grooves, tilt: 60, spin: [-170, -24], spread: 1700, rise: 700});
  svg.on('pointermove click', (e) => {
    const [x, y] = d3.pointer(e, g.node()), r = Math.hypot(x, y);
    if (r > R + m || r < R * 0.2) { say(null); hand.attr('visibility', 'hidden'); return; }
    const i = Math.floor(((Math.atan2(y, x) + Math.PI / 2 + TAU) % TAU) / TAU * rows.length) % rows.length;
    say(rows[i]);
    hand.attr('visibility', 'visible').attr('x1', Math.cos(a(i)) * R * 0.27).attr('y1', Math.sin(a(i)) * R * 0.27).attr('x2', Math.cos(a(i)) * R).attr('y2', Math.sin(a(i)) * R);
  }).on('pointerleave', () => { say(null); hand.attr('visibility', 'hidden'); });
});

// 2 Swarm: every issue a bubble on the time axis
draw('schwarm', ['ausgaben'], (el, rows) => {
  const w = el.clientWidth, sm = w < 640, h = sm ? 520 : 560, axis = h - 34;
  const {svg, bind, paint} = stage(el, w, h, 'All issues on a time axis, bubble size by readers');
  const x = d3.scaleUtc([day(rows[0].date), day(rows[rows.length - 1].date)], [sm ? 14 : 36, w - (sm ? 14 : 36)]);
  const mid = axis / 2;
  let nodes;
  // Shrinks the bubbles until the swarm fits the height
  for (let big = sm ? 34 : 76; big > 12; big *= 0.93) {
    const r = d3.scaleSqrt([0, d3.max(rows, (d) => d.readers)], [0, big]);
    nodes = rows.map((d) => ({d, r: Math.max(1.4, r(d.readers ?? 0)), x: x(day(d.date)), y: mid}));
    const sim = d3.forceSimulation(nodes).force('x', d3.forceX((n) => x(day(n.d.date))).strength(sm ? 0.3 : 0.55)).force('y', d3.forceY(mid).strength(sm ? 0.08 : 0.12))
      .force('c', d3.forceCollide((n) => n.r + 0.8).iterations(sm ? 4 : 2)).stop();
    for (let i = 0; i < (sm ? 180 : 130); i += 1) { sim.tick(); for (const n of nodes) n.x = Math.max(n.r + 1, Math.min(w - n.r - 1, n.x)); }
    if (d3.min(nodes, (n) => n.y - n.r) > 2 && d3.max(nodes, (n) => n.y + n.r) < axis - 4) break;
  }
  const ax = svg.append('g');
  for (const m of d3.utcMonth.range(new Date('2026-01-01T00:00:00Z'), new Date('2026-12-31T00:00:00Z'))) {
    ax.append('line').attr('x1', x(m)).attr('x2', x(m)).attr('y1', 0).attr('y2', axis).attr('stroke', C.soft);
    if (!sm || m.getUTCMonth() % 2 === 0) ax.append('text').attr('class', 'sw-t sw-t-s').attr('x', x(m) + 4).attr('y', h - 12).text(W.month(m));
  }
  const top = [...nodes].sort((a, b) => b.r - a.r).slice(0, 5);
  const dots = svg.append('g').selectAll('circle').data(nodes).join('circle').attr('cx', (n) => n.x).attr('cy', (n) => n.y).attr('r', (n) => n.r)
    .attr('fill', (n) => paint(n === top[0] ? C.p : C.g, 'orb')).attr('stroke', (n) => (top.includes(n) ? C.ink : C.bg)).attr('stroke-width', (n) => (top.includes(n) ? 1.25 : 0.5));
  bind(dots, (n) => [n.d.title, W.dateFull(n.d.date), ...(n.d.readers === null ? ['Readers not counted'] : [`${num(n.d.readers)} readers`, `${num(n.d.homepage)} on the homepage, ${num(n.d.article_page)} on the article page`])]);
  const tags = svg.append('g').attr('pointer-events', 'none').selectAll('text').data(top.filter((n) => n.r > 11)).join('text').attr('class', 'sw-t').attr('text-anchor', 'middle').attr('dy', '0.35em')
    .attr('x', (n) => n.x).attr('y', (n) => n.y).attr('font-size', (n) => Math.max(11, Math.min(36, n.r * 0.49))).attr('fill', C.bg).text((n) => num(n.d.readers));
  W.from(el, dots, {r: W.seed('r')}, {d: 700, delay: (n) => n.x / w * 1200, ease: d3.easeBackOut});
  W.fade(el, tags, (n) => n.x / w * 1200 + 450);
  W.solid(el, svg, {layers: [{marks: dots, t: (n) => n.x / w, fall: 460, grow: 1, shine: 0.55}], spread: 1300});
});

const ranked = (el, rows, src, title, value, unit, meta, sign = '') => {
  const kids = rows.map((d, i) => {
    const li = document.createElement('li');
    const t = document.createElement('span'); t.className = 'sw-rank-t'; t.textContent = d[title]; t.dataset.source = src; t.dataset.field = title; t.dataset.row = i;
    const m = document.createElement('span'); m.className = 'sw-note'; m.textContent = meta(d);
    const v = document.createElement('span'); v.className = 'sw-rank-v'; const n = document.createElement('span'); n.textContent = num(d[value]); n.dataset.source = src; n.dataset.field = value; n.dataset.row = i; v.append(n, sign);
    const box = document.createElement('div'); box.append(t, m);
    const vb = document.createElement('div'); vb.className = 'sw-rank-r'; const u = document.createElement('span'); u.className = 'sw-note'; u.textContent = unit; vb.append(v, u);
    li.append(box, vb);
    return li;
  });
  el.replaceChildren(...kids);
  W.cascade(el, kids);
};
draw('liste-ausgaben', ['top_ausgaben'], (el, rows) => ranked(el, rows, 'top_ausgaben', 'title', 'readers', 'readers', (d) => W.dateFull(d.date)));
draw('liste-folgen', ['top_folgen'], (el, rows) => ranked(el, rows, 'top_folgen', 'title', 'percent', 'of the top episode', (d) => `Episode ${d.episode}, ${date(d.date)}`, '%'));

// 3 Stream: visits per week and section
const AREAS = [['glossary', 'Glossary', C.p], ['issues', 'Issues', C.g], ['charts', 'Charts and companies', C.b], ['other', 'Other pages', null]];
draw('strom', ['wochen'], (el, rows) => {
  const w = el.clientWidth, sm = w < 640, h = sm ? 380 : 520, top = 64, bot = h - 34;
  const {svg, show, hide, dither} = stage(el, w, h, 'Stream of visits per week by section: issues, glossary, charts and other pages');
  W.legend(el, AREAS.map((a) => [a[1], a[2]]));
  const x = d3.scaleUtc([day(rows[0].week), day(rows[rows.length - 1].week)], [2, w - 2]);
  const st = d3.stack().keys(AREAS.map((a) => a[0])).offset(d3.stackOffsetSilhouette)(rows);
  const y = d3.scaleLinear([d3.min(st, (s) => d3.min(s, (d) => d[0])), d3.max(st, (s) => d3.max(s, (d) => d[1]))], [bot - 8, top]);
  const area = d3.area().x((d) => x(day(d.data.week))).y0((d) => y(d[0])).y1((d) => y(d[1])).curve(d3.curveMonotoneX);
  for (const m of d3.utcMonth.range(new Date('2026-01-01T00:00:00Z'), new Date('2026-12-31T00:00:00Z'))) {
    svg.append('line').attr('x1', x(m)).attr('x2', x(m)).attr('y1', top - 10).attr('y2', bot).attr('stroke', C.soft);
    if (!sm || m.getUTCMonth() % 2 === 0) svg.append('text').attr('class', 'sw-t sw-t-s').attr('x', x(m) + 4).attr('y', h - 12).text(W.month(m));
  }
  const flow = svg.append('g'), notes = svg.append('g');
  st.forEach((s, i) => {
    const g = flow.append('g'), col = AREAS[i][2], at = (d, k) => y(d[1] + (d[0] - d[1]) * k);
    if (col) W.band(g, col, (p, q) => d3.area().x((d) => x(day(d.data.week))).y0((d) => at(d, q)).y1((d) => at(d, p)).curve(d3.curveMonotoneX)(s));
    g.append('path').attr('d', area(s)).attr('fill', col ? 'none' : dither).attr('stroke', C.bg).attr('stroke-width', 1);
  });
  const mark = (week, text, anchor) => {
    const i = rows.findIndex((d) => d.week === week); if (i < 0) return;
    const px = x(day(week)), y1 = y(d3.max(st, (s) => s[i][1]));
    notes.append('line').attr('x1', px).attr('x2', px).attr('y1', 30).attr('y2', y1).attr('stroke', C.ink);
    notes.append('text').attr('class', 'sw-t').attr('x', px + (anchor === 'end' ? -6 : 6)).attr('y', 40).attr('text-anchor', anchor).attr('font-size', sm ? 12 : 16).text(text);
  };
  const jump = dash.data('momentum').data?.[0];
  if (jump) { mark(jump.week, `${date(jump.week)}: ${num(jump.visits)}`, 'start'); mark(jump.record_week, `${date(jump.record_week)}: ${num(jump.record)}`, 'end'); }
  W.wipe(el, svg, flow, [0, w, h], {d: 1900});
  W.fade(el, notes, 1600);
  const high = d3.scaleLinear(rows.map((d) => x(day(d.week))), rows.map((d) => 14 + 120 * d.visitors / d3.max(rows, (q) => q.visitors)));
  W.solid(el, svg, {layers: [{marks: flow.selectAll(':scope > g > path:first-child'), skin: flow, strip: true, seg: 8, inset: 2.6, hx: (px, py, d, i) => high(px) * (1 - 0.16 * i), flow: (px) => px / w}], spin: [-30, -12], spread: 1600, rise: 600});
  const cur = svg.append('line').attr('y1', top - 10).attr('y2', bot).attr('stroke', C.ink).attr('visibility', 'hidden');
  svg.on('pointermove click', (e) => {
    const px = d3.pointer(e, svg.node())[0], d = rows[d3.minIndex(rows, (q) => Math.abs(x(day(q.week)) - px))];
    cur.attr('visibility', 'visible').attr('x1', x(day(d.week))).attr('x2', x(day(d.week)));
    show(e, `Week of ${date(d.week)}`, [`${num(d.visitors)} visits in total`, ...AREAS.map((a) => `${a[1]}: ${num(d[a[0]])}`)]);
  }).on('pointerleave', () => { cur.attr('visibility', 'hidden'); hide(); });
});

// 4 Two peaks: where the push came from
const SRC = {LinkedIn: C.b, 'Direct and newsletter': C.g, 'Google Search': C.p};
draw('spitzen', ['spitzen'], (el, rows) => {
  const w = el.clientWidth, bh = w < 520 ? 64 : 96, h = 2 * (bh + 46);
  const {svg, bind, paint} = stage(el, w, h, 'Where visits came from on the strongest days in January and December');
  W.legend(el, Object.entries(SRC));
  [...d3.group(rows, (d) => d.days)].forEach(([k, list], i) => {
    const sum = d3.sum(list, (d) => d.visitors), g = svg.append('g').attr('transform', `translate(0,${i * (bh + 46)})`);
    g.append('text').attr('class', 'sw-t').attr('y', 22).attr('font-size', 16).text(k);
    let at = 0;
    const seg = [...list].sort((a, b) => Object.keys(SRC).indexOf(a.source) - Object.keys(SRC).indexOf(b.source)).map((d) => { const s = {d, x: at, w: d.visitors / sum * w, p: d.visitors / sum}; at += s.w; return s; });
    const bars = g.selectAll('rect').data(seg).join('rect').attr('x', (s) => s.x).attr('y', 34).attr('width', (s) => Math.max(1, s.w - 2)).attr('height', bh).attr('fill', (s) => paint(SRC[s.d.source]));
    W.from(el, bars, {width: 0}, {d: (s) => s.w / w * 900, delay: (s) => i * 350 + s.x / w * 900, ease: d3.easeLinear});
    bind(bars, (s) => [s.d.source, `${num(s.d.visitors)} visits`, `${W.pct(s.p)} of these days`]);
    const pcs = g.selectAll('.pc').data(seg.filter((s) => s.w > 60)).join('text').attr('class', 'sw-t').attr('pointer-events', 'none').attr('x', (s) => s.x + 10).attr('y', 34 + bh - 12).attr('font-size', bh * 0.37)
      .attr('fill', (s) => W.on(SRC[s.d.source])).text((s) => W.pct(s.p));
    W.fade(el, pcs, (s) => i * 350 + (s.x + s.w) / w * 900);
  });
  W.solid(el, svg, {layers: [{marks: svg.selectAll('g > rect'), h: (s) => 26 + 130 * s.p, t: (s) => s.x / w}], spread: 800});
});

// 5 Mailing list: recipients per send as an area
draw('verteiler', ['tage'], (el, all) => {
  const rows = all.filter((d) => d.recipients), w = el.clientWidth, h = w < 520 ? 260 : 330, t = 30, b = h - 28;
  const {svg, show, hide, paint} = stage(el, w, h, 'Newsletter recipients per send');
  const x = d3.scaleUtc(d3.extent(rows, (d) => day(d.date)), [0, w - 2]), y = d3.scaleLinear([0, d3.max(rows, (d) => d.recipients)], [b, t]);
  const hill = svg.append('g');
  hill.append('path').attr('fill', paint(C.b, 'down')).attr('d', d3.area().x((d) => x(day(d.date))).y0(b).y1((d) => y(d.recipients)).curve(d3.curveStepAfter)(rows));
  svg.append('line').attr('x2', w).attr('y1', b).attr('y2', b).attr('stroke', C.ink);
  const last = rows[rows.length - 1];
  const now = svg.append('text').attr('class', 'sw-t').attr('x', w).attr('y', t - 8).attr('text-anchor', 'end').attr('font-size', 21).text(num(last.recipients));
  W.wipe(el, svg, hill, [0, w, h], {d: 1900});
  const rise = d3.scaleLinear(rows.map((d) => x(day(d.date))), rows.map((d) => 6 + 150 * (b - y(d.recipients)) / (b - t)));
  W.solid(el, svg, {layers: [{marks: hill.selectAll('path'), strip: true, hx: (px) => rise(px), flow: (px) => px / w}], spin: [-38, -20], spread: 1400, rise: 500});
  W.count(el, now, last.recipients, num, {d: 1900, from: rows[0].recipients, ease: d3.easeCubicInOut});
  svg.append('text').attr('class', 'sw-t').attr('x', 0).attr('y', b - 10).attr('font-size', 21).text(num(rows[0].recipients));
  svg.append('text').attr('class', 'sw-t sw-t-s').attr('x', 0).attr('y', h - 8).text(date(rows[0].date));
  svg.append('text').attr('class', 'sw-t sw-t-s').attr('x', w).attr('y', h - 8).attr('text-anchor', 'end').text(date(last.date));
  const c = svg.append('line').attr('y1', t).attr('y2', b).attr('stroke', C.ink).attr('visibility', 'hidden');
  svg.on('pointermove click', (e) => {
    const px = d3.pointer(e, svg.node())[0], d = rows[d3.minIndex(rows, (q) => Math.abs(x(day(q.date)) - px))];
    c.attr('visibility', 'visible').attr('x1', x(day(d.date))).attr('x2', x(day(d.date)));
    show(e, W.dateFull(d.date), [`${num(d.recipients)} recipients`, `New subscribers that day: ${num(d.signups)}`]);
  }).on('pointerleave', () => { c.attr('visibility', 'hidden'); hide(); });
});

// 6 Votes: every vote a dot, disagree on the left, agree on the right
draw('stimmen', ['takes'], (el, all) => {
  const w = el.clientWidth, sm = w < 720, rows = all.slice(0, sm ? 8 : 10), rh = sm ? 92 : 58, h = rows.length * rh + 34;
  const {svg, bind} = stage(el, w, h, 'Votes per take: disagree on the left, agree on the right, every dot one vote');
  const maxN = d3.max(rows, (d) => d.disagree), maxY = d3.max(rows, (d) => d.agree);
  const left = sm ? 0 : w * 0.46, step = Math.min(sm ? 30 : 46, (w - left - 12) / (maxN + maxY + 0.6)), r = step * 0.42, mid = left + maxN * step + step * 0.3;
  svg.append('text').attr('class', 'sw-t').attr('x', mid - 10).attr('y', 14).attr('text-anchor', 'end').attr('font-size', 13).text('Disagree');
  svg.append('text').attr('class', 'sw-t').attr('x', mid + 10).attr('y', 14).attr('font-size', 13).text('Agree');
  svg.append('line').attr('x1', mid).attr('x2', mid).attr('y1', 0).attr('y2', sm ? 20 : h).attr('stroke', C.ink);
  rows.forEach((d, i) => {
    const g = svg.append('g').attr('transform', `translate(0,${34 + i * rh})`), cy = sm ? rh - r - 8 : rh / 2;
    g.append('rect').attr('width', w).attr('height', rh).attr('fill', 'transparent');
    if (i) g.append('line').attr('x2', w).attr('stroke', C.line);
    const ls = wrap(d.story, sm ? Math.floor(w / 8.6) : Math.floor(left / 8.1), 2);
    ls.forEach((l, j) => g.append('text').attr('class', 'sw-t').attr('font-size', 13).attr('y', sm ? 20 + j * 16 : rh / 2 + 5 + (j - (ls.length - 1) / 2) * 16).text(l));
    if (sm) g.append('line').attr('x1', mid).attr('x2', mid).attr('y1', cy - r - 3).attr('y2', cy + r + 3).attr('stroke', C.ink);
    for (let k = 0; k < d.disagree; k += 1) g.append('circle').datum(i * 90 + k * 70).attr('cx', mid - step * (k + 0.65)).attr('cy', cy).attr('r', r).attr('fill', C.p);
    for (let k = 0; k < d.agree; k += 1) g.append('circle').datum(i * 90 + k * 70).attr('cx', mid + step * (k + 0.65)).attr('cy', cy).attr('r', r).attr('fill', C.g);
    bind(g, () => [d.story, W.dateFull(d.date), `${d.agree} agree, ${d.disagree} disagree`]);
  });
  W.from(el, svg.selectAll('circle'), {r: W.seed('r')}, {d: 450, delay: (t) => t, ease: d3.easeBackOut});
  const votes = svg.selectAll('circle');
  W.solid(el, svg, {layers: [{marks: votes, t: (t) => t / (d3.max(votes.data()) || 1), fall: 380, shine: 0.5}], tilt: 50, spin: [-24, -10], spread: 1300});
});

// Balance: all votes as a field of dots
draw('bilanz', ['kennzahlen'], (el, k) => {
  const yes = k[0].agree, all = k[0].votes, w = el.clientWidth, c = Math.round(Math.sqrt(w * 240 / all)), n = Math.floor(w / c), h = Math.ceil(all / n) * c;
  const {svg, bind, paint} = stage(el, w, h, `${all} votes as dots, ${yes} of them agree`);
  W.legend(el, [['Agree', C.g], ['Disagree', C.p]]);
  const dots = svg.selectAll('circle').data(d3.range(all)).join('circle').attr('cx', (i) => (i % n + 0.5) * c).attr('cy', (i) => (Math.floor(i / n) + 0.5) * c).attr('r', c * 0.4).attr('fill', (i) => paint(i < yes ? C.g : C.p, 'slant', [0, 0, w, h]));
  W.from(el, dots, {r: W.seed('r', 0.35)}, {d: 300, delay: (i) => i * 1850 / all});
  W.solid(el, svg, {layers: [{marks: dots, t: (i) => (i % n + Math.floor(i / n)) / (n + all / n), fall: 260, shine: 0.45}], spread: 1100});
  bind(dots, (i) => (i < yes ? ['Agree', `${num(yes)} of ${num(all)} votes`] : ['Disagree', `${num(all - yes)} of ${num(all)} votes`]));
});

// 7 Who comments: two speech bubbles, area by share
draw('blasen', ['anteile', 'kommentare'], (el, a, rows) => {
  const p = a[0].agent_comments, w = el.clientWidth, s = Math.min(320, w * 0.7), top = d3.greatest(rows, (d) => d.comments);
  const list = [{by: 'AI agents', p, x: 0, b: s, fill: C.p, more: [`Most discussed: ${top.story}`]}, {by: 'Humans', p: 100 - p, x: s + 14, b: s * Math.sqrt((100 - p) / p), fill: C.g, more: []}];
  const {svg, bind, paint} = stage(el, w, s * 0.98, `AI agents wrote ${p} percent of comments, humans ${100 - p} percent`);
  const g = svg.selectAll('.b').data(list).join('g').attr('transform', (d) => `translate(${d.x},${(s - d.b) * 0.72})`);
  g.append('path').attr('d', ({b}) => `M0,0H${b}V${b * 0.72}H${b * 0.42}L${b * 0.2},${b * 0.98}V${b * 0.72}H0Z`).attr('fill', (d) => paint(d.fill));
  const text = (y, size, label) => g.append('text').attr('class', 'sw-t').attr('x', (d) => d.b / 2).attr('y', (d) => d.b * y).attr('dy', '0.35em').attr('text-anchor', 'middle').attr('font-size', size).attr('fill', C.bg).text(label);
  W.count(el, text(0.29, (d) => d.b * 0.267, (d) => W.pct(d.p / 100)), (d) => d.p, (v) => `${v}%`, {d: 1300});
  text(0.54, (d) => Math.max(12, d.b * 0.08), (d) => d.by);
  W.from(el, g, {transform: (d) => `translate(${d.x + d.b * 0.2},${(s - d.b) * 0.72 + d.b * 0.98}) scale(0.001)`}, {d: 800, delay: (d, i) => i * 450, ease: d3.easeBackOut});
  W.solid(el, svg, {layers: [{marks: g.select('path'), h: (d) => 26 + d.b * 0.28, t: (d, i) => i * 0.6}], spin: [-40, -18], spread: 700});
  bind(g, (d) => [d.by, `${W.pct(d.p / 100)} of comments`, ...d.more]);
});

// 8 Waveform: all episodes as an audio track
draw('welle', ['podcast'], (el, rows) => {
  const w = el.clientWidth, sm = w < 640, h = sm ? 300 : 420, mid = h / 2 + 8, x = d3.scaleBand(d3.range(rows.length), [0, w]).paddingInner(sm ? 0 : 0.28), y = d3.scaleLinear([0, 100], [0, h / 2 - 34]);
  const {svg, show, hide, paint} = stage(el, w, h, 'Downloads per podcast episode as a waveform, in percent of the strongest episode');
  const best = d3.maxIndex(rows, (d) => d.percent), tone = (i) => paint(i === best ? C.p : C.b, 'slant', [0, 34, 0, h - 18]);
  const bars = svg.append('g').selectAll('rect').data(rows).join('rect').attr('x', (d, i) => x(i)).attr('width', Math.max(0.8, x.bandwidth())).attr('fill', (d, i) => tone(i));
  bars.attr('y', (d) => mid - y(d.percent)).attr('height', (d) => Math.max(1, 2 * y(d.percent)));
  W.from(el, bars, {y: mid, height: 1}, {d: 600, delay: (d, i) => i * 5, ease: d3.easeBackOut});
  const peak = svg.append('g');
  W.fade(el, peak, best * 5 + 400);
  W.solid(el, svg, {layers: [{marks: bars, h: (d) => 8 + 0.8 * y(d.percent), t: (d, i) => i / rows.length}], spin: [-36, -16], spread: 1500, rise: 600});
  let last = '', free = -1;
  rows.forEach((d, i) => {
    const m = d.date.slice(0, 7); if (m === last) return; last = m;
    if (x(i) < free || (sm && Number(m.slice(5)) % 2)) return;
    free = x(i) + 40;
    svg.append('text').attr('class', 'sw-t sw-t-s').attr('x', Math.min(w - 26, x(i))).attr('y', h - 4).text(W.month(day(d.date)));
  });
  peak.append('text').attr('class', 'sw-t').attr('x', x(best) + x.bandwidth()).attr('y', 20).attr('text-anchor', 'end').attr('font-size', sm ? 13 : 18).text(`Episode ${rows[best].episode}: 100%`);
  peak.append('line').attr('x1', x(best) + x.bandwidth() / 2).attr('x2', x(best) + x.bandwidth() / 2).attr('y1', 26).attr('y2', mid - y(100)).attr('stroke', C.ink);
  svg.on('pointermove click', (e) => {
    const i = Math.max(0, Math.min(rows.length - 1, Math.floor(d3.pointer(e, svg.node())[0] / (w / rows.length)))), d = rows[i];
    bars.attr('fill', (q, j) => (j === i ? C.ink : tone(j)));
    show(e, d.title, [`Episode ${d.episode}, ${W.dateFull(d.date)}`, i === best ? 'Strongest episode' : `${d.percent}% of the strongest episode`, `${num(d.minutes)} minutes`]);
  }).on('pointerleave', () => { bars.attr('fill', (q, j) => tone(j)); hide(); });
});

// 9 Half circle: 100 seats by podcast app
W.seats = (rows, key, val) => {
  const sum = d3.sum(rows, (d) => d[val]), raw = rows.map((d) => ({d, q: 100 * d[val] / sum})), out = raw.map((r) => Math.floor(r.q));
  raw.map((r, i) => [r.q - out[i], i]).sort((a, b) => b[0] - a[0]).slice(0, 100 - d3.sum(out)).forEach(([, i]) => { out[i] += 1; });
  return raw.flatMap((r, i) => d3.range(out[i]).map(() => ({d: r.d, n: out[i]})));
};
const APP = {'Apple Podcasts': C.p, Browser: C.b, Spotify: C.g, Overcast: C.ink, 'Pocket Casts': '#8C8C8C', 'Other apps': null};
draw('halbrund', ['podcast_apps'], (el, rows) => {
  const w = Math.min(el.clientWidth, 620), h = w / 2 + 17, order = Object.keys(APP), sorted = [...rows].sort((a, b) => order.indexOf(a.app) - order.indexOf(b.app));
  const {svg, bind, dither, paint} = stage(el, w, h, 'A hundred dots in a half circle: downloads by podcast app');
  W.legend(el, sorted.map((d) => [d.app, APP[d.app]]));
  const rs = [0.42, 0.55, 0.68, 0.81, 0.94].map((f) => f * w / 2), len = d3.sum(rs), cnt = rs.map((r) => Math.round(100 * r / len)); cnt[4] += 100 - d3.sum(cnt);
  const pts = rs.flatMap((r, i) => d3.range(cnt[i]).map((j) => { const t = Math.PI - (j / (cnt[i] - 1)) * Math.PI; return {t, x: w / 2 + Math.cos(t) * r, y: h - 17 - Math.sin(t) * r}; })).sort((a, b) => b.t - a.t);
  const seats = W.seats(sorted, 'app', 'percent');
  const dots = svg.selectAll('circle').data(seats).join('circle').attr('cx', (d, i) => pts[i].x).attr('cy', (d, i) => pts[i].y).attr('r', w * 0.0265).attr('fill', (s) => paint(APP[s.d.app], 'orb') || dither).attr('stroke', (s) => (APP[s.d.app] ? 'none' : C.ink)).attr('stroke-width', 0.75);
  W.from(el, dots, {r: W.seed('r')}, {d: 450, delay: (s, i) => i * 14, ease: d3.easeBackOut});
  W.solid(el, svg, {layers: [{marks: dots, t: (s, i) => i / 100, fall: 340, shine: 0.55}], spread: 1300});
  bind(dots, (s) => [s.d.app, `${s.d.percent}% of downloads`]);
});

// 10 The strongest week: area of the circle for the week, the dark core for a typical one. Podcast downloads only ever appear in percent
const KPI = {visits: ['Visits', C.g], signups: ['New subscribers', C.p], podcast: ['Podcast downloads', C.b], readers: ['Issue readers', C.ink]};
const amount = (k, v) => (k === 'podcast' ? `${num(v)}% of the year` : num(v));
draw('rekord', ['rekordwoche'], (el, rows) => {
  const d = rows[Number(el.dataset.row)], [name, col] = KPI[d.kpi], w = el.clientWidth, s = Math.min(w, 320), R = s / 2 - 1, part = d.kpi === 'podcast', r = R * Math.sqrt(part ? 100 / (100 + d.plus) : d.typical / d.value), say = (v) => amount(d.kpi, v);
  const {svg, bind, paint} = stage(el, w, s, `${name}: ${say(d.value)} in the week of ${date(d.week)}, ${say(d.typical)} in a typical week`);
  const g = svg.append('g').attr('transform', `translate(${R + 1},${R + 1})`), base = R - 1;
  const disc = g.append('circle').attr('r', R).attr('fill', paint(col, 'orb')), core = g.append('circle').attr('cy', base - r).attr('r', r).attr('fill', C.bg);
  const mid = -r, fs = Math.min(R * 0.42, (R - r) * 1.15) * (part ? 0.76 : 0.89);
  const text = g.append('text').attr('class', 'sw-t').attr('text-anchor', 'middle').attr('y', mid).attr('dy', '0.35em').attr('font-size', fs).attr('fill', C.bg).text(part ? `+${d.plus}%` : `${num(d.factor)}×`);
  const wait = Number(el.dataset.row) * 180;
  W.from(el, disc, {r: W.seed('r')}, {d: 900, delay: wait, ease: d3.easeBackOut});
  W.from(el, core, {r: 0, cy: base}, {d: 600, delay: wait + 600});
  W.fade(el, text, wait + 500);
  W.solid(el, svg, {layers: [{marks: disc, skin: g, t: () => Number(el.dataset.row) / 4, fall: 110, grow: 1, tall: 0.5, shine: 0.6}], tilt: 48, spin: [-120, -30], spread: 700, rise: 900});
  bind(g, () => [name, `Week of ${date(d.week)}: ${say(d.value)}`, `Typical week since March: ${say(d.typical)}`, `Best day: ${date(d.peak_date)} with ${say(d.peak)}`]);
});

// 11 Ridges: the seven days of that week, every measure on its own scale
draw('grate', ['rekordtage'], (el, rows) => {
  const w = el.clientWidth, sm = w < 640, L = sm ? 0 : 210, row = sm ? 118 : 104, up = sm ? 82 : 118, keys = Object.keys(KPI), h = up + 28 + (keys.length - 1) * row + 34;
  const {svg, show, hide} = stage(el, w, h, 'Visits, new subscribers, podcast downloads and issue readers on the seven days of the strongest week');
  const x = d3.scalePoint(rows.map((d) => d.date), [L + (sm ? 14 : 26), w - (sm ? 14 : 26)]), end = h - 34;
  const wd = new Intl.DateTimeFormat('en-US', {weekday: 'short', timeZone: 'UTC'}), ridges = [];
  rows.forEach((d) => {
    svg.append('line').attr('x1', x(d.date)).attr('x2', x(d.date)).attr('y1', 20).attr('y2', end).attr('stroke', C.soft);
    svg.append('text').attr('class', 'sw-t').attr('font-size', sm ? 11 : 13).attr('text-anchor', 'middle').attr('x', x(d.date)).attr('y', h - 8).text(`${wd.format(day(d.date))}${sm ? '' : ' ' + Number(d.date.slice(8))}`);
  });
  keys.forEach((k, i) => {
    const [name, col] = KPI[k], base = up + 28 + i * row, y = d3.scaleLinear([0, d3.max(rows, (d) => d[k])], [base, base - up]), top = d3.greatest(rows, (d) => d[k]);
    const id = `sw-ridge-${i}`, fade = svg.select('defs').append('linearGradient').attr('id', id).attr('gradientUnits', 'userSpaceOnUse').attr('x1', 0).attr('x2', 0).attr('y1', base - up).attr('y2', base);
    fade.append('stop').attr('offset', 0).attr('stop-color', col).attr('stop-opacity', 0.95);
    fade.append('stop').attr('offset', 1).attr('stop-color', col).attr('stop-opacity', 0.12);
    const g = svg.append('g'), pts = [[L, y(rows[0][k])], ...rows.map((d) => [x(d.date), y(d[k])]), [w, y(rows[rows.length - 1][k])]];
    const area = d3.area().x((p) => p[0]).y0(base).y1((p) => p[1]).curve(d3.curveMonotoneX)(pts);
    g.append('path').attr('d', area).attr('fill', C.bg);
    g.append('path').attr('d', area).attr('fill', `url(#${id})`);
    g.append('path').attr('d', d3.line().curve(d3.curveMonotoneX)(pts)).attr('fill', 'none').attr('stroke', col).attr('stroke-width', sm ? 2 : 2.5);
    const tag = svg.append('g');
    tag.append('circle').attr('cx', x(top.date)).attr('cy', y(top[k])).attr('r', sm ? 4 : 5).attr('fill', C.ink).attr('stroke', C.bg).attr('stroke-width', 1.5);
    tag.append('text').attr('class', 'sw-t').attr('text-anchor', 'middle').attr('font-size', sm ? 14 : 20).attr('x', x(top.date)).attr('y', y(top[k]) - 12).text(num(top[k]) + (k === 'podcast' ? '%' : ''));
    svg.append('text').attr('class', 'sw-t').attr('font-size', sm ? 12 : 17).attr('x', 0).attr('y', sm ? base - up * 0.86 : base - 6).text(name);
    W.wipe(el, svg, g, [L, w - L, h], {d: 1300, delay: i * 220});
    const high = d3.scaleLinear(pts.map((p) => p[0]), pts.map((p) => 8 + 130 * (base - p[1]) / up));
    ridges.push({marks: g.select('path'), skin: g, strip: true, seg: 8, hx: (px) => high(px), t: () => i * 0.12, flow: (px) => 0.64 * (px - L) / (w - L)});
    W.fade(el, tag, i * 220 + 200 + 1100 * (x(top.date) - L) / (w - L));
  });
  W.solid(el, svg, {layers: ridges, tilt: 54, spin: [-26, -10], spread: 1500, rise: 650});
  const cur = svg.append('line').attr('y1', 20).attr('y2', end).attr('stroke', C.ink).attr('visibility', 'hidden');
  svg.on('pointermove click', (e) => {
    const px = d3.pointer(e, svg.node())[0], d = rows[d3.minIndex(rows, (q) => Math.abs(x(q.date) - px))];
    cur.attr('visibility', 'visible').attr('x1', x(d.date)).attr('x2', x(d.date));
    show(e, W.dateFull(d.date), [...keys.map((k) => `${KPI[k][0]}: ${amount(k, d[k])}`), `Newsletter recipients: ${num(d.recipients)}`, `Issue: ${d.issue}`]);
  }).on('pointerleave', () => { cur.attr('visibility', 'hidden'); hide(); });
});
