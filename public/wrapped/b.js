const {C, num, day, stage, draw, wrap, vendor} = W;
const TAU = 2 * Math.PI;
const fit = (s, px, size) => { const n = Math.floor(px / (size * 0.6)); return s.length <= n ? s : n < 4 ? '' : s.slice(0, n - 1).trimEnd() + '…'; };

// 10 Treemap: visits by vendor and product
draw('kacheln', ['produkte'], (el, all) => {
  const w = el.clientWidth, sm = w < 640, h = sm ? 620 : 600;
  const {svg, bind, dither, paint} = stage(el, w, h, 'Product page visits by vendor and product');
  const by = d3.rollups(all.filter((d) => d.visits > 0), (v) => v, (d) => d.vendor).sort((a, b) => d3.sum(b[1], (d) => d.visits) - d3.sum(a[1], (d) => d.visits));
  const head = by.slice(0, sm ? 16 : 26), rest = by.slice(sm ? 16 : 26), many = sm ? 4 : 8;
  const kids = head.map(([name, v]) => {
    const s = [...v].sort((a, b) => b.visits - a.visits), m = s.slice(many);
    return {name, children: [...s.slice(0, many).map((d) => ({name: d.product, v: d.visits})), ...(m.length ? [{name: `${m.length} more`, v: d3.sum(m, (d) => d.visits)}] : [])]};
  });
  kids.push({name: 'Other vendors', rest: true, children: [{name: `${rest.length} vendors`, v: d3.sum(rest, (r) => d3.sum(r[1], (d) => d.visits))}]});
  const root = d3.treemap().size([w, h]).paddingOuter(0).paddingInner((n) => (n.depth === 0 ? 5 : 2)).paddingTop((n) => (n.depth === 1 && n.x1 - n.x0 > 54 && n.y1 - n.y0 > 44 ? 22 : 0)).round(true)(d3.hierarchy({children: kids}).sum((d) => d.v).sort((a, b) => (a.data.rest ? 1 : b.data.rest ? -1 : b.value - a.value)));
  const heads = svg.append('g');
  for (const g of root.children) {
    const gw = g.x1 - g.x0; if (gw <= 54 || g.y1 - g.y0 <= 44) continue;
    const val = ` ${num(g.value)}`;
    heads.append('text').attr('class', 'sw-t').attr('x', g.x0 + 1).attr('y', g.y0 + 15).attr('font-size', 13).text(fit(g.data.name, gw - (gw > 130 ? 40 : 0), 13) + (gw > 130 ? val : ''));
  }
  const cell = svg.append('g').selectAll('g').data(root.leaves()).join('g').attr('transform', (d) => `translate(${d.x0},${d.y0})`);
  const fill = (d) => (d.parent.data.rest ? dither : vendor(d.parent.data.name) || C.dim);
  cell.append('rect').attr('width', (d) => d.x1 - d.x0).attr('height', (d) => d.y1 - d.y0).attr('fill', (d) => paint(fill(d)));
  cell.each(function (d) {
    const cw = d.x1 - d.x0, ch = d.y1 - d.y0, size = Math.max(11, Math.min(30, Math.sqrt(cw * ch) / 7.9));
    if (cw < 34 || ch < 17) return;
    const g = d3.select(this), col = W.on(fill(d));
    if (d.parent.data.rest) { g.append('rect').attr('x', 6).attr('y', 6).attr('width', Math.min(cw - 12, d.data.name.length * 10.2)).attr('height', 27).attr('fill', C.bg); g.append('text').attr('class', 'sw-t').attr('x', 12).attr('y', 26).attr('font-size', 16).text(d.data.name); return; }
    const lines = ch > size * 3.4 ? wrap(d.data.name, Math.max(4, Math.floor((cw - 12) / (size * 0.6))), 3) : [d.data.name];
    lines.map((l) => fit(l, cw - 10, size)).forEach((l, i) => g.append('text').attr('class', 'sw-t').attr('x', 6).attr('y', size + 3 + i * size * 1.08).attr('font-size', size).attr('fill', col).text(l));
    if (ch > size * (lines.length + 2.2)) g.append('text').attr('class', 'sw-t').attr('x', 6).attr('y', ch - 8).attr('font-size', Math.max(11, size * 0.8)).attr('fill', col).text(num(d.value));
  });
  W.from(el, cell, {transform: (d) => `translate(${(d.x0 + d.x1) / 2},${(d.y0 + d.y1) / 2}) scale(0.001)`}, {d: 550, delay: (d, i) => i * 16});
  W.fade(el, heads.selectAll('text'), (d, i) => 250 + i * 60);
  W.solid(el, svg, {layers: [{marks: cell.select('rect'), h: (d) => 12 + 150 * Math.sqrt(d.value / d3.max(root.leaves(), (q) => q.value)), t: (d) => (d.x0 / w + d.y0 / h) / 2}], spin: [-40, -18], spread: 1300});
  bind(cell, (d) => [d.data.name, d.parent.data.name, `${num(d.value)} visits`]);
});

