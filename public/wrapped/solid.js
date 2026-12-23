// 3D build-up. Every chart is drawn finished as SVG. For its entrance the marks become lit solids on the tilted chart.
// The camera then swings to the front, the solids go flat and the SVG takes over. Without WebGL 2 the flat entrance in lib.js plays.
// Everything that tilts is drawn here with one camera. The SVG itself never moves: it waits unseen in its final place, labels come in there
// shortly before the end. From MELT on, when hardly a pixel moves any more, the 3D picture melts into the finished 2D one, then the marks take its
// place in one frame. A browser may place a CSS-tilted SVG differently from the solids, so nothing is tilted by CSS
const {C} = W, UP = 96, LAND = 1300, SOFT = 0.76, MELT = 0.92;
const VERT = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in vec2 u; layout(location=3) in vec4 c;
uniform mat4 M; uniform float T, D, K, grow, fall; out vec2 U; out vec3 N; out float E;
void main() {
  E = clamp((T - c.w) / D, 0.0, 1.0);
  float q = E - 1.0, back = 1.0 + 2.3 * q * q * q + 1.3 * q * q, ease = 1.0 + q * q * q;
  vec2 at = c.xy + (p.xy - c.xy) * mix(1.0, back, grow);
  gl_Position = M * vec4(at, (p.z * c.z * back + (1.0 - ease) * fall) * K, 1.0);
  U = u; N = n;
}`;
const FRAG = `#version 300 es
precision highp float; in vec2 U; in vec3 N; in float E; uniform sampler2D X; uniform float G, A, shine; uniform mat3 R; out vec4 O;
void main() {
  vec4 t = texture(X, U);
  if (E <= 0.0 || t.a < 0.05) discard;
  vec3 L = normalize(vec3(-0.45, -0.5, 0.9)), m = normalize(R * N);
  float s = clamp(0.17 + 0.83 * max(dot(m, L), 0.0) / L.z, 0.0, 1.12), h = shine * pow(max(dot(m, normalize(L + vec3(0.0, 0.5, 0.86))), 0.0), 44.0);
  O = vec4(t.rgb * mix(1.0, s, G) + h * G * t.a, t.a) * A;
}`;

// One WebGL context for the whole page: it renders a chart and the result is copied to a canvas over that chart
let ctx;
const wide = () => window.matchMedia('(color-gamut: p3)').matches;
W.can3d = () => {
  if (ctx !== undefined) return !!ctx;
  ctx = null;
  try {
    const cv = document.createElement('canvas'), gl = cv.getContext('webgl2', {alpha: true, antialias: true, failIfMajorPerformanceCaveat: true});
    if (!gl) return false;
    const prog = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(prog, s); }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
    gl.useProgram(prog);
    const at = {};
    for (const k of ['M', 'R', 'T', 'D', 'K', 'G', 'A', 'grow', 'fall', 'shine']) at[k] = gl.getUniformLocation(prog, k);
    if (wide() && 'drawingBufferColorSpace' in gl) { gl.drawingBufferColorSpace = 'display-p3'; gl.unpackColorSpace = 'display-p3'; }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.enable(gl.SCISSOR_TEST);
    cv.addEventListener('webglcontextlost', () => { ctx = null; });
    ctx = {cv, gl, at, fine: gl.getExtension('EXT_texture_filter_anisotropic')};
  } catch { ctx = null; }
  return !!ctx;
};
const live = new Set();
const loop = (now) => { for (const j of live) if (!j.frame(now)) live.delete(j); if (live.size) requestAnimationFrame(loop); };
const play = (job) => { if (!live.size) requestAnimationFrame(loop); live.add(job); };

// Geometry. A vertex: position, normal, place in the picture, center of its mark, height and delay
const mesh = () => ({v: [], i: [], n: 0});
const put = (m, x, y, z, nx, ny, nz, u, v, c) => { m.v.push(x, y, z, nx, ny, nz, u, v, c[0], c[1], c[2], c[3]); m.n += 1; return m.n - 1; };
const area = (p) => { let s = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i, i += 1) s += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return s / 2; };
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
// Triangles of a polygon, cut ear by ear. ids point into pts
const ears = (pts, ids) => {
  const l = [...ids], out = []; let i = 0, idle = 0;
  while (l.length > 3 && idle <= l.length) {
    const n = l.length, a = l[(i + n - 1) % n], b = l[i % n], c = l[(i + 1) % n], A = pts[a], B = pts[b], D = pts[c];
    const ear = cross(A, B, D) > 0 && !l.some((k) => { const q = pts[k]; return k !== a && k !== b && k !== c && !(q[0] === A[0] && q[1] === A[1]) && !(q[0] === D[0] && q[1] === D[1]) && cross(A, B, q) >= 0 && cross(B, D, q) >= 0 && cross(D, A, q) >= 0; });
    if (ear) { out.push(a, b, c); l.splice(i % n, 1); idle = 0; } else { i += 1; idle += 1; }
    i %= l.length;
  }
  if (l.length === 3) out.push(...l);
  return out;
};
// An SVG path as polygons
const trace = (d, seg = 10) => {
  const tok = d.match(/[MLHVCQAZ]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [], out = [];
  let i = 0, cmd = '', cur = null, x = 0, y = 0;
  const n = () => Number(tok[i++]), to = (a, b) => { cur.push([a, b]); x = a; y = b; };
  while (i < tok.length) {
    if (/^[A-Z]/.test(tok[i])) { cmd = tok[i]; i += 1; if (cmd === 'Z') continue; }
    if (cmd === 'M') { x = n(); y = n(); cur = [[x, y]]; out.push(cur); cmd = 'L'; } else if (cmd === 'L') to(n(), n()); else if (cmd === 'H') to(n(), y); else if (cmd === 'V') to(x, n());
    else if (cmd === 'C') { const [a, b, c, e, f, g] = [n(), n(), n(), n(), n(), n()], p = x, q = y; for (let k = 1; k <= seg; k += 1) { const t = k / seg, s = 1 - t; to(s * s * s * p + 3 * s * s * t * a + 3 * s * t * t * c + t * t * t * f, s * s * s * q + 3 * s * s * t * b + 3 * s * t * t * e + t * t * t * g); } }
    else if (cmd === 'Q') { const [a, b, c, e] = [n(), n(), n(), n()], p = x, q = y; for (let k = 1; k <= seg; k += 1) { const t = k / seg, s = 1 - t; to(s * s * p + 2 * s * t * a + t * t * c, s * s * q + 2 * s * t * b + t * t * e); } }
    else if (cmd === 'A') {
      const r = n(); n(); n(); const big = n(), sweep = n(), a = n(), b = n(), dx = (x - a) / 2, dy = (y - b) / 2, l = dx * dx + dy * dy, p = x, q = y;
      const f = (big === sweep ? -1 : 1) * Math.sqrt(Math.max(0, r * r / l - 1)), cx = (p + a) / 2 + f * dy, cy = (q + b) / 2 - f * dx, t0 = Math.atan2(q - cy, p - cx);
      let t1 = Math.atan2(b - cy, a - cx) - t0; if (sweep && t1 < 0) t1 += 2 * Math.PI; if (!sweep && t1 > 0) t1 -= 2 * Math.PI;
      const k = Math.max(2, Math.ceil(Math.abs(t1) * Math.sqrt(r) / 1.6)); for (let j = 1; j <= k; j += 1) to(j === k ? a : cx + r * Math.cos(t0 + t1 * j / k), j === k ? b : cy + r * Math.sin(t0 + t1 * j / k));
    } else i += 1;
  }
  return out;
};
const tidy = (p) => { const q = p.filter((a, i) => { const b = p[(i + p.length - 1) % p.length]; return Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.02; }); return area(q) < 0 ? q.reverse() : q; };
// Pulls outlines up to a body. rings: outer outline first, then holes. of(x, y): center, height, delay. uv(x, y, side): place in the picture
const extrude = (m, rings, tris, of, uv, back, inset = 1.2) => {
  const pts = rings.flat(), top = pts.map(([x, y]) => put(m, x, y, 1, 0, 0, 1, ...uv(x, y, false), of(x, y)));
  for (const k of tris) m.i.push(top[k]);
  if (back) { const low = pts.map(([x, y]) => put(m, x, y, 0, 0, 0, -1, ...uv(x, y, true), of(x, y))); for (const k of tris) m.i.push(low[k]); }
  for (const r of rings) {
    const n = r.length, nm = r.map((a, i) => { const b = r[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l, (a[0] - b[0]) / l]; });
    const soft = (p, q) => { if (p[0] * q[0] + p[1] * q[1] < 0.72) return q; const l = Math.hypot(p[0] + q[0], p[1] + q[1]); return [(p[0] + q[0]) / l, (p[1] + q[1]) / l]; };
    for (let i = 0; i < n; i += 1) {
      const a = r[i], b = r[(i + 1) % n], e = nm[i], na = soft(nm[(i + n - 1) % n], e), nb = soft(nm[(i + 1) % n], e), ids = [];
      for (const [q, k] of [[a, na], [b, nb]]) for (const z of [0, 1]) ids.push(put(m, q[0], q[1], z, k[0], k[1], 0, ...uv(q[0] - e[0] * inset, q[1] - e[1] * inset, true), of(q[0], q[1])));
      m.i.push(ids[0], ids[1], ids[2], ids[2], ids[1], ids[3]);
    }
  }
};
const ball = (m, x, y, r, t, uv, tall) => {
  const J = r < 4 ? 4 : r < 14 ? 7 : r < 60 ? 12 : 20, I = J * 2, base = m.n;
  for (let j = 0; j <= J; j += 1) for (let i = 0; i <= I; i += 1) {
    const a = j / J * Math.PI, b = i / I * 2 * Math.PI, nx = Math.sin(a) * Math.cos(b), ny = Math.sin(a) * Math.sin(b);
    put(m, x + r * nx, y + r * ny, 1 + Math.cos(a), nx, ny, Math.cos(a), ...uv(x + 0.96 * r * nx, y + 0.96 * r * ny), [x, y, r * tall, t]);
  }
  for (let j = 0; j < J; j += 1) for (let i = 0; i < I; i += 1) { const a = base + j * (I + 1) + i, b = a + I + 1; m.i.push(a, b, a + 1, a + 1, b, b + 1); }
};
// Where an element sits in its chart
const spot = (node, svg, known) => {
  if (node === svg) return new DOMMatrix();
  if (!known.has(node)) { const t = node.transform?.baseVal?.consolidate()?.matrix; known.set(node, spot(node.parentNode, svg, known).multiply(t ? new DOMMatrix([t.a, t.b, t.c, t.d, t.e, t.f]) : new DOMMatrix())); }
  return known.get(node);
};
const shape = (layer, svg, w, h, size) => {
  const m = mesh(), known = new Map(), uv = (x, y) => [x / w, y / h], {spread} = layer;
  layer.marks.each(function (d, i) {
    const A = spot(this, svg, known), num = (k) => Number(this.getAttribute(k)) || 0, at = (x, y) => [A.a * x + A.c * y + A.e, A.b * x + A.d * y + A.f];
    const late = (layer.t ? layer.t(d, i) : 0) * spread, high = (typeof layer.h === 'function' ? layer.h(d, i) : layer.h || 40) * size, tag = this.tagName;
    if (tag === 'circle') { const [x, y] = at(num('cx'), num('cy')); if (num('r') > 0) ball(m, x, y, num('r') * Math.hypot(A.a, A.b), late, uv, layer.tall ?? 1); return; }
    let rings;
    if (tag === 'rect') { const [x, y, a, b] = ['x', 'y', 'width', 'height'].map(num); if (a <= 0 || b <= 0) return; rings = [[[x, y], [x + a, y], [x + a, y + b], [x, y + b]]]; }
    else if (tag === 'line') { const [a, b, c, e] = ['x1', 'y1', 'x2', 'y2'].map(num), l = Math.hypot(c - a, e - b); if (l < 0.3) return; const k = layer.thick / 2 / l, p = (e - b) * k, q = (a - c) * k; rings = [[[a - p, b - q], [c - p, e - q], [c + p, e + q], [a + p, b + q]]]; }
    else rings = trace(this.getAttribute('d'), layer.seg);
    for (let r of rings) {
      r = r.map(([x, y]) => at(x, y)); let tris;
      if (layer.strip) { const n = r.length; tris = []; for (let k = 0; k < n / 2 - 1; k += 1) tris.push(k, k + 1, n - 2 - k, k, n - 2 - k, n - 1 - k); } else { r = tidy(r); if (r.length < 3) continue; tris = ears(r, r.map((_, k) => k)); }
      const cx = d3.mean(r, (p) => p[0]), cy = d3.mean(r, (p) => p[1]);
      extrude(m, [r], tris, (x, y) => [cx, cy, layer.hx ? layer.hx(x, y, d, i) * size : high, layer.flow ? late + layer.flow(x, y) * spread : late], uv, false, layer.inset);
    }
  });
  return m;
};
// The marks of a layer as a picture: the surface of the solids is the finished chart itself
const picture = (layer, svg, w, h, q) => new Promise((ok, no) => {
  const css = getComputedStyle(svg), ser = new XMLSerializer(), open = new Map(), nodes = (layer.skin || layer.marks).nodes();
  const wrap = (p) => { if (p === svg) return ''; if (!open.has(p)) open.set(p, wrap(p.parentNode) + '<g' + ['transform', 'fill', 'stroke', 'stroke-width'].filter((k) => p.hasAttribute(k)).map((k) => ` ${k}="${p.getAttribute(k)}"`).join('') + '>'); return open.get(p); };
  const body = nodes.map((n) => { const c = n.cloneNode(true); c.removeAttribute('class'); c.querySelectorAll('text').forEach((t) => t.remove()); const o = wrap(n.parentNode); return o + ser.serializeToString(c) + '</g>'.repeat(o.split('<g').length - 1); }).join('');
  const text = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w * q)}" height="${Math.round(h * q)}" viewBox="0 0 ${w} ${h}" fill="#FFFFFF">${ser.serializeToString(svg.querySelector('defs'))}${body}</svg>`;
  const im = new Image();
  im.onload = () => ok(im); im.onerror = no;
  im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text.replace(/var\((--[\w-]+)(?:, ?([^()]+))?\)/g, (a, k, f) => css.getPropertyValue(k).trim() || f));
});
// Pictures take the way over a 2D canvas: Safari ignores the P3 setting for a texture that comes straight from an SVG image
let sheet;
const texture = (source) => {
  const {gl, fine} = ctx, t = gl.createTexture();
  if (source instanceof HTMLImageElement) {
    sheet = sheet || document.createElement('canvas'); sheet.width = source.naturalWidth; sheet.height = source.naturalHeight;
    sheet.getContext('2d', wide() ? {colorSpace: 'display-p3'} : undefined).drawImage(source, 0, 0);
  }
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source instanceof HTMLImageElement ? sheet : source);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (fine) gl.texParameterf(gl.TEXTURE_2D, fine.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  return t;
};
const load = (m) => {
  const {gl} = ctx, vao = gl.createVertexArray(), a = gl.createBuffer(), b = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, a); gl.bufferData(gl.ARRAY_BUFFER, m.v instanceof Float32Array ? m.v : new Float32Array(m.v), gl.STATIC_DRAW);
  [[3, 0], [3, 12], [2, 24], [4, 32]].forEach(([n, off], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 48, off); });
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.i instanceof Uint32Array ? m.i : new Uint32Array(m.i), gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return {vao, n: m.i.length, drop: () => { gl.deleteVertexArray(vao); gl.deleteBuffer(a); gl.deleteBuffer(b); }};
};
// A canvas over a chart and the way from the shared context to it
const screen = (w, h, q) => {
  const cv = document.createElement('canvas'); cv.className = 'sw-gl'; cv.width = Math.round(w * q); cv.height = Math.round(h * q); cv.style.width = w + 'px'; cv.style.height = h + 'px'; cv.setAttribute('aria-hidden', 'true');
  const to = cv.getContext('2d', wide() ? {colorSpace: 'display-p3'} : undefined);
  return {cv,
    clear: () => { const {gl, cv: g} = ctx; if (g.width < cv.width || g.height < cv.height) { g.width = Math.max(g.width, cv.width); g.height = Math.max(g.height, cv.height); } gl.viewport(0, 0, cv.width, cv.height); gl.scissor(0, 0, cv.width, cv.height); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); },
    // a: share of the flat picture, which sits at the bottom of the canvas. Both add up to one, so nothing gets darker on the way
    show: (flat, a = 0) => {
      to.clearRect(0, 0, cv.width, cv.height); to.globalAlpha = 1 - a;
      if (a < 1) to.drawImage(ctx.cv, 0, ctx.cv.height - cv.height, cv.width, cv.height, 0, 0, cv.width, cv.height);
      if (a > 0) { to.globalAlpha = a; to.globalCompositeOperation = 'lighter'; to.drawImage(flat, 0, cv.height - flat.height); to.globalCompositeOperation = 'source-over'; }
      to.globalAlpha = 1;
    }};
};
// From CSS pixels, y down and z towards the reader, to clip space
const clip = (w, h, up) => { const m = new DOMMatrix(), z = 3 * Math.max(w, h); m.m11 = 2 / w; m.m41 = -1; m.m22 = -2 / h; m.m42 = 1 - 2 * up / h; m.m33 = -1 / z; return m; };
const lens = (k) => { const m = new DOMMatrix(); m.m34 = -k; return m; };
const UNIT = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
// Sorts the shapes of a chart. drawn: marks and floor, shown by the 3D picture. floor: guides and axes among the marks. late: on top of them, comes in with the labels.
// Shapes in a group that is still faded out belong to a label and stay as they are
const sort = (svg, layers) => {
  const own = layers.flatMap((l) => [...l.marks.nodes(), ...(l.skin ? l.skin.nodes() : [])]), all = [...svg.querySelectorAll('path, rect, circle, line')].filter((n) => !n.closest('defs, clipPath'));
  const marks = new Set(all.filter((n) => own.some((o) => o.contains(n)))), last = all.findLastIndex((n) => marks.has(n));
  const unseen = (n) => { for (let p = n; p !== svg; p = p.parentNode) if (p.getAttribute('opacity') === '0' || p.getAttribute('visibility') === 'hidden') return true; return false; };
  const rest = all.filter((n) => !marks.has(n) && !unseen(n)), floor = rest.filter((n) => all.indexOf(n) < last), under = new Set(floor);
  return {floor, late: rest.filter((n) => !under.has(n)), drawn: all.filter((n) => marks.has(n) || under.has(n))};
};

