// The Synthszr jingle as a two-minute loop. The file carries half a second of run-in and run-out, so the seam stays clean in every decoder
(() => {
  const FILE = '/wrapped/loop.mp3', FROM = 0.5, LONG = 119.024399, KEY = 'synthszr-wrapped-sound', LOUD = 0.62;
  const buttons = [...document.querySelectorAll('.sw-sound')], store = (v) => { try { if (v === undefined) return localStorage.getItem(KEY); localStorage.setItem(KEY, v); } catch { /* sound works without memory */ } return null; };
  let ctx = null, out = null, meter = null, file = null, playing = false, on = false;
  const mark = () => buttons.forEach((b) => b.setAttribute('aria-pressed', String(on)));
  const open = () => {
    if (ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext; if (!Ctx) return;
    ctx = new Ctx({latencyHint: 'playback'}); out = ctx.createGain(); meter = ctx.createAnalyser(); meter.fftSize = 128; meter.smoothingTimeConstant = 0.7; out.gain.value = 0; out.connect(meter).connect(ctx.destination);
  };
  const load = () => { file ||= fetch(FILE, {priority: 'low'}).then((r) => { if (!r.ok) throw new Error(`Music: ${r.status}`); return r.arrayBuffer(); }).then((b) => ctx.decodeAudioData(b)).catch((e) => { file = null; throw e; }); return file; };
  const start = async () => {
    if (on) return;
    open(); if (!ctx) return;
    // A browser that blocks sound before the first click leaves this promise pending, so this gives up after a moment
    await Promise.race([ctx.resume().catch(() => 0), new Promise((ok) => { setTimeout(ok, 1500); })]);
    if (on || ctx.state !== 'running') return;
    on = true; mark();
    try {
      const buffer = await load();
      if (!playing) { const s = ctx.createBufferSource(); s.buffer = buffer; s.loop = true; s.loopStart = FROM; s.loopEnd = FROM + LONG; s.connect(out); s.start(0, FROM); playing = true; }
    } catch { on = false; mark(); return; }
    if (!on) return;
    out.gain.cancelScheduledValues(ctx.currentTime); out.gain.setValueAtTime(0.0001, ctx.currentTime); out.gain.exponentialRampToValueAtTime(LOUD, ctx.currentTime + 1.2);
    window.dispatchEvent(new Event('sw-sound'));
  };
  const pause = () => { if (!on) return; on = false; mark(); out.gain.cancelScheduledValues(ctx.currentTime); out.gain.setTargetAtTime(0, ctx.currentTime, 0.04); setTimeout(() => { if (!on && ctx) ctx.suspend().catch(() => 0); }, 260); };
  const first = (e) => { if (e.target instanceof Element && e.target.closest('.sw-sound')) return; if (store() !== 'off') start().then(() => { if (on) unhook(); }); };
  const GESTURES = ['pointerup', 'keydown', 'touchend'], unhook = () => GESTURES.forEach((g) => window.removeEventListener(g, first));
  const press = () => { unhook(); if (on) { store('off'); pause(); } else { store('on'); start(); } };
  let asleep = false;
  const sleep = () => { if (document.hidden && on) { asleep = true; pause(); } else if (!document.hidden && asleep) { asleep = false; start(); } };
  buttons.forEach((b) => b.addEventListener('click', press)); document.addEventListener('visibilitychange', sleep);
  // Loads ahead of the first click, so the music answers at once
  if (store() !== 'off') { GESTURES.forEach((g) => window.addEventListener(g, first)); start(); if (ctx) load().catch(() => 0); }
  dash.draw('ton', {
    mount: (el) => {
      const bars = Array.from({length: 5}, () => el.appendChild(document.createElement('i'))), data = new Uint8Array(64), job = {id: 0};
      const run = () => {
        if (!el.isConnected || !on || !meter) { bars.forEach((b) => { b.style.transform = ''; }); job.id = 0; return; }
        meter.getByteFrequencyData(data);
        [1, 3, 6, 12, 24].forEach((k, i) => { bars[i].style.transform = `scaleY(${Math.max(0.18, Math.min(1, data[k] / 210)).toFixed(2)})`; });
        job.id = requestAnimationFrame(run);
      };
      job.go = () => { if (!job.id && !W.calm()) job.id = requestAnimationFrame(run); };
      window.addEventListener('sw-sound', job.go); if (on) job.go();
      return job;
    },
    unmount: (el, job) => { cancelAnimationFrame(job.id); window.removeEventListener('sw-sound', job.go); }
  });
})();