// 11 Chord: companies that share a story
draw('sehnen', ['firmenpaare'], (el, rows) => {
  const s = Math.min(el.clientWidth, 720), R = s / 2 - (s < 480 ? 76 : 84);
  const {svg, bind, show, hide, paint} = stage(el, s, s, 'Companies that appear together in a story');
  const tot = d3.rollup(rows.flatMap((d) => [[d.company_a, d.stories], [d.company_b, d.stories]]), (v) => d3.sum(v, (q) => q[1]), (q) => q[0]);
  const names = [...tot.keys()].sort((a, b) => tot.get(b) - tot.get(a)), ix = new Map(names.map((n, i) => [n, i]));
  const m = names.map(() => names.map(() => 0));
  for (const d of rows) { m[ix.get(d.company_a)][ix.get(d.company_b)] = d.stories; m[ix.get(d.company_b)][ix.get(d.company_a)] = d.stories; }
  const ch = d3.chord().padAngle(0.03).sortSubgroups(d3.descending).sortChords(d3.ascending)(m), g = svg.append('g').attr('transform', `translate(${s / 2},${s / 2})`);
  const col = (i) => vendor(names[i]) || '#4A4A4A', rib = (d) => { const a = Math.min(d.source.index, d.target.index), b = Math.max(d.source.index, d.target.index); return vendor(names[a]) || vendor(names[b]) || '#4A4A4A'; };
  const ribs = g.append('g').selectAll('path').data(ch).join('path').attr('d', d3.ribbon().radius(R - 3)).attr('fill', (d) => paint(rib(d), 'slant', [-R * 0.7, -R * 0.7, R * 0.7, R * 0.7])).attr('fill-opacity', 1).attr('stroke', C.bg).attr('stroke-width', 0.8);
  bind(ribs, (d) => [`${names[d.source.index]} and ${names[d.target.index]}`, `${num(d.source.value)} shared stories`]);
  const arcs = g.append('g').selectAll('g').data(ch.groups).join('g');
  arcs.append('path').attr('d', d3.arc().innerRadius(R).outerRadius(R + 12)).attr('fill', (d) => (vendor(names[d.index]) ? col(d.index) : C.ink));
  arcs.append('text').attr('class', 'sw-t').attr('font-size', s < 480 ? 11 : 13).attr('dy', '0.35em').attr('transform', (d) => { const a = (d.startAngle + d.endAngle) / 2; return `rotate(${a * 360 / TAU - 90}) translate(${R + 18}) ${a > Math.PI ? 'rotate(180)' : ''}`; })
    .attr('text-anchor', (d) => ((d.startAngle + d.endAngle) / 2 > Math.PI ? 'end' : 'start')).text((d) => names[d.index]);
  W.from(el, g, {transform: `translate(${s / 2},${s / 2}) rotate(-120) scale(0.3)`}, {d: 1500});
  W.from(el, ribs, {opacity: 0}, {delay: (d, i) => 500 + i * 22, d: 500});
  W.solid(el, svg, {layers: [{marks: ribs, h: (d) => 8 + 80 * d.source.value / d3.max(ch, (q) => q.source.value), t: (d, i) => i / ch.length}, {marks: arcs.select('path'), h: 44, t: (d) => d.startAngle / TAU}], spin: [-150, -24], spread: 1400});
  arcs.on('pointerenter pointermove click', (e, d) => { ribs.attr('fill-opacity', (r) => (r.source.index === d.index || r.target.index === d.index ? 1 : 0.06)); show(e, names[d.index], [`${num(d.value)} shared mentions with the other eleven`]); })
    .on('pointerleave', () => { ribs.attr('fill-opacity', 1); hide(); });
});