// Puts a chart on whole CSS pixels of the page. Safari rounds the place of an SVG to those, but a canvas to the finer pixels of the display,
// so the two would sit up to one display pixel apart
const align = (svg) => {
  const {style} = svg.parentNode; style.left = ''; style.top = '';
  const r = svg.getBoundingClientRect(), off = (v) => (Math.round(v) - v).toFixed(4) + 'px';
  style.left = off(r.left + window.scrollX); style.top = off(r.top + window.scrollY);
};

// layers: {marks, skin, h, hx, t, flow, strip, seg, thick, fall, grow}. t and flow run from 0 to 1 and are spread over the build-up
W.solid = (el, svgSel, {layers, tilt = 56, spin = [-34, -16], spread = 1000, rise = 750}) => {
  const s = W.entry(el);
  if (!s?.solid) return;
  const svg = svgSel.node(), w = Number(svg.getAttribute('width')), h = Number(svg.getAttribute('height')), high = h > w * 1.15;
  const [a0, a1] = spin.map((v) => v * (high ? 0.45 : 1)), t0 = tilt * (high ? 0.8 : 1), far = 1.5 * Math.max(w, h), hold = spread + rise + 150, size = Math.max(0.55, Math.min(1, w / 900));
  const cam = (t, a, k, z) => new DOMMatrix().translate(w / 2, h / 2).multiply(lens(k / far)).rotateAxisAngle(1, 0, 0, t).rotateAxisAngle(0, 0, 1, a).scale(z).translate(-w / 2, -h / 2);
  const fit = (a) => { const m = cam(t0, a, 1, 1), p = [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => { const q = m.transformPoint(new DOMPoint(x, y)); return [q.x / q.w, q.y / q.w]; }), [x0, x1] = d3.extent(p, (q) => q[0]), [y0, y1] = d3.extent(p, (q) => q[1]); return Math.min(1, w / (x1 - x0), h / (y1 - y0)) * 0.97; };
  const f0 = fit(a0), f1 = fit(a1), smooth = d3.easeCubicInOut, pose = (u, v) => { const e = smooth(v), g = d3.easeSinOut(u); return cam(t0 * (1 - e), (a0 + (a1 - a0) * g) * (1 - e), 1 - e, (f0 + (f1 - f0) * g) * (1 - e) + e); };
  let turn = 0, busy = false, face = null, flat = null, parts = [], stock = null, tail = 0;
  s.land = hold + LAND * SOFT;
  const tag = (list, name, on) => list.forEach((n) => { n.classList.toggle(name, on); if (!n.getAttribute('class')) n.removeAttribute('class'); });
  const calm = () => { clearTimeout(tail); svg.classList.remove('sw-land'); if (stock) tag(stock.kinds.late, 'sw-late', false); };
  // Hands over to the SVG. landed: the labels finish coming in, otherwise everything stands at once
  const done = (landed) => {
    if (busy) {
      busy = false; turn += 1;
      svg.classList.remove('sw-3d', 'sw-wait');
      if (stock) tag(stock.kinds.drawn, 'sw-mark', false);
      if (ctx) parts.forEach((p) => { p.body.drop(); ctx.gl.deleteTexture(p.map); });
      parts = [];
      face?.cv.remove(); face = null; flat = null;
    }
    if (landed === true) tail = setTimeout(calm, 600); else calm();
  };
  W.act(el, () => { calm(); busy = true; svg.classList.add('sw-3d', 'sw-wait'); }, async () => {
    const mine = turn;
    try {
      const q = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(5e6 / (w * (h + UP)))), kinds = stock?.kinds || sort(svg, layers), floor = {marks: d3.selectAll(kinds.floor)};
      const pics = stock?.pics || await Promise.all([...layers, ...(kinds.floor.length ? [floor] : [])].map((l) => picture(l, svg, w, h, Math.max(1, q))));
      if (mine !== turn) return;
      if (!svg.isConnected || !W.can3d()) { done(); return; }
      // Pictures and bodies are kept, so playing again costs next to nothing
      stock = stock || {kinds, pics, bodies: layers.map((l) => { const m = shape({spread, ...l}, svg, w, h, size); return {v: new Float32Array(m.v), i: new Uint32Array(m.i)}; })};
      const plane = {v: new Float32Array([[0, 0], [1, 0], [1, 1], [0, 1]].flatMap(([x, y]) => [x * w, y * h, 0, 0, 0, 1, x, y, 0, 0, 0, -1e6])), i: new Uint32Array([0, 1, 2, 0, 2, 3])};
      parts = [...stock.bodies.map((b, i) => ({l: layers[i], map: texture(pics[i]), body: load(b)})), {map: pics[layers.length] ? texture(pics[layers.length]) : null, body: load(plane)}];
      tag(kinds.drawn, 'sw-mark', true); tag(kinds.late, 'sw-late', true);
      align(svg); face = screen(w, h + UP, q); face.cv.style.top = -UP + 'px'; svg.before(face.cv);
      // The finished picture for the last moments. It loads while the solids grow
      const {cv} = face;
      (stock.whole ? Promise.resolve(stock.whole) : picture({marks: d3.selectAll(kinds.drawn)}, svg, w, h, 1)).then((im) => {
        stock.whole = im; if (mine !== turn) return;
        const c = document.createElement('canvas'); c.width = cv.width; c.height = Math.round(cv.height * h / (h + UP));
        c.getContext('2d', wide() ? {colorSpace: 'display-p3'} : undefined).drawImage(im, 0, 0, c.width, c.height); flat = c;
      }).catch(() => 0);
    } catch { if (mine === turn) done(); return; }
    const to = clip(w, h + UP, UP); let start = 0;
    play({frame: (now) => {
      if (mine !== turn) return false;
      if (!svg.isConnected || !ctx) { done(); return false; }
      start = start || now;
      const T = now - start, v = Math.min(1, Math.max(0, (T - hold) / LAND)), {gl, at} = ctx, K = 1 - smooth(v);
      if (v > SOFT) svg.classList.add('sw-land');
      if (v >= 1) { done(true); return false; }
      face.clear();
      gl.uniformMatrix4fv(at.M, false, to.multiply(pose(Math.min(1, T / hold), v)).toFloat32Array()); gl.uniformMatrix3fv(at.R, false, UNIT);
      gl.uniform1f(at.T, T); gl.uniform1f(at.D, rise); gl.uniform1f(at.K, K); gl.uniform1f(at.G, K);
      // The ground: guides, and the finished chart as a dark preview under the growing solids
      const ground = parts[parts.length - 1], fade = Math.min(1, T / 350), sheets = parts.slice(0, -1);
      gl.depthMask(false); gl.uniform1f(at.grow, 0); gl.uniform1f(at.fall, 0); gl.uniform1f(at.shine, 0); gl.bindVertexArray(ground.body.vao);
      for (const [map, a] of [[ground.map, fade], ...sheets.map((p) => [p.map, 0.13 * fade * K])]) if (map) { gl.uniform1f(at.A, a); gl.bindTexture(gl.TEXTURE_2D, map); gl.drawElements(gl.TRIANGLES, ground.body.n, gl.UNSIGNED_INT, 0); }
      gl.depthMask(true); gl.uniform1f(at.A, 1);
      for (const p of sheets) { gl.uniform1f(at.grow, p.l.grow ?? 0); gl.uniform1f(at.fall, (p.l.fall ?? 0) * size); gl.uniform1f(at.shine, p.l.shine ?? 0); gl.bindTexture(gl.TEXTURE_2D, p.map); gl.bindVertexArray(p.body.vao); gl.drawElements(gl.TRIANGLES, p.body.n, gl.UNSIGNED_INT, 0); }
      face.show(flat, flat ? Math.min(1, Math.max(0, (v - MELT) / 0.06)) : 0);
      if (svg.classList.contains('sw-wait')) svg.classList.remove('sw-wait');
      return true;
    }});
  }, done);
};

