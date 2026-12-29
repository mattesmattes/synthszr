// The website's newsletter form without React. Same request and same words as components/newsletter.tsx; a test compares the two
(() => {
  const box = document.querySelector('.sw-news'), form = box.querySelector('form'), input = form.querySelector('input'), send = form.querySelector('button');
  const langs = [...box.querySelectorAll('.sw-news-langs button')], ok = box.querySelector('.sw-news-ok'), err = box.querySelector('.sw-news-err');
  const show = (state, said = '') => {
    box.dataset.state = state; input.disabled = send.disabled = state === 'loading' || state === 'success';
    ok.textContent = state === 'success' ? said : ''; err.textContent = state === 'error' ? said : '';
  };
  // A referral code from the address is kept, so a later signup still credits it
  const ref = () => {
    const code = new URLSearchParams(location.search).get('ref');
    try { if (code) localStorage.setItem('synthszr_ref', code); return code || localStorage.getItem('synthszr_ref') || undefined; } catch { return code || undefined; }
  };
  langs.forEach((b) => b.addEventListener('click', () => langs.forEach((o) => o.setAttribute('aria-pressed', String(o === b)))));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!input.value || send.disabled) return;
    const body = JSON.stringify({email: input.value, language: langs.find((b) => b.getAttribute('aria-pressed') === 'true').value, ref: ref()});
    show('loading');
    try {
      const res = await fetch(form.getAttribute('action'), {method: 'POST', headers: {'Content-Type': 'application/json'}, body}), data = await res.json();
      if (res.ok) show('success', data.message || 'Confirmation email sent!'); else show('error', data.error || 'An error occurred');
    } catch { show('error', 'Network error. Please try again.'); }
  });
  send.disabled = false;
})();