// 12 Ranked ribbons: the order of the bands is the rank, their thickness the number of mentions
draw('raenge', ['produkt_raenge'], (el, all) => {
  const w = el.clientWidth, sm = w < 640, N = sm ? 7 : 10, rows = all.filter((d) => d.rank <= N), h = sm ? 560 : 780, top = 34, right = sm ? 122 : 224, bar = sm ? 9 : 28, least = sm ? 4 : 6;
  const {svg, show, hide, paint} = stage(el, w, h, 'Monthly ranking of the most-mentioned products from April to December as bands: higher means a better rank, thicker means more mentions');
  W.legend(el, [['OpenAI', C.g], ['Anthropic', C.p], ['Google', C.b], ['Other vendors', '#565656']]);
  const months = [...new Set(rows.map((d) => d.month))], x = d3.scalePoint(months, [bar / 2, w - right]), step = x.step(), H = h - top - (sm ? 0 : 16);
  const by = d3.groups(rows, (d) => d.month), k = (H - least * (N - 1)) / d3.max(by, ([, v]) => d3.sum(v, (d) => d.mentions)), slot = new Map();
  for (const [m, v] of by) {
    const gap = (H - k * d3.sum(v, (d) => d.mentions)) / (v.length - 1); let y = top;
    for (const d of [...v].sort((p, q) => p.rank - q.rank)) { const t = d.mentions * k; slot.set(d, [y, y + t]); y += t + gap; }
  }
  for (const m of months) {
    svg.append('line').attr('x1', x(m)).attr('x2', x(m)).attr('y1', top - 8).attr('y2', h).attr('stroke', C.soft);
    svg.append('text').attr('class', sm ? 'sw-t' : 'sw-t sw-t-s').attr('font-size', sm ? 11 : null).attr('x', m === months[0] ? 0 : x(m)).attr('y', 14).attr('text-anchor', m === months[0] ? 'start' : 'middle').text(W.month(day(m + '-01')));
  }
  // A band runs through the months a product stays in the ranking and narrows to a point where it enters or leaves
  const runs = d3.groups(rows, (d) => d.product).flatMap(([name, v]) => {
    const out = [];
    for (const d of [...v].sort((p, q) => p.month.localeCompare(q.month))) { const r = out[out.length - 1]; if (r && months.indexOf(d.month) - months.indexOf(r.v[r.v.length - 1].month) === 1) r.v.push(d); else out.push({name, vendor: d.vendor, v: [d]}); }
    return out;
  });
  for (const r of runs) {
    const mid = (d) => (slot.get(d)[0] + slot.get(d)[1]) / 2, first = r.v[0], last = r.v[r.v.length - 1], tip = step * 0.4;
    r.at = r.v.flatMap((d) => [[x(d.month) - bar / 2, ...slot.get(d), d.rank], [x(d.month) + bar / 2, ...slot.get(d), d.rank]]);
    if (first.month !== months[0]) r.at.unshift([x(first.month) - bar / 2 - tip, mid(first), mid(first), first.rank]);
    if (last.month !== months[months.length - 1]) r.at.push([x(last.month) + bar / 2 + tip, mid(last), mid(last), last.rank]);
    r.best = d3.min(r.v, (d) => d.rank);
    r.high = d3.scaleLinear(r.at.map((p) => p[0]), r.at.map((p) => 12 + (N - p[3]) * 14));
  }
  runs.sort((p, q) => q.best - p.best || p.v.length - q.v.length);
  const edge = (pts, lead) => pts.map(([px, py], i) => { if (!i) return `${lead}${px},${py}`; const [qx, qy] = pts[i - 1], c = (px + qx) / 2; return `C${c},${qy} ${c},${py} ${px},${py}`; }).join('');
  const line = (r) => edge(r.at.map((p) => [p[0], p[1]]), 'M') + edge(r.at.map((p) => [p[0], p[2]]).reverse(), 'L') + 'Z', tone = (r) => vendor(r.vendor) || C.dim;
  const bands = svg.append('g').selectAll('path').data(runs).join('path').attr('d', line).attr('fill', (r) => paint(tone(r), 'across', [r.at[0][0], 0, r.at[r.at.length - 1][0], 0])).attr('stroke', C.bg).attr('stroke-width', sm ? 0.75 : 1.25);
  const words = svg.append('g').attr('pointer-events', 'none');
  const word = (r, text, px, py, fs, ink) => words.append('text').datum(r).attr('class', 'sw-t').attr('x', px).attr('y', py).attr('dy', '0.35em').attr('text-anchor', 'middle').attr('font-size', fs).attr('fill', ink).text(text);
  runs.forEach((r, i) => {
    const ink = W.on(tone(r)), thick = (d) => slot.get(d)[1] - slot.get(d)[0], mid = (d) => (slot.get(d)[0] + slot.get(d)[1]) / 2;
    // The name stands between two months, where the band is thick and runs level. It follows the middle of the band
    const spots = d3.pairs(r.v).map(([p, q]) => ({p, q, t: Math.min(thick(p), thick(q)), bend: Math.abs(mid(p) - mid(q))})).filter((o) => o.bend < o.t * (o.p.month === months[0] ? 2.4 : 0.75)).map((o) => ({...o, fs: Math.min(28, o.t * 0.44, (step - 40) / (r.name.length * 0.58))}));
    const best = sm ? null : spots[d3.maxIndex(spots, (o) => o.fs)];
    if (best?.fs >= 9.8) {
      best.fs = Math.max(9.8, best.fs * 0.89);
      const id = `sw-lane-${i}`;
      svg.select('defs').append('path').attr('id', id).attr('d', edge([[x(best.p.month), mid(best.p)], [x(best.p.month) + bar / 2, mid(best.p)], [x(best.q.month) - bar / 2, mid(best.q)], [x(best.q.month), mid(best.q)]], 'M'));
      words.append('text').datum(r).attr('class', 'sw-t').attr('dy', '0.35em').attr('font-size', best.fs).attr('fill', ink).attr('text-anchor', 'middle').append('textPath').attr('href', '#' + id).attr('startOffset', '50%').text(r.name);
    }
    const tag = best?.fs >= 9.8 || sm || r.v.some((d) => d.month === months[months.length - 1]) ? null : d3.greatest(r.v, thick);
    r.v.forEach((d) => {
      const [a, b] = slot.get(d), fs = Math.min(sm ? 11 : 13, b - a - 1), y = (a + b) / 2, long = r.name.length * 6.6, two = d === tag && b - a >= 34 && (long < 78 || d.month === months[0]), at = Math.max(x(d.month), long / 2 + 3);
      if (fs >= 9) word(r, d.rank, x(d.month), two ? y - 8 : y, fs, ink);
      if (two) word(r, r.name, at, y + 8, 11, ink); else if (d === tag) word(r, r.name, at, b + 9, 11, C.ink).attr('stroke', C.bg).attr('stroke-width', 3).attr('paint-order', 'stroke');
    });
  });
  const end = rows.filter((d) => d.month === months[months.length - 1]), ends = svg.append('g').selectAll('g').data(end).join('g').attr('transform', (d) => `translate(${w - right + bar / 2 + (sm ? 7 : 16)},${(slot.get(d)[0] + slot.get(d)[1]) / 2})`);
  ends.append('text').attr('class', 'sw-t').attr('dy', sm ? '0.35em' : '-0.05em').attr('font-size', sm ? 11 : 16).text((d) => fit(`${d.rank} ${d.product}`, (right - bar / 2 - (sm ? 7 : 16)) * 1.1, sm ? 11 : 16));
  if (!sm) ends.append('text').attr('class', 'sw-t sw-t-s').attr('dy', '1.35em').attr('fill', C.mute).text((d) => `${num(d.mentions)} mentions`);
  W.wipe(el, svg, bands.node().parentNode ? d3.select(bands.node().parentNode) : bands, [0, w, h], {d: 1900});
  W.fade(el, words, 1500); W.fade(el, ends, 1700);
  W.solid(el, svg, {layers: [{marks: bands, strip: true, seg: 16, inset: 2.6, hx: (px, py, r) => r.high(px), flow: (px) => px / w}], tilt: 58, spin: [-42, -14], spread: 2000, rise: 550});
  const focus = (r) => { const on = (q) => (!r || q.name === r.name ? 1 : 0.14); bands.attr('opacity', on); words.selectAll('text').attr('opacity', on); ends.attr('opacity', (d) => (!r || d.product === r.name ? 1 : 0.25)); };
  bands.on('pointerenter pointermove click', (e, r) => {
    const px = d3.pointer(e, svg.node())[0], d = r.v[d3.minIndex(r.v, (q) => Math.abs(x(q.month) - px))], full = new Intl.DateTimeFormat('en-US', {month: 'long', timeZone: 'UTC'});
    focus(r); show(e, r.name, [r.vendor, `${full.format(day(d.month + '-01'))}: rank ${d.rank}, ${num(d.mentions)} mentions`, `Best rank: ${d3.min(runs.filter((q) => q.name === r.name), (q) => q.best)}`]);
  }).on('pointerleave', () => { focus(null); hide(); });
});

