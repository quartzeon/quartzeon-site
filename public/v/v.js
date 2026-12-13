// Quartz Eon card check: quartzeon.com/v/#M9364-7KQ2XA
// The ID and the 6-letter check code go to Supabase (verify_member), which says only yes or no.
// A real card also shows the same security print here as on the member's card, to compare.
(() => {
  const SUPABASE = 'https://nzlfirvzxnpkgxjfasgg.supabase.co';
  const KEY = 'sb_publishable_m_gcKWduHwAuVqXdjWPfYg_9O5Ftd_a'; // public key, safe in the browser
  const FORMAT = /^([A-Z][0-9]{4})-([A-HJ-NP-Z2-9]{6})$/;

  const $ = (id) => document.getElementById(id);
  const form = $('ask'), input = $('code'), result = $('result'), verdict = $('verdict');
  const vcard = $('vcard'), vcardId = $('vcard-id'), note = $('note');

  function show(kind, text, help) {
    result.hidden = false;
    result.dataset.kind = kind;
    verdict.textContent = text;
    note.textContent = help || '';
    vcard.hidden = true;
  }

  async function check(raw) {
    const value = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
    input.value = value;
    const m = FORMAT.exec(value);
    if (!m) return show('bad', 'That does not look like a card code', 'It should be the ID and the code, like M9364-7KQ2XA.');
    const [, id, code] = m;
    show('wait', 'Checking…');
    let ok = null;
    try {
      const res = await fetch(`${SUPABASE}/rest/v1/rpc/verify_member`, {
        method: 'POST',
        headers: { apikey: KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_id: id, p_code: code }),
      });
      if (res.ok) ok = (await res.json()) === true;
    } catch { /* network trouble */ }

    if (ok === null) return show('wait', 'Could not check right now', 'Please try again in a moment.');
    if (!ok) return show('bad', '✗ Not a real Quartz Eon card', 'This ID and code do not match any member. The card may be copied or changed.');

    show('good', '✓ Real Quartz Eon card', 'The wavy lines, the rosette and the tiny text round the edge should look the same as on the card.');
    vcardId.textContent = id;
    vcard.querySelector('.qe-marks')?.remove();
    if (window.QEMarks) vcard.prepend(window.QEMarks.layer(id));
    vcard.hidden = false;
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    history.replaceState(null, '', '#' + input.value.trim().toUpperCase());
    check(input.value);
  });
  const fromHash = () => { const h = decodeURIComponent(location.hash.slice(1)); if (h) check(h); };
  window.addEventListener('hashchange', fromHash);
  fromHash();
})();