// The headline: extruded letters from the outlines of Midnight Sans, 1000 units per em. The words stay in the page as text
const GLYPHS = {'0':[703,'M357 -12C528 -12 658 96 658 343V357C658 604 528 712 357 712H346C175 712 45 604 45 357V343C45 96 175 -12 346 -12ZM351 88C238 88 161 148 161 340V360C161 552 238 612 351 612H352C465 612 542 552 542 360V340C542 148 465 88 352 88Z'],'2':[617,'M572 0V93H206L432 286C506 349 554 403 554 500C554 639 456 712 312 712C126 712 62 570 56 485L54 451H161V471C161 559 219 615 310 615C400 615 450 572 450 502V497C450 444 417 399 368 357L55 91V0Z'],'6':[657,'M340 -12C517 -12 617 70 617 222V226C617 380 515 450 364 450C263 450 195 405 156 354V383C156 517 226 613 351 613C431 613 487 581 500 517L504 497H617L612 531C600 612 525 712 353 712C156 712 45 581 45 334V329C45 110 142 -12 340 -12ZM339 87C226 87 167 133 167 222C167 311 226 357 339 357C452 357 511 311 511 222C511 133 452 87 339 87Z'],'S':[670,'M348 -12C505 -12 615 72 615 206C615 315 551 378 433 394L268 416C203 425 173 456 173 509C173 571 220 616 332 616C421 616 483 574 497 520L503 497H606L604 516C595 602 513 712 338 712H331C183 712 67 636 67 502C67 398 123 339 225 324L406 298C464 290 509 267 509 200C509 125 457 84 343 84C221 84 165 135 158 208L156 228H50V212C50 87 166 -12 339 -12Z'],'W':[1018,'M340 0 509 523 678 0H803L1007 700H890L737 169L573 668H445L281 169L128 700H11L215 0Z'],'a':[583,'M232 -12C326 -12 385 17 416 72V0H523V366C523 479 452 552 299 552C138 552 52 458 48 343H156L163 378C171 418 209 457 293 457C372 457 416 429 416 361V329L229 309C119 297 45 248 45 145C45 46 114 -12 232 -12ZM257 72C173 72 150 109 150 148C150 187 173 212 236 219L416 239V210C416 143 380 72 257 72Z'],'d':[630,'M275 -12C367 -12 415 29 456 74V0H570V700H460V457C424 508 376 552 285 552C123 552 35 442 35 271V270C35 96 123 -12 275 -12ZM304 84C210 84 148 132 148 270C148 407 210 456 304 456C398 456 460 408 460 270C460 133 398 84 304 84Z'],'e':[596,'M299 -12C444 -12 515 53 548 138L560 169H447L436 148C417 112 389 84 308 84H307C208 84 152 153 152 223V236H558L561 289C569 428 480 552 305 552C137 552 35 441 35 276V264C35 99 122 -12 299 -12ZM155 324V335C155 398 209 459 302 459C387 459 445 406 445 340V324Z'],'h':[619,'M170 0V331C170 410 223 458 314 458C405 458 449 410 449 331V0H559V344C559 477 484 552 351 552C265 552 208 518 170 465V700H60V0Z'],'n':[619,'M170 0V331C170 410 223 458 314 458C405 458 449 410 449 331V0H559V344C559 477 484 552 351 552C265 552 208 518 170 465V540H60V0Z'],'p':[626,'M166 -200V83C198 28 253 -12 341 -12C503 -12 591 99 591 270C591 444 503 552 351 552C261 552 202 513 170 466V540H60V-200ZM322 84C228 84 166 133 166 270C166 407 228 456 322 456C416 456 478 407 478 270C478 133 416 84 322 84Z'],'r':[416,'M170 0V331C170 395 231 439 328 439H396V552H365C272 552 198 504 170 449V540H60V0Z'],'s':[552,'M287 -12C440 -12 522 59 522 162C522 259 460 303 372 310L229 321C184 324 148 344 148 386C148 438 202 465 279 465C344 465 396 437 409 387L415 364H524L521 387C509 474 420 552 281 552C125 552 46 476 46 378C46 282 110 235 200 228L343 217C386 214 420 199 420 154C420 102 377 75 286 75C201 75 150 102 138 153L134 176H28L31 153C44 56 131 -12 287 -12Z'],'t':[366,'M234 0V448H356V540H234V700H124V540H10V448H124V0Z'],'y':[560,'M177 -212C242 -212 291 -189 317 -117L558 540H444L282 83L120 540H2L201 0H258L230 -74C217 -109 199 -120 165 -120H63V-212Z'],'z':[521,'M486 0V92H164L476 445V540H35V448H347L35 95V0Z']};
dash.draw('titel', {
  mount: (el) => {
    const job = {fresh: true, px: 0, py: 0, x: 0, y: 0, seen: true, gone: false};
    if (W.calm() || !W.can3d()) return job;
    const h1 = el.closest('h1'), words = h1?.querySelector('.sw-h1-t');
    if (!words) return job;
    const parts = new Map(); let letters = [], face = null, map = null, em = 0, W0 = 0, H0 = 0, ox = 0, oy = 0, start = 0;
    const paint = () => {
      const cv = document.createElement('canvas'), css = getComputedStyle(el), tone = (k, f) => css.getPropertyValue(k).trim() || f; cv.width = 96; cv.height = 128;
      const c = cv.getContext('2d', wide() ? {colorSpace: 'display-p3'} : undefined);
      [['#FFFFFF', '#FFFFFF', '#D8D8D8'], [tone('--g1', '#E2FF4B'), tone('--g', '#CCFF00'), tone('--g2', '#A6FA00')], [tone('--b', '#2EFBFF'), tone('--p', '#D45FFF'), tone('--p2', '#A945FF')]].forEach((t, i) => { const g = c.createLinearGradient(0, 0, 0, 128); t.forEach((k, j) => g.addColorStop(j / 2, k)); c.fillStyle = g; c.fillRect(i * 32, 0, 32, 128); });
      return texture(cv);
    };
    const letter = (ch) => {
      const m = mesh(), k = em / 1000, rings = trace(GLYPHS[ch][1], 7).map((r) => r.map(([x, y]) => [x * k, -y * k])).map((r) => r.filter((a, i) => { const b = r[(i + r.length - 1) % r.length]; return Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.02; })).sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
      rings.forEach((r, i) => { if (area(r) > 0 !== (i === 0)) r.reverse(); });
      // Holes hang on the outline by a cut at the closest pair of points
      const pts = rings.flat(); let ids = rings[0].map((_, i) => i), off = rings[0].length;
      for (const r of rings.slice(1)) { let best = [Infinity]; ids.forEach((a, i) => r.forEach((q, j) => { const l = Math.hypot(pts[a][0] - q[0], pts[a][1] - q[1]); if (l < best[0]) best = [l, i, j]; })); const [, i, j] = best, o = off, hole = r.map((_, n) => o + (j + n) % r.length); ids = [...ids.slice(0, i + 1), ...hole, o + j, ...ids.slice(i)]; off += r.length; }
      const col = /\d/.test(ch) ? 0.5 : 0.166, v = (y) => Math.min(0.99, Math.max(0.01, (y / em + 0.74) / 0.95));
      extrude(m, rings, ears(pts, ids), () => [0, 0, 0.2 * em, 0], (x, y, side) => [side ? 0.833 : col, v(y)], true);
      return load(m);
    };
    const build = () => {
      const range = document.createRange(), home = h1.getBoundingClientRect(), page = (h1.closest('.sw') || h1).getBoundingClientRect(), node = [...words.childNodes].find((n) => n.nodeType === 3), text = node ? node.data : '';
      if (!text.trim() || [...text].some((c) => c.trim() && !GLYPHS[c])) return false;
      parts.forEach((p) => p.drop()); parts.clear();
      em = parseFloat(getComputedStyle(h1).fontSize); letters = [];
      ox = Math.min(0.5 * em, home.left - page.left); oy = 0.45 * em; const right = Math.min(0.5 * em, page.right - home.right);
      [...text].forEach((ch, i) => { if (!ch.trim()) return; range.setStart(node, i); range.setEnd(node, i + 1); const r = range.getClientRects()[0]; if (!r) return; if (!parts.has(ch)) parts.set(ch, letter(ch)); letters.push({ch, x: r.left - home.left + ox, y: r.top - home.top + oy + (r.height / em - 1.23) / 2 * em + 0.96 * em, half: GLYPHS[ch][0] * em / 2000}); });
      W0 = home.width + ox + right; H0 = home.height + 2 * oy;
      face?.cv.remove(); face = screen(W0, H0, Math.min(window.devicePixelRatio || 1, 2)); face.cv.style.left = -ox + 'px'; face.cv.style.top = -oy + 'px'; el.replaceChildren(face.cv);
      map = map || paint();
      return true;
    };
    const near = new IntersectionObserver((e) => { const was = job.seen; job.seen = e[e.length - 1].isIntersecting; if (job.seen && !was) start = 0; if (job.seen && job.ready && !job.gone) play(job); });
    near.observe(h1);
    const move = (e) => { job.px = e.clientX / window.innerWidth * 2 - 1; job.py = e.clientY / window.innerHeight * 2 - 1; };
    window.addEventListener('pointermove', move, {passive: true});
    const plain = () => { job.gone = true; el.replaceChildren(); };
    job.stop = () => { job.gone = true; near.disconnect(); window.removeEventListener('pointermove', move); if (ctx) { parts.forEach((p) => p.drop()); if (map) ctx.gl.deleteTexture(map); } };
    job.frame = (now) => {
      if (job.gone || !el.isConnected || !ctx) { if (!ctx) el.replaceChildren(); return false; }
      if (!job.seen) return false;
      if (job.fresh) { job.fresh = false; if (!build()) { plain(); return false; } }
      start = start || now;
      const {gl, at} = ctx, T = (now - start) / 1000, bx = W0 / 2, by = H0 / 2;
      job.x += (job.px - job.x) * 0.06; job.y += (job.py - job.y) * 0.06;
      const base = clip(W0, H0, 0).multiply(new DOMMatrix().translate(bx, by).multiply(lens(1 / (2.1 * Math.max(W0, H0))))), turn = new DOMMatrix().rotateAxisAngle(1, 0, 0, 7 * Math.sin(T * 0.6) - job.y * 9).rotateAxisAngle(0, 1, 0, 17 * Math.sin(T * 0.45 + 0.9) + job.x * 13);
      face.clear();
      gl.uniform1f(at.T, 1); gl.uniform1f(at.D, 1); gl.uniform1f(at.K, 1); gl.uniform1f(at.G, 1); gl.uniform1f(at.A, 1); gl.uniform1f(at.grow, 0); gl.uniform1f(at.fall, 0); gl.uniform1f(at.shine, 0);
      gl.bindTexture(gl.TEXTURE_2D, map);
      letters.forEach((l, i) => {
        const u = Math.min(1, Math.max(0, (T - 0.15 - i * 0.055) / 1.25)); if (u <= 0) return;
        const e = d3.easeCubicOut(u), b = d3.easeBackOut.overshoot(1.4)(u), wave = Math.sin(T * 1.1 - i * 0.42) * e;
        const own = new DOMMatrix().rotateAxisAngle(0, 1, 0, 250 * (1 - b) + 7 * wave).rotateAxisAngle(1, 0, 0, -70 * (1 - e));
        const m = turn.translate(l.x + l.half - bx, l.y - 0.35 * em - by + 0.9 * em * (1 - b), 0.05 * em * wave - 2.4 * em * (1 - e)).multiply(own), n = turn.multiply(own), p = parts.get(l.ch);
        gl.uniformMatrix4fv(at.M, false, base.multiply(m).translate(-l.half, 0.35 * em, -0.1 * em).toFloat32Array());
        gl.uniformMatrix3fv(at.R, false, new Float32Array([n.m11, n.m12, n.m13, n.m21, n.m22, n.m23, n.m31, n.m32, n.m33]));
        gl.bindVertexArray(p.vao); gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_INT, 0);
      });
      face.show();
      return true;
    };
    document.fonts.load(`40px ${getComputedStyle(h1).fontFamily}`, 'Synthszr').catch(() => 0).then(() => document.fonts.ready).then(() => { job.ready = true; if (!job.gone) play(job); });
    return job;
  },
  update: (el, job) => { job.fresh = true; },
  unmount: (el, job) => { job.stop?.(); }
});