// 13 Scatter plot: mentions against visits
draw('streuung', ['produkte'], (el, all) => {
  const rows = all.filter((d) => d.mentions && d.visits), w = el.clientWidth, sm = w < 640, h = sm ? 440 : 600, L = 40, B = h - 46;
  const {svg, bind} = stage(el, w, h, 'Products by mentions in news items and visits to the product page, both axes logarithmic');
  const x = d3.scaleLog([d3.min(rows, (d) => d.mentions) * 0.88, d3.max(rows, (d) => d.mentions) * 1.15], [L + 12, w - 12]), y = d3.scaleLog([0.85, d3.max(rows, (d) => d.visits) * 1.25], [B - 8, 26]);
  for (const t of [10, 30, 100, 300, 1000, 3000, 10000]) if (t >= x.domain()[0] && t <= x.domain()[1]) { svg.append('line').attr('x1', x(t)).attr('x2', x(t)).attr('y1', 20).attr('y2', B).attr('stroke', C.soft); svg.append('text').attr('class', 'sw-t sw-t-s').attr('x', x(t)).attr('y', B + 18).attr('text-anchor', 'middle').text(num(t)); }
  for (const t of [1, 3, 10, 30, 100]) if (t <= y.domain()[1]) { svg.append('line').attr('x1', L).attr('x2', w).attr('y1', y(t)).attr('y2', y(t)).attr('stroke', C.soft); svg.append('text').attr('class', 'sw-t sw-t-s').attr('x', L - 8).attr('y', y(t)).attr('dy', '0.35em').attr('text-anchor', 'end').text(num(t)); }
  svg.append('text').attr('class', 'sw-t sw-t-s').attr('x', w).attr('y', h - 6).attr('text-anchor', 'end').text('Mentions in news items →');
  svg.append('text').attr('class', 'sw-t sw-t-s').attr('x', 0).attr('y', 11).text('↑ Visits to the product page');
  const r = sm ? 6 : 9;
  const dots = svg.append('g').selectAll('circle').data([...rows].sort((a, b) => (vendor(a.vendor) ? 1 : 0) - (vendor(b.vendor) ? 1 : 0))).join('circle').attr('cx', (d) => x(d.mentions)).attr('cy', (d) => y(d.visits)).attr('r', r).attr('fill', (d) => vendor(d.vendor) || C.bg).attr('stroke', (d) => (vendor(d.vendor) ? C.bg : C.ink)).attr('stroke-width', 1);
  W.from(el, dots, {r: W.seed('r', 0.35)}, {d: 500, delay: (d) => x(d.mentions) / w * 1200, ease: d3.easeBackOut});
  W.solid(el, svg, {layers: [{marks: dots, t: (d) => x(d.mentions) / w, fall: 460, shine: 0.55}], spread: 1300});
  bind(dots, (d) => [d.product, d.vendor, `${num(d.mentions)} mentions, ${num(d.visits)} visits`]);
  const boxes = rows.map((d) => [x(d.mentions) - r, y(d.visits) - r, x(d.mentions) + r, y(d.visits) + r]), placed = [], names = svg.append('g');
  const want = [...new Set([...[...rows].sort((a, b) => b.mentions - a.mentions).slice(0, 7), ...[...rows].sort((a, b) => b.visits - a.visits).slice(0, 9)])], fs = sm ? 11 : 13;
  for (const d of want) {
    const tw = d.product.length * fs * 0.6, cx = x(d.mentions), cy = y(d.visits);
    for (const [dx, dy, an] of [[r + 5, 0, 'start'], [-r - 5, 0, 'end'], [0, -r - 9, 'middle'], [0, r + 10, 'middle'], [r, -r - 9, 'end']]) {
      const x0 = an === 'start' ? cx + dx : an === 'end' ? cx + dx - tw : cx - tw / 2, b = [x0, cy + dy - fs / 2, x0 + tw, cy + dy + fs / 2];
      if (b[0] < L || b[2] > w || b[1] < 14) continue;
      if ([...boxes, ...placed].some((q) => q[0] < b[2] && q[2] > b[0] && q[1] < b[3] && q[3] > b[1])) continue;
      placed.push(b);
      names.append('text').datum(d).attr('class', 'sw-t').attr('pointer-events', 'none').attr('x', cx + dx).attr('y', cy + dy).attr('dy', '0.35em').attr('text-anchor', an).attr('font-size', fs).text(d.product);
      break;
    }
  }
  W.fade(el, names.selectAll('text'), (d) => x(d.mentions) / w * 1200 + 350);
});

