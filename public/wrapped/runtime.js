// Hands the data to the charts and fills every element that names its drawing in data-draw
(() => {
  const raw = window.WRAPPED_DATA, calcs = {}, draws = {}, cache = {};
  const data = (id) => (raw[id] ? {status: 'ok', data: raw[id]}
    : calcs[id] ? (cache[id] ||= {status: 'ok', data: calcs[id].fn(...calcs[id].inputs.map((i) => data(i).data))})
      : {status: 'missing', data: []});
  const run = (name) => document.querySelectorAll(`[data-draw="${name}"]`).forEach((el) => {
    try {
      const f = draws[name];
      if (typeof f === 'function') { f(el); return; }
      if (!el.drawn) { el.replaceChildren(); el.drawn = [f.mount(el)]; }
      f.update?.(el, el.drawn[0]);
    } catch (e) { console.error(`Drawing ${name} failed`, e); }
  });
  window.dash = {data, calc: (id, o) => { calcs[id] = o; }, draw: (name, f) => { draws[name] = f; }, onData: (f) => f(), params: () => ({})};
  window.addEventListener('load', () => document.fonts.ready.then(() => Object.keys(draws).forEach(run)));
})();
