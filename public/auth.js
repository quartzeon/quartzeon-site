/* Quartz Eon customer sign-in (Supabase Auth with Google, no library).
   Used by the home page (points card) and /login. */
window.QEAuth = (() => {
  const SUPABASE = 'https://nzlfirvzxnpkgxjfasgg.supabase.co';
  const ANON_KEY = 'sb_publishable_m_gcKWduHwAuVqXdjWPfYg_9O5Ftd_a'; // public key
  const KEY = 'qe-user';

  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };
  const write = (s) => { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); };

  // Supabase comes back with #access_token=... (or #error=...)
  let error = '';
  (() => {
    if (location.hash.length < 2) return;
    const p = new URLSearchParams(location.hash.slice(1));
    if (!p.has('access_token') && !p.has('error')) return;
    history.replaceState(null, '', location.pathname + location.search);
    if (p.has('error')) { error = p.get('error_description') || p.get('error'); return; }
    write({
      access: p.get('access_token'),
      refresh: p.get('refresh_token'),
      expires: Number(p.get('expires_at')) || Math.floor(Date.now() / 1000) + Number(p.get('expires_in') || 3600),
    });
  })();

  let refreshing = null;
  async function token() {
    const s = read();
    if (!s) return '';
    if (s.expires - 60 > Date.now() / 1000) return s.access;
    refreshing ||= (async () => {
      try {
        const res = await fetch(`${SUPABASE}/auth/v1/token?grant_type=refresh_token`, {
          method: 'POST',
          headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: s.refresh }),
        }).catch(() => null);
        if (!res || !res.ok) { write(null); return ''; }
        const o = await res.json();
        write({ access: o.access_token, refresh: o.refresh_token, expires: o.expires_at || Math.floor(Date.now() / 1000) + o.expires_in });
        return o.access_token;
      } finally { refreshing = null; }
    })();
    return refreshing;
  }

  async function api(path, opts = {}) {
    const t = await token();
    if (!t) return null;
    const res = await fetch(SUPABASE + path, {
      ...opts,
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${t}`, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    }).catch(() => null);
    if (!res) return null;
    if (res.status === 401) { write(null); return null; }
    return res.ok ? res.json().catch(() => null) : null;
  }

  async function user() {
    const u = await api('/auth/v1/user');
    if (!u) return null;
    const m = u.user_metadata || {};
    return { email: u.email || '', name: m.full_name || m.name || u.email || '', picture: m.avatar_url || m.picture || '' };
  }

  const points = async () => Math.max(0, Math.floor(Number(await api('/rest/v1/rpc/my_points', { method: 'POST', body: '{}' })) || 0));

  // the customer's own ID (one letter + 4 digits, e.g. K4821); Supabase makes it on first ask
  const memberId = async () => {
    const v = await api('/rest/v1/rpc/my_member_id', { method: 'POST', body: '{}' });
    return typeof v === 'string' && /^[A-Z][0-9]{4}$/.test(v) ? v : '';
  };

  // the member's secret 6-letter check code; with the ID it proves a card is real (see /v/)
  const checkCode = async () => {
    const v = await api('/rest/v1/rpc/my_check_code', { method: 'POST', body: '{}' });
    return typeof v === 'string' && /^[A-HJ-NP-Z2-9]{6}$/.test(v) ? v : '';
  };

  function signIn(back = '/login/') {
    location.href = `${SUPABASE}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(location.origin + back)}`;
  }

  // the signed-in member's own VPN clients from the 3x-ui panel (only the ones linked to them)
  async function vpn() {
    const r = await api('/functions/v1/xui?mine=1');
    return r && Array.isArray(r.clients) ? r.clients : [];
  }

  function signOut() {
    const s = read();
    write(null);
    if (s) fetch(`${SUPABASE}/auth/v1/logout`, { method: 'POST', headers: { apikey: ANON_KEY, Authorization: `Bearer ${s.access}` } }).catch(() => {});
  }

  return { signedIn: () => !!read(), user, points, memberId, checkCode, vpn, signIn, signOut, error: () => error };
})();