// 14 Bubbles: glossary terms
const HINT = [['Reimplementation', 'Reimple\u00ADmentation'], ['Interferometer', 'Interfero\u00ADmeter'], ['recompilation', 'recompi\u00ADlation'], ['manufacturing', 'manufac\u00ADturing'], ['Reinforcement', 'Reinforce\u00ADment'], ['Exponential', 'Expo\u00ADnential'], ['Swinnerton', 'Swin\u00ADnerton'], ['intelligence', 'intelli\u00ADgence']];
const GLOSSARY = 'https://www.synthszr.com/en/glossary', ENTRY = {'Task Decomposition': 'task-decomposition', 'Aaronson-Ambainis Conjecture': 'aaronson-ambainis-vermutung', 'Reinforcement Learning for Calibrated Decisions': 'reinforcement-learning-for-calibrated-decisions', 'SynthID': 'synthid', 'textGrain': 'textgrain', 'Riemann Hypothesis': 'riemann-hypothese', 'Yang-Mills theory': 'yang-mills-theorie', 'Cognitive Atrophy': 'kognitive-atrophie', 'Millennium Problems': 'millennium-probleme', 'Causal Encoder-Decoder': 'causal-encoder-decoder', 'Static recompilation': 'statische-recompilation', 'Personal Agent': 'personal-agents', 'secp256k1': 'secp256k1', 'Proof Assistant': 'beweisassistent', 'Lean (Proof Assistant)': 'lean-beweisassistent', 'Hodge Conjecture': 'hodge-vermutung', 'Lean Code': 'lean-code', 'Artificial intelligence': 'kuenstliche-intelligenz', 'Q-Day': 'q-day', 'Exponential Time Hypothesis': 'exponential-time-hypothesis', 'Kakeya Conjecture': 'kakeya-vermutung', 'P-384': 'p-384', 'Birch-Swinnerton-Dyer Conjecture': 'birch-swinnerton-dyer-vermutung', 'Circular Financing': 'circular-financing', 'FP4': 'fp4', 'Navier-Stokes problem': 'navier-stokes-problem', 'Quad-Die Design': 'quad-die-aufbau', 'iOS Simulator': 'ios-simulator', 'Strictly Proper Scoring Rule': 'strictly-proper-scoring-rules', 'Next-Concept Modeling': 'next-concept-modeling', 'Canary Token': 'canary-tokens', 'Language Model': 'sprachmodell', 'Swing-by maneuver': 'swing-by-manoever', 'Context Rot': 'context-rot', 'Weights': 'gewichte', 'Quantum Galileo Interferometer': 'quantum-galileo-interferometer', 'Compute': 'compute', '2-nanometer manufacturing': '2-nanometer-fertigung', 'Clean-Room Reimplementation': 'clean-room-reimplementation', 'Ablation Study': 'ablationsstudie', 'LibGen': 'libgen', 'Pretraining Loss': 'pretraining-loss', 'Leak': 'leak', 'Schelling Point': 'schelling-point', 'Abliteration': 'abliteration', 'Manhattan Project': 'manhattan-project', 'Symbolic World Model': 'symbolisches-weltmodell', 'System-One Model': 'system-one-modell'};
const THEME = {'Math and cryptography': C.p, 'AI and models': C.g, 'Everything else': C.b};
draw('begriffe', ['lexikon'], (el, rows) => {
  const w = el.clientWidth, sm = w < 640, h = sm ? w * 1.6 : Math.min(760, w * 0.62);
  const {svg, scene, bind, paint} = stage(el, w, h, 'Most-read glossary terms, bubble size by visits');
  W.legend(el, Object.entries(THEME));
  const nodes = rows.map((d, i) => ({d, r: Math.sqrt(d.visits), x: w / 2 + Math.cos(i * 2.4) * i * 9, y: h / 2 + Math.sin(i * 2.4) * i * 6}));
  const k = Math.sqrt((w * h * (sm ? 0.6 : 0.56)) / d3.sum(nodes, (n) => Math.PI * n.r * n.r)); nodes.forEach((n) => { n.r *= k; });
  const box = () => nodes.forEach((n) => { n.x = Math.max(n.r + 1, Math.min(w - n.r - 1, n.x)); n.y = Math.max(n.r + 1, Math.min(h - n.r - 1, n.y)); });
  const cx = {'AI and models': 0.36, 'Math and cryptography': 0.72, 'Everything else': 0.6}, cy = {'AI and models': 0.5, 'Math and cryptography': 0.42, 'Everything else': 0.88};
  const sim = d3.forceSimulation(nodes).force('x', d3.forceX((n) => w * (sm ? 0.5 : cx[n.d.topic])).strength(0.05)).force('y', d3.forceY((n) => h * (sm ? {0.36: 0.3, 0.72: 0.74, 0.6: 0.95}[cx[n.d.topic]] : cy[n.d.topic])).strength(0.06)).force('c', d3.forceCollide((n) => n.r + 1.5).iterations(4)).stop();
  for (let i = 0; i < 320; i += 1) { sim.tick(); box(); }
  const g = svg.selectAll('.n').data(nodes).join('g').attr('transform', (n) => `translate(${n.x},${n.y})`);
  g.append('circle').attr('r', (n) => n.r).attr('fill', (n) => paint(THEME[n.d.topic], 'orb'));
  g.each(function (n) {
    let best = null;
    const name = HINT.reduce((t, [a, b]) => t.replace(a, b), n.d.term);
    for (let fs = Math.min(64, n.r * 0.6); fs >= (sm ? 9 : 10); fs -= 0.5) {
      const ls = W.wrapH(name, Math.max(4, Math.floor(1.7 * n.r / (fs * 0.6)))), all = ls.length + (n.r > 34 ? 1.1 : 0);
      const half = all * fs * 0.54, wide = d3.max(ls, (l) => l.length) * fs * 0.6 / 2;
      if (Math.hypot(half * 0.8, wide) < n.r * 0.95) { best = {fs, ls}; break; }
    }
    if (!best) return;
    best.fs = Math.max(sm ? 9 : 10, best.fs * 0.89);
    const col = W.on(THEME[n.d.topic]), extra = n.r > 34 ? 1.1 : 0, t = d3.select(this), top = -((best.ls.length + extra - 1) / 2) * best.fs * 1.05;
    best.ls.forEach((l, i) => t.append('text').attr('class', 'sw-t').attr('text-anchor', 'middle').attr('dy', '0.35em').attr('fill', col).attr('font-size', best.fs).attr('y', top + i * best.fs * 1.05).text(l));
    if (extra) t.append('text').attr('class', 'sw-t').attr('text-anchor', 'middle').attr('dy', '0.35em').attr('fill', col).attr('font-size', best.fs * 0.9).attr('y', top + (best.ls.length + 0.1) * best.fs * 1.05).text(num(n.d.visits));
  });
  W.from(el, g, {transform: (n) => `translate(${n.x},${n.y}) scale(0.001)`}, {d: 800, delay: (n, i) => i * 38, ease: d3.easeBackOut});
  W.solid(el, svg, {layers: [{marks: g.select('circle'), t: (n, i) => i / nodes.length, fall: 420, grow: 1, tall: 0.62, shine: 0.6}], spread: 1500, rise: 850});
  // Every bubble is a link to its entry. On touch screens the first tap shows the details, the second one opens it
  let touch = false, armed = null;
  const doors = scene.append('div').attr('class', 'sw-links').selectAll('a').data(nodes).join('a').attr('href', (n) => (ENTRY[n.d.term] ? `${GLOSSARY}/${ENTRY[n.d.term]}` : GLOSSARY)).attr('target', '_blank').attr('rel', 'noopener')
    .attr('aria-label', (n) => `Read ${n.d.term} in the Synthszr glossary`).style('left', (n) => 100 * (n.x - n.r) / w + '%').style('top', (n) => 100 * (n.y - n.r) / h + '%').style('width', (n) => 200 * n.r / w + '%').style('height', (n) => 200 * n.r / h + '%');
  bind(doors, (n) => [n.d.term, `${num(n.d.visits)} visits`, n.d.topic, touch ? 'Tap again to read the entry on Synthszr →' : 'Click to read the entry on Synthszr →']);
  doors.on('pointerdown', (e) => { touch = e.pointerType === 'touch'; }).on('click.open', (e, n) => { if (touch && armed !== n) e.preventDefault(); armed = n; });
});

// 15 Waffle: a hundred visits by country
const LAND = {Germany: C.g, 'Austria and Switzerland': C.b, USA: C.p, India: C.ink, 'Other countries': null};
draw('waffel', ['laender'], (el, rows) => {
  const g = (d) => (['Austria', 'Switzerland'].includes(d.country) ? 'Austria and Switzerland' : LAND[d.country] ? d.country : 'Other countries');
  const sums = d3.rollup(rows, (v) => d3.sum(v, (d) => d.visitors), g), list = Object.keys(LAND).map((k) => ({country: k, visitors: sums.get(k)}));
  const w = Math.min(el.clientWidth, 560), c = w / 10, {svg, bind, dither, paint} = stage(el, w, w, 'A hundred squares: visits by country');
  W.legend(el, list.map((d) => [d.country, LAND[d.country]]));
  const tiles = svg.selectAll('rect.c').data(W.seats(list, 'country', 'visitors')).join('rect').attr('class', 'c').attr('x', (s, i) => (i % 10) * c).attr('y', (s, i) => Math.floor(i / 10) * c).attr('width', c - 3).attr('height', c - 3).attr('fill', (s) => paint(LAND[s.d.country], 'slant', [0, 0, w, w]) || dither);
  W.from(el, tiles, {x: (s, i) => (i % 10 + 0.42) * c, y: (s, i) => (Math.floor(i / 10) + 0.42) * c, width: W.seed('width', 0.16), height: W.seed('height', 0.16)}, {d: 400, delay: (s, i) => i * 15, ease: d3.easeBackOut});
  W.solid(el, svg, {layers: [{marks: tiles, h: 38, t: (s, i) => (i % 10 + Math.floor(i / 10)) / 18, fall: 220}], spread: 1100});
  bind(tiles, (s) => [s.d.country, `${s.n} of 100 visits`, `${num(s.d.visitors)} visits`]);
});

// 16 Reading clock: 24 hours, seven rings. Thickness carries the value, so every mark keeps the full neon tone
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
draw('uhr', ['leseuhr'], (el, rows) => {
  const s = Math.min(el.clientWidth, 560), R = s / 2 - 26, r0 = R * 0.3, rw = (R - r0) / 7, gap = s < 420 ? 2 : 3;
  const {svg, bind, paint} = stage(el, s, s, 'Page views by hour and weekday: every ring a day, Monday innermost, Sunday outermost, thicker segments mean more views');
  const g = svg.append('g').attr('transform', `translate(${s / 2},${s / 2})`), t = d3.scaleLinear([0, d3.max(rows, (d) => d.views)], [0, rw - gap]);
  const arc = (d, thick) => { const r = r0 + (d.weekday - 1) * rw; return d3.arc()({innerRadius: r, outerRadius: r + thick, startAngle: d.hour / 24 * TAU, endAngle: (d.hour + 1) / 24 * TAU, padAngle: 0.012, padRadius: R}); };
  g.selectAll('circle').data(d3.range(7)).join('circle').attr('r', (k) => r0 + k * rw).attr('fill', 'none').attr('stroke', C.line).attr('stroke-width', 0.75);
  const beats = g.append('g').selectAll('path').data(rows).join('path').attr('d', (d) => arc(d, t(d.views))).attr('fill', paint(C.p, 'ring', [r0, R]));
  W.solid(el, svg, {layers: [{marks: beats, h: (d) => 6 + 130 * d.views / d3.max(rows, (q) => q.views), t: (d) => d.hour / 24}], tilt: 60, spin: [-130, -24], spread: 1500});
  W.along(el, beats, 'd', (d, u) => arc(d, t(d.views) * u), {d: 600, delay: (d) => d.hour * 65 + d.weekday * 25});
  bind(g.append('g').selectAll('path').data(rows).join('path').attr('d', (d) => arc(d, rw)).attr('fill', 'transparent'), (d) => {
    const [from, to] = [W.clock(d.hour), W.clock(d.hour + 1)], half = from.slice(-4) === to.slice(-4);
    return [`${DAYS[d.weekday - 1]}, ${half ? from.slice(0, -5) : from} to ${to}`, `${num(d.views)} page views`];
  });
  d3.range(0, 24, 3).forEach((k) => { const a = k / 24 * TAU - Math.PI / 2; g.append('text').attr('class', 'sw-t').attr('font-size', 13).attr('text-anchor', 'middle').attr('dy', '0.35em').attr('x', Math.cos(a) * (R + 14)).attr('y', Math.sin(a) * (R + 14)).text(k % 12 ? k % 12 : W.clock(k)); });
  const best = d3.greatest(d3.rollups(rows, (v) => d3.sum(v, (d) => d.views), (d) => d.hour), (q) => q[1])[0];
  g.append('text').attr('class', 'sw-t').attr('text-anchor', 'middle').attr('y', -4).attr('font-size', r0 * 0.36).text(W.clock(best));
  g.append('text').attr('class', 'sw-t sw-t-s').attr('text-anchor', 'middle').attr('y', r0 * 0.28).text('busiest hour');
});

// 17 Flow: from origin to section
const ZIEL = {Issues: C.g, Glossary: C.p, 'Charts and companies': C.b, 'Subscribe and service': null};
draw('fluss', ['herkunft'], (el, all) => {
  const w = el.clientWidth, sm = w < 640, h = sm ? 600 : 520, gap = sm ? 16 : 18, nw = 10, lx = sm ? 108 : 236, rx = w - (sm ? 98 : 200);
  const {svg, bind, dither, paint} = stage(el, w, h, 'Visits from their origin to the section read');
  const minor = new Set(['Other search engines', 'Microsoft Teams', 'AI assistants', 'Other sites']);
  const rows = all.map((d) => ({...d}));
  const S1 = d3.rollups(rows, (v) => d3.sum(v, (d) => d.visits), (d) => d.from).sort((a, b) => b[1] - a[1]), S2 = Object.keys(ZIEL).map((k) => [k, d3.sum(rows.filter((d) => d.to === k), (d) => d.visits)]);
  const total = d3.sum(S1, (d) => d[1]), g1 = sm ? 34 : 20, k = Math.min((h - g1 * (S1.length - 1) - 30) / total, (h - gap * 3) / total);
  const place = (list, gp) => { const m = new Map(); const used = d3.sum(list, (d) => d[1] * k) + gp * (list.length - 1); let y = Math.max(8, (h - used) / 2); for (const [n, v] of list) { m.set(n, {y, h: Math.max(1.5, v * k), at: y, v}); y += v * k + gp; } return m; };
  const A = place(S1, g1), B = place(S2, sm ? 34 : 46), o1 = S1.map((d) => d[0]), o2 = S2.map((d) => d[0]);
  const flow = rows.sort((a, b) => o1.indexOf(a.from) - o1.indexOf(b.from) || o2.indexOf(a.to) - o2.indexOf(b.to)).map((d) => { const a = A.get(d.from), t = d.visits * k, y0 = a.at; a.at += t; return {d, t, y0}; });
  [...flow].sort((a, b) => o2.indexOf(a.d.to) - o2.indexOf(b.d.to) || o1.indexOf(a.d.from) - o1.indexOf(b.d.from)).forEach((f) => { const b = B.get(f.d.to); f.y1 = b.at; b.at += f.t; });
  const mx = (lx + nw + rx) / 2, path = (f) => `M${lx + nw},${f.y0}C${mx},${f.y0} ${mx},${f.y1} ${rx},${f.y1}V${f.y1 + Math.max(1.4, f.t)}C${mx},${f.y1 + Math.max(1.4, f.t)} ${mx},${f.y0 + Math.max(1.4, f.t)} ${lx + nw},${f.y0 + Math.max(1.4, f.t)}Z`;
  const streams = svg.append('g'), goals = svg.append('g');
  bind(streams.selectAll('path').data(flow).join('path').attr('d', path).attr('fill', (f) => paint(ZIEL[f.d.to], 'across', [lx, 0, rx, 0]) || dither).attr('stroke', C.bg).attr('stroke-width', (f) => (f.t > 6 ? 0.6 : 0)), (f) => [`${f.d.from} → ${f.d.to}`, `${num(f.d.visits)} visits`]);
  const lab = (m, left) => m.forEach((n, name) => {
    const at = left ? svg : goals;
    at.append('rect').attr('x', left ? lx : rx).attr('y', n.y).attr('width', nw).attr('height', n.h).attr('fill', C.ink);
    const fs = sm ? 11 : minor.has(name) ? 13 : 15, ls = wrap(name, left ? (sm ? 13 : 24) : (sm ? 11 : 16), 2), big = !minor.has(name), t = at.append('text').attr('class', 'sw-t').attr('text-anchor', left ? 'end' : 'start').attr('font-size', fs).attr('y', n.y + n.h / 2 - (big ? (ls.length - 1 + 1) / 2 * fs * 1.15 : (ls.length - 1) / 2 * fs * 1.1));
    const tx = left ? lx - 8 : rx + nw + 8;
    ls.forEach((l, i) => t.append('tspan').attr('x', tx).attr('dy', i ? fs * 1.12 : fs * 0.35).text(l + (!big && i === ls.length - 1 && !sm ? ` ${num(n.v)}` : '')));
    if (big) t.append('tspan').attr('x', tx).attr('dy', fs * 1.15).text(num(n.v));
  });
  lab(A, true); lab(B, false);
  W.wipe(el, svg, streams, [lx + nw, rx - lx - nw, h], {d: 1700});
  W.solid(el, svg, {layers: [{marks: streams.selectAll('path'), strip: true, seg: 18, h: (f) => 10 + 90 * Math.sqrt(f.d.visits / d3.max(all, (d) => d.visits)), flow: (px) => 0.1 + 0.8 * (px - lx) / (rx - lx)}, {marks: svg.selectAll(':scope > rect, :scope > g > rect'), h: 104, t: (d, i, n) => (i < S1.length ? 0 : 0.9)}], spin: [-32, -14], spread: 1500});
  W.fade(el, goals.selectAll('text'), 1300);
});

// 18 Funnel: nested squares, area by count
draw('trichter', ['trichter'], (el, rows) => {
  const w = el.clientWidth, sm = w < 640, s = sm ? w : Math.min(w * 0.6, 640), tx = sm ? 0 : s + 40, h = sm ? s + rows.length * 58 + 20 : s;
  const {svg, bind, dither, paint} = stage(el, w, h, 'From the collected article to the issue: areas by count');
  const fills = [dither, C.b, C.p, C.g, C.ink], max = rows[0].count, side = (d) => Math.max(3, Math.sqrt(d.count / max) * s);
  const boxes = svg.append('g').selectAll('rect').data(rows).join('rect').attr('x', 0).attr('y', (d) => s - side(d)).attr('width', side).attr('height', side).attr('fill', (d, i) => paint(fills[i])).attr('stroke', C.bg).attr('stroke-width', (d, i) => (i ? 1.5 : 0));
  W.from(el, boxes, {y: s, width: 0, height: 0}, {d: 900, delay: (d, i) => i * 300});
  W.solid(el, svg, {layers: [{marks: boxes, h: (d, i) => 30 + i * 44, t: (d, i) => i / rows.length}], spin: [-44, -20], spread: 1300, rise: 800});
  bind(boxes, (d) => [d.stage, num(d.count)]);
  rows.forEach((d, i) => {
    const fs = sm ? 23 : Math.min(64, w * 0.0445), cap = fs * 0.7, y = sm ? s + 24 + i * 58 : i * ((s - cap - 30) / (rows.length - 1));
    const row = svg.append('g');
    row.append('rect').attr('x', tx).attr('y', y + cap / 2 - 11).attr('width', 22).attr('height', 22).attr('fill', fills[i]).attr('stroke', i ? 'none' : C.ink).attr('stroke-width', 0.75);
    W.count(el, row.append('text').attr('class', 'sw-t').attr('x', tx + 34).attr('y', y + cap).attr('font-size', fs).text(num(d.count)), d.count, num, {d: 900, delay: i * 300});
    row.append('text').attr('class', 'sw-t').attr('x', tx + 34).attr('y', y + cap + (sm ? 18 : 26)).attr('font-size', sm ? 12 : 14).text(d.stage);
    W.fade(el, row, i * 300);
  });
});

// 19 Sources: type size by number of links
draw('quellen', ['quellen'], (el, rows) => {
  const w = el.clientWidth, size = d3.scaleLinear([0, rows[0].links], [w < 640 ? 9 : 10, w < 640 ? 36 : Math.min(100, w * 0.0757)]);
  const kids = rows.slice(0, w < 640 ? 14 : 22).map((d, i) => {
    const li = document.createElement('li'); li.style.fontSize = size(d.links) + 'px';
    const a = document.createElement('span'); a.textContent = d.domain;
    const b = document.createElement('span'); b.className = 'sw-sup'; b.textContent = num(d.links); b.dataset.source = 'quellen'; b.dataset.field = 'links'; b.dataset.row = i;
    if (i < 3) { a.style.background = ['var(--tone-g)', 'var(--tone-b)', 'var(--tone-p)'][i]; a.style.color = C.bg; }
    li.append(a, b); li.title = `${num(d.links)} links in ${num(d.issues)} issues`;
    return li;
  });
  el.replaceChildren(...kids);
  W.cascade(el, kids, 55);
});
