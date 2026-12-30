// Quartz Eon admin. Sign in with Google (Supabase Auth).
// Members: list members and add/remove purchases through admin_* functions in Supabase
//   (supabase/admin.sql); they refuse anyone who is not in public.admins.
// Pages: saves go through the Supabase Edge Function "github", which holds the GitHub token
//   on the server and only accepts the owner's Google account. Every save is one commit to
//   public/content.json; Cloudflare Pages puts it live about 30 seconds later.
(() => {
  const SUPABASE = 'https://nzlfirvzxnpkgxjfasgg.supabase.co';
  const ANON_KEY = 'sb_publishable_m_gcKWduHwAuVqXdjWPfYg_9O5Ftd_a'; // public key
  const REPO = 'quartzeon/quartzeon-site';
  const BRANCH = 'main';
  const FILE = 'public/content.json';
  const API = `${SUPABASE}/functions/v1/github/repos/${REPO}`;
  const KEY = 'qe-session';

  const PAGES = [
    { id: 'home', label: 'Home', path: '/', items: false },
    { id: 'vpn', label: 'VPN', path: '/vpn', items: true },
    { id: 'vps', label: 'VPS', path: '/vps', items: true },
    { id: 'accounts', label: 'Accounts', path: '/accounts', items: true },
  ];

  const $ = (id) => document.getElementById(id);
  let content = null;
  let section = 'members';
  let head = null; // { commit, tree } the content was read at
  let current = 'home';
  let dirty = false;

  const status = (msg, kind = '') => { $('status').textContent = msg; $('status').dataset.kind = kind; };

  /* ---------- Google sign-in (Supabase Auth, no library) ---------- */
  const readSession = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };
  const writeSession = (s) => { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); };
  const expired = () => Object.assign(new Error('Your sign-in expired. Sign in again.'), { status: 401 });

  function googleSignIn() {
    location.href = `${SUPABASE}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(location.origin + '/admin/')}`;
  }

  // Supabase comes back to /admin/#access_token=... (or #error=...).
  function fromRedirect() {
    if (location.hash.length < 2) return '';
    const p = new URLSearchParams(location.hash.slice(1));
    if (!p.has('access_token') && !p.has('error')) return '';
    history.replaceState(null, '', location.pathname + location.search);
    if (p.has('error')) return p.get('error_description') || p.get('error');
    writeSession({
      access: p.get('access_token'),
      refresh: p.get('refresh_token'),
      expires: Number(p.get('expires_at')) || Math.floor(Date.now() / 1000) + Number(p.get('expires_in') || 3600),
    });
    return '';
  }

  let refreshing = null;
  async function accessToken() {
    const s = readSession();
    if (!s) throw expired();
    if (s.expires - 60 > Date.now() / 1000) return s.access;
    refreshing ||= (async () => {
      try {
        const res = await fetch(`${SUPABASE}/auth/v1/token?grant_type=refresh_token`, {
          method: 'POST',
          headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: s.refresh }),
        });
        if (!res.ok) { writeSession(null); throw expired(); }
        const out = await res.json();
        writeSession({ access: out.access_token, refresh: out.refresh_token, expires: out.expires_at || Math.floor(Date.now() / 1000) + out.expires_in });
        return out.access_token;
      } finally { refreshing = null; }
    })();
    return refreshing;
  }

  async function signOut() {
    const s = readSession();
    writeSession(null);
    if (s) fetch(`${SUPABASE}/auth/v1/logout`, { method: 'POST', headers: { apikey: ANON_KEY, Authorization: `Bearer ${s.access}` } }).catch(() => {});
  }

  /* ---------- Supabase database functions ---------- */
  async function rpc(name, args = {}) {
    const res = await fetch(`${SUPABASE}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await accessToken()}`, apikey: ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      cache: 'no-store',
    });
    const out = await res.json().catch(() => null);
    if (res.ok) return out;
    const msg = (out && (out.message || out.hint)) || `Request failed (${res.status}).`;
    throw Object.assign(new Error(msg), { status: res.status === 401 || /JWT/i.test(msg) ? 401 : res.status });
  }

  /* ---------- GitHub, through the Supabase function ---------- */
  async function gh(method, path, body, accept) {
    const res = await fetch(API + path, {
      method,
      headers: {
        Authorization: `Bearer ${await accessToken()}`,
        apikey: ANON_KEY,
        Accept: accept || 'application/vnd.github+json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    if (res.ok) return accept && accept.includes('raw') ? res.text() : res.json();
    const out = await res.json().catch(() => ({}));
    throw Object.assign(new Error(out.message || `Request failed (${res.status}).`), { status: res.status });
  }

  async function readHead() {
    const ref = await gh('GET', `/git/ref/heads/${BRANCH}`);
    const c = await gh('GET', `/git/commits/${ref.object.sha}`);
    return { commit: c.sha, tree: c.tree.sha };
  }

  function normalise(c) {
    c = c && typeof c === 'object' ? c : {};
    PAGES.forEach((p) => {
      const d = c[p.id] && typeof c[p.id] === 'object' ? c[p.id] : {};
      c[p.id] = { ...d, title: String(d.title || ''), text: String(d.text || '') };
      if (p.items) c[p.id].items = Array.isArray(d.items) ? d.items : [];
    });
    return c;
  }

  async function load() {
    status('Loading…');
    head = await readHead();
    const text = await gh('GET', `/contents/${FILE}?ref=${head.commit}`, undefined, 'application/vnd.github.raw+json');
    content = normalise(JSON.parse(text));
    dirty = false;
    status('');
  }

  function failed(e) {
    if (e.status === 401) { writeSession(null); showSignIn(e.message); }
    else status(e.message, 'error');
  }

  async function start() {
    $('signin').hidden = true;
    status('Loading…');
    try {
      if (!(await rpc('is_admin'))) {
        await signOut();
        showSignIn('This Google account is not an admin.');
        return;
      }
      $('signout').hidden = false;
      $('sections').hidden = false;
      loadRenewals().catch(() => {}); // the count on the VPN button; the VPN tab shows any error
      await show(section);
    } catch (e) { failed(e); }
  }

  async function show(id) {
    section = id;
    document.querySelectorAll('.section-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.section === id));
    $('members').hidden = id !== 'members';
    $('editor').hidden = id !== 'pages';
    $('vpn').hidden = id !== 'vpn';
    try {
      if (id === 'vpn') {
        if (!renewals) loadRenewals().catch(renewFailed);
        if (!vpn) await loadVpn(); else status('');
      } else if (id === 'members') {
        if (!members) await loadMembers(); else status('');
      } else if (!content) {
        await load();
        renderTabs();
        renderFields();
      } else status(dirty ? 'Not saved' : '', dirty ? 'warn' : '');
    } catch (e) { failed(e); }
  }

  function showSignIn(err = '') {
    status('');
    $('editor').hidden = true;
    $('members').hidden = true;
    $('vpn').hidden = true;
    $('sections').hidden = true;
    $('signout').hidden = true;
    $('signin').hidden = false;
    $('signin-error').textContent = err;
  }

  /* ---------- Members and purchases ---------- */
  const GRADES = ['E', 'D', 'C', 'B', 'A'];
  const STEP = 100;
  const PRODUCTS = { vpn: 'VPN', vps: 'VPS', accounts: 'Accounts' };
  let members = null;
  let open = null; // member_id whose purchases are shown
  const rs = (n) => 'Rs ' + Number(n || 0).toLocaleString('en-LK', { maximumFractionDigits: 2 });
  const grade = (p) => GRADES[Math.min(GRADES.length - 1, Math.floor(p / STEP))];
  const date = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  async function loadMembers() {
    status('Loading members…');
    members = await rpc('admin_members');
    status('');
    renderStats();
    renderRows();
    whoHint();
  }

  function renderStats() {
    const pts = members.reduce((a, m) => a + m.points, 0);
    const spent = members.reduce((a, m) => a + Number(m.spent_lkr), 0);
    const box = (label, value) => { const d = el('div', 'stat'); d.append(el('b', '', value), el('span', '', label)); return d; };
    $('stats').replaceChildren(
      box('Members', members.length.toLocaleString()),
      box('Points given', pts.toLocaleString()),
      box('Sales', rs(spent)),
    );
  }

  function findMember(q) {
    q = q.trim().toLowerCase();
    if (!q || !members) return null;
    return members.find((m) => m.member_id.toLowerCase() === q || m.email.toLowerCase() === q) || null;
  }

  function renderRows() {
    const q = $('search').value.trim().toLowerCase();
    const list = members.filter((m) => !q || [m.member_id, m.email, m.name].some((v) => (v || '').toLowerCase().includes(q)));
    if (!list.length) {
      $('rows').replaceChildren(el('p', 'empty', members.length ? 'No member matches that.' : 'No members yet. People get an ID the first time they sign in.'));
      return;
    }
    $('rows').replaceChildren(...list.map((m) => {
      const row = el('div', 'row' + (open === m.member_id ? ' is-open' : ''));
      const head = el('button', 'row-head');
      head.type = 'button';
      head.setAttribute('aria-expanded', String(open === m.member_id));
      const g = grade(m.points);
      const badge = el('span', 'grade', g);
      badge.dataset.grade = g.toLowerCase();
      const who = el('span', 'who');
      who.append(el('b', '', m.name || m.email.split('@')[0]), el('small', '', m.email));
      const pts = el('span', 'pts');
      pts.append(el('b', '', m.points.toLocaleString()), el('small', '', 'points'));
      head.append(el('span', 'mid', m.member_id), who, pts, badge);
      head.addEventListener('click', () => { open = open === m.member_id ? null : m.member_id; renderRows(); });
      row.append(head);
      if (open === m.member_id) row.append(detail(m));
      return row;
    }));
  }

  function detail(m) {
    const box = el('div', 'detail');
    const facts = el('div', 'facts');
    const fact = (k, v) => { const d = el('div'); d.append(el('span', '', k), el('b', '', v)); return d; };
    facts.append(
      fact('Check code', m.check_code),
      fact('Spent', rs(m.spent_lkr)),
      fact('Purchases', String(m.purchases)),
      fact('Joined', date(m.joined)),
    );
    const actions = el('div', 'detail-actions');
    const add = el('button', 'btn small', 'Add purchase');
    add.type = 'button';
    add.addEventListener('click', () => {
      $('add-who').value = m.member_id;
      whoHint();
      $('add-amount').focus();
      $('add-amount').scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
    const card = el('a', 'btn ghost small', 'Check card');
    card.href = `/v/#${m.member_id}-${m.check_code}`;
    card.target = '_blank';
    card.rel = 'noopener';
    actions.append(add, card);
    const hist = el('div', 'history');
    hist.append(el('p', 'empty', 'Loading purchases…'));
    box.append(facts, actions, hist);
    loadHistory(m, hist);
    return box;
  }

  async function loadHistory(m, hist) {
    try {
      const rows = await rpc('admin_purchases', { p_email: m.email });
      if (!rows.length) { hist.replaceChildren(el('p', 'empty', 'No purchases yet.')); return; }
      const table = el('table');
      const thead = el('thead');
      const tr = el('tr');
      ['Date', 'Product', 'Amount', 'Points', 'Note', ''].forEach((h) => tr.append(el('th', '', h)));
      thead.append(tr);
      const tbody = el('tbody');
      rows.forEach((p) => {
        const r = el('tr');
        const del = el('button', 'btn danger tiny', 'Remove');
        del.type = 'button';
        del.addEventListener('click', async () => {
          if (!confirm(`Remove ${PRODUCTS[p.product] || p.product} ${rs(p.amount_lkr)} from ${date(p.created_at)}?`)) return;
          del.disabled = true;
          try {
            await rpc('admin_delete_purchase', { p_id: p.id });
            status('Purchase removed.', 'ok');
            await loadMembers();
          } catch (e) { del.disabled = false; failed(e); }
        });
        const cell = el('td');
        cell.append(del);
        r.append(
          el('td', '', date(p.created_at)),
          el('td', '', PRODUCTS[p.product] || p.product),
          el('td', 'num', rs(p.amount_lkr)),
          el('td', 'num', p.product === 'vpn' ? '+' + Math.floor(p.amount_lkr / 10) : '–'),
          el('td', 'note', p.note || ''),
          cell,
        );
        tbody.append(r);
      });
      table.append(thead, tbody);
      const wrap = el('div', 'table-wrap');
      wrap.append(table);
      hist.replaceChildren(wrap);
    } catch (e) {
      hist.replaceChildren(el('p', 'error', e.message));
    }
  }

  // who the purchase is for: a member ID, a member's email, or any email (not signed up yet)
  function resolveWho() {
    const v = $('add-who').value.trim();
    const m = findMember(v);
    if (m) return { email: m.email, member: m };
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return { email: v.toLowerCase(), member: null };
    return null;
  }

  function whoHint() {
    const v = $('add-who').value.trim();
    const hint = $('add-who-hint');
    hint.dataset.kind = '';
    if (!v) { hint.textContent = ''; return; }
    const r = resolveWho();
    if (r && r.member) hint.textContent = `${r.member.name || r.member.email} · ${r.member.points} points now`;
    else if (r) hint.textContent = 'Not a member yet. Points show once they sign in with this email.';
    else { hint.textContent = /^[a-z][0-9]{4}$/i.test(v) ? 'No member with this ID.' : 'Type a member ID or an email.'; hint.dataset.kind = 'warn'; }
  }

  function pointsHint() {
    const a = Number($('add-amount').value);
    const vpn = $('add-product').value === 'vpn';
    $('add-points').textContent = !a || a <= 0 ? '' : vpn ? `+${Math.floor(a / 10)} points` : 'No points (VPN only)';
  }

  async function addPurchase(e) {
    e.preventDefault();
    const who = resolveWho();
    const amount = Number($('add-amount').value);
    if (!who) { whoHint(); $('add-who').focus(); return; }
    if (!amount || amount <= 0) { status('Type an amount more than 0.', 'error'); $('add-amount').focus(); return; }
    const btn = $('add-btn');
    btn.disabled = true;
    status('Adding…');
    try {
      await rpc('admin_add_purchase', { p_email: who.email, p_product: $('add-product').value, p_amount: amount, p_note: $('add-note').value });
      const name = who.member ? who.member.member_id : who.email;
      $('add-amount').value = '';
      $('add-note').value = '';
      pointsHint();
      if (who.member) open = who.member.member_id;
      await loadMembers();
      status(`Added ${rs(amount)} for ${name}.`, 'ok');
    } catch (err) { failed(err); }
    finally { btn.disabled = false; }
  }

  /* ---------- VPN clients (3x-ui panel, read only) ---------- */
  let vpn = null;
  let vpnFilter = 'all';
  let vpnLinks = new Map(); // panel client name -> member_id, saved in public.vpn_links
  const DAY = 864e5;
  const SOON = 3 * DAY;

  function bytes(n) {
    if (!n) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    return (n / 1024 ** i).toFixed(i >= 3 ? 2 : 0).replace(/\.00$/, '') + ' ' + u[i];
  }

  // What state a client is in.
  function vpnState(c, now) {
    const used = c.up + c.down;
    if (!c.enabled || !c.inboundEnabled) return { key: 'off', label: 'Off' };
    if (c.limit && used >= c.limit) return { key: 'off', label: 'Data used up' };
    if (c.expiry > 0 && c.expiry <= now) return { key: 'off', label: 'Ended' };
    if (c.expiry > 0 && c.expiry - now <= SOON) return { key: 'soon', label: 'Ending soon' };
    if (c.limit && used >= c.limit * 0.9) return { key: 'soon', label: 'Data almost used' };
    return { key: c.online ? 'online' : 'ok', label: c.online ? 'Online' : 'Active' };
  }

  function ends(c, now) {
    if (c.expiry === 0) return 'No end date';
    if (c.expiry < 0) return `${Math.round(-c.expiry / DAY)} days from first use`;
    const d = Math.ceil((c.expiry - now) / DAY);
    return `${date(c.expiry)} · ${d > 0 ? d + ' days left' : d === 0 ? 'today' : 'ended'}`;
  }

  // The site member a client belongs to. A saved link wins; otherwise a guess from the
  // client's name or comment holding a member ID or email (a guess is not shown on their card).
  function memberOf(c) {
    const id = vpnLinks.get(c.email);
    if (id) return { ...((members || []).find((m) => m.member_id === id) || { member_id: id }), linked: true };
    if (!members) return null;
    const text = `${c.email} ${c.comment}`.toLowerCase();
    const m = members.find((x) => text.includes(x.member_id.toLowerCase()) || text.includes(x.email.toLowerCase()));
    return m ? { ...m, linked: false } : null;
  }

  // Which member was typed in the Link box: their ID, email or name.
  function pickMember(text) {
    const t = text.trim();
    if (!t) return '';
    const id = t.split(/[\s·]+/)[0].toUpperCase();
    const low = t.toLowerCase();
    const m = (members || []).find((x) => x.member_id === id || x.email.toLowerCase() === low || (x.name || '').toLowerCase() === low);
    return m ? m.member_id : null;
  }

  async function loadLinks() {
    const rows = await rpc('admin_vpn_links').catch(() => null);
    if (rows) vpnLinks = new Map(rows.map((r) => [r.client_email, r.member_id]));
  }

  // Turn a row's member cell into a box to type a member, saved on Enter or when it loses focus.
  function editLink(cell, c) {
    const input = el('input', 'link-in');
    input.setAttribute('list', 'vpn-members');
    input.placeholder = 'ID or email';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.value = c.member ? c.member.member_id : '';
    input.setAttribute('aria-label', `Member for ${c.email}`);
    cell.replaceChildren(input);
    input.focus();
    input.select();
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      if (!save) { renderVpn(); return; }
      const picked = pickMember(input.value);
      if (picked === null) { status(`No member matches "${input.value.trim()}".`, 'error'); renderVpn(); return; }
      const before = vpnLinks.get(c.email) || '';
      if (picked === before && (picked || !c.member)) { renderVpn(); return; }
      input.disabled = true;
      try {
        await rpc('admin_link_vpn', { p_client: c.email, p_member: picked });
        if (picked) vpnLinks.set(c.email, picked); else vpnLinks.delete(c.email);
        status(picked ? `${c.email} is linked to ${picked}.` : `${c.email} is no longer linked.`, 'ok');
      } catch (err) {
        failed(err);
      }
      renderVpn();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
  }

  async function xui(method, body) {
    const token = await accessToken();
    const res = await fetch(`${SUPABASE}/functions/v1/xui`, {
      method,
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }

  // Panel connection: shown when nothing is connected, when the panel fails, or from the Panel button.
  function xuiForm(open, msg = '', kind = '', url) {
    $('xui').hidden = !open;
    if (url !== undefined && !$('xui-url').value) $('xui-url').value = url || '';
    const hint = $('xui-hint');
    hint.textContent = msg;
    if (kind) hint.dataset.kind = kind; else delete hint.dataset.kind;
  }

  function vpnEmpty(text) {
    vpn = null;
    $('vpn-stats').replaceChildren();
    $('vpn-rows').replaceChildren(el('p', 'empty', text));
    $('vpn-at').textContent = '';
  }

  async function loadVpn() {
    status('Loading VPN clients…');
    if (!members) members = await rpc('admin_members').catch(() => null);
    const [{ res, data }] = await Promise.all([xui('GET'), loadLinks()]);
    if (res.status === 401) { const e = new Error(data.error || 'Admins only.'); e.status = 401; throw e; }
    if (data.needsSetup) {
      status('');
      vpnEmpty('The 3x-ui panel is not connected yet.');
      xuiForm(true, data.error, 'warn');
      $('xui-url').focus();
      return;
    }
    if (!res.ok) {
      status('');
      vpnEmpty('Could not read the 3x-ui panel.');
      xuiForm(true, data.error || data.message || `VPN panel failed (${res.status})`, 'warn', data.panel?.url);
      return;
    }
    vpn = data;
    if (renewals && !$('renew-rows').querySelector('.reject:not([hidden])')) renderRenewals();
    if (!$('xui-url').value) $('xui-url').value = data.panel?.url || '';
    status('');
    renderVpn();
  }

  async function saveXui(e) {
    e.preventDefault();
    const url = $('xui-url').value.trim();
    const token = $('xui-token').value.trim();
    if (!url) { xuiForm(true, 'Paste the panel link first.', 'warn'); $('xui-url').focus(); return; }
    if (!token) { xuiForm(true, 'Paste the API token first.', 'warn'); $('xui-token').focus(); return; }
    const btn = $('xui-save');
    btn.disabled = true;
    xuiForm(true, 'Checking the panel…');
    try {
      const { res, data } = await xui('POST', { url, token });
      if (res.status === 401) { const err = new Error(data.error || 'Admins only.'); err.status = 401; throw err; }
      if (!res.ok) { xuiForm(true, data.error || `Could not connect (${res.status})`, 'warn'); return; }
      $('xui-token').value = '';
      $('xui-url').value = data.url || url;
      xuiForm(false);
      await loadVpn();
      status(`Panel connected: ${data.inbounds} inbound${data.inbounds === 1 ? '' : 's'}.`, 'ok');
    } catch (err) {
      failed(err);
    } finally {
      btn.disabled = false;
    }
  }

  function renderVpn() {
    const now = Date.now();
    const list = vpn.clients.map((c) => ({ ...c, state: vpnState(c, now), member: memberOf(c) }));
    const count = (k) => list.filter((c) => c.state.key === k).length;
    const box = (label, value) => { const d = el('div', 'stat'); d.append(el('b', '', value), el('span', '', label)); return d; };
    $('vpn-stats').replaceChildren(
      box('Clients', list.length.toLocaleString()),
      box('Online now', count('online').toLocaleString()),
      box('Ending soon', count('soon').toLocaleString()),
    );
    const opts = $('vpn-members');
    if (opts && members && opts.childElementCount !== members.length) {
      opts.replaceChildren(...members.map((m) => {
        const o = document.createElement('option');
        o.value = m.member_id;
        o.label = [m.name, m.email].filter(Boolean).join(' · ');
        return o;
      }));
    }
    $('vpn-at').textContent = `From the panel at ${new Date(vpn.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;

    const order = ['online', 'soon', 'ok', 'off'];
    const q = $('vpn-search').value.trim().toLowerCase();
    const shown = list
      .filter((c) => vpnFilter === 'all' || c.state.key === vpnFilter)
      .filter((c) => !q || [c.email, c.inbound, c.comment, c.member?.member_id, c.member?.name].some((v) => (v || '').toLowerCase().includes(q)))
      .sort((a, b) => order.indexOf(a.state.key) - order.indexOf(b.state.key) || a.email.localeCompare(b.email));
    if (!shown.length) {
      $('vpn-rows').replaceChildren(el('p', 'empty', list.length ? 'No client matches that.' : 'The panel has no clients yet.'));
      return;
    }
    $('vpn-rows').replaceChildren(...shown.map((c) => {
      const row = el('div', 'row vrow');
      const used = c.up + c.down;
      const dot = el('span', 'dot');
      dot.dataset.state = c.state.key;
      dot.title = c.state.label;
      const who = el('span', 'who');
      who.append(el('b', '', c.email || '(no name)'), el('small', '', [c.inbound, c.comment].filter(Boolean).join(' · ')));
      const use = el('span', 'use');
      const bar = el('span', 'bar');
      const fill = el('i');
      fill.style.width = c.limit ? Math.min(100, (used / c.limit) * 100).toFixed(1) + '%' : '0%';
      bar.append(fill);
      use.append(el('b', '', c.limit ? `${bytes(used)} / ${bytes(c.limit)}` : `${bytes(used)} · no limit`), bar);
      const end = el('span', 'end');
      end.dataset.state = c.state.key;
      end.append(el('b', '', c.state.label), el('small', '', ends(c, now)));
      const mem = el('span', 'mid');
      const link = el('button', 'link-btn', c.member ? c.member.member_id : 'Link');
      link.type = 'button';
      if (!c.member) link.dataset.kind = 'none';
      else if (!c.member.linked) link.dataset.kind = 'guess';
      link.title = !c.member ? 'Link this client to a member'
        : `${c.member.name || c.member.email || c.member.member_id}${c.member.linked ? '' : ' (guessed from the name or comment; click and press Enter to link)'}`;
      link.addEventListener('click', () => editLink(mem, c));
      mem.append(link);
      row.append(dot, who, use, end, mem);
      return row;
    }));
  }

  /* ---------- VPN renewals: requests, packages, WhatsApp number (supabase/vpn_renewals.sql) ---------- */
  let renewals = null;
  let shop = null; // { packages, whatsapp }
  const until = (ms) => (ms > 0 ? date(ms) : 'no end date');
  const when = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const what = (p) => `${p.days} day${p.days === 1 ? '' : 's'} · ${p.data_gb ? `${p.data_gb} GB` : 'no data limit'} · ${rs(p.price_lkr)}`;

  function note(node, msg = '', kind = '') {
    node.textContent = msg;
    node.dataset.kind = kind;
  }

  function renewFailed(e) {
    if (e.status === 401) { failed(e); return; }
    $('renew').hidden = false;
    $('renew-rows').replaceChildren(el('p', 'empty', `Could not load the renewal requests. ${e.message}`));
  }

  async function loadRenewals() {
    let out;
    try {
      out = await Promise.all([rpc('admin_vpn_renewals'), rpc('admin_vpn_shop')]);
    } catch (e) {
      if (e.status === 404) { $('renew').hidden = true; return; } // vpn_renewals.sql has not been run yet
      throw e;
    }
    [renewals, shop] = out;
    $('renew').hidden = false;
    renderRenewals();
    renderShop();
  }

  function renderRenewals() {
    const waiting = renewals.filter((r) => r.status === 'waiting');
    const done = renewals.filter((r) => r.status !== 'waiting');
    $('vpn-count').hidden = !waiting.length;
    $('vpn-count').textContent = waiting.length;
    $('vpn-count').setAttribute('aria-label', `${waiting.length} waiting`);
    const missing = [!shop.packages.some((p) => p.active) && 'a package', !shop.whatsapp && 'your WhatsApp number'].filter(Boolean);
    $('renew-setup').hidden = !missing.length;
    $('renew-setup').textContent = `Members cannot renew yet. Add ${missing.join(' and ')} under “Packages and WhatsApp”.`;
    $('renew-rows').replaceChildren(...(waiting.length ? waiting.map(requestCard) : [el('p', 'empty', 'No requests are waiting.')]));
    $('renew-past').hidden = !done.length;
    $('renew-done').replaceChildren(...done.map(doneRow));
  }

  function requestCard(r) {
    const card = el('article', 'row req');
    const body = el('div', 'req-body');
    const top = el('div', 'req-top');
    const who = el('span', 'who');
    const m = (members || []).find((x) => x.member_id === r.member_id);
    who.append(el('b', '', r.client), el('small', '', [r.member_id, m && m.name, r.email].filter(Boolean).join(' · ')));
    top.append(who, el('b', 'req-price', rs(r.price_lkr)));
    const c = vpn && vpn.clients.find((x) => x.email === r.client);
    const facts = el('p', 'req-facts', `${r.package_name}: ${r.days} days, ${r.data_gb ? `${r.data_gb} GB` : 'no data limit'}. Sent ${when(r.created_at)}.`);
    body.append(top, facts);
    if (c) body.append(el('p', 'req-facts', `Now: ${ends(c, Date.now())}.`));
    const msg = el('p', 'hint req-msg');
    msg.setAttribute('role', 'status');
    if (r.started) note(msg, 'An approval was started but did not finish. Press Approve again to finish it. The days are not added twice.', 'warn');

    const acts = el('div', 'req-acts');
    const yes = el('button', 'btn small', `Approve ${r.days} days`);
    const no = el('button', 'btn ghost small', 'Reject');
    yes.type = no.type = 'button';
    acts.append(yes, no);
    const form = rejectForm(r, msg, () => { form.hidden = true; acts.hidden = false; no.focus(); });
    yes.addEventListener('click', async () => {
      yes.disabled = no.disabled = true;
      note(msg, 'Updating the panel…');
      try {
        const { res, data } = await xui('POST', { action: 'approve', id: r.id });
        if (res.status === 401) throw Object.assign(new Error(data.error || 'Admins only.'), { status: 401 });
        if (!res.ok || !data.ok) throw new Error(data.error || data.message || `The panel did not answer (${res.status}).`);
        status(`${r.client} ${data.already ? 'was already approved' : 'is renewed'}, until ${until(data.expiry)}.${data.warning ? ` ${data.warning}` : ''}`, data.warning ? 'warn' : 'ok');
        members = null; // the member's points changed
        await loadRenewals().catch(renewFailed);
        loadVpn().catch(() => {}); // the new end date in the list below
      } catch (e) {
        if (e.status === 401) { failed(e); return; }
        note(msg, `Not approved. ${e.message}`, 'error');
        yes.disabled = no.disabled = false;
      }
    });
    no.addEventListener('click', () => { acts.hidden = true; form.hidden = false; form.querySelector('input').focus(); });
    body.append(msg, acts, form);
    card.append(body);
    return card;
  }

  function rejectForm(r, msg, close) {
    const form = el('form', 'reject');
    form.hidden = true;
    form.noValidate = true;
    const label = el('label', 'field');
    const input = el('input');
    input.maxLength = 300;
    input.placeholder = 'No payment received';
    label.append(el('span', '', 'Reason the member will see'), input);
    const acts = el('div', 'req-acts');
    const send = el('button', 'btn danger small', 'Reject request');
    const back = el('button', 'btn ghost small', 'Cancel');
    send.type = 'submit';
    back.type = 'button';
    back.addEventListener('click', close);
    acts.append(send, back);
    form.append(label, acts);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const reason = input.value.trim();
      if (!reason) { note(msg, 'Write a short reason for the member.', 'warn'); input.focus(); return; }
      if (r.started && !window.confirm(`An approval for ${r.client} was started, so the panel may already have the new date. Check the client in the panel first. Reject anyway?`)) return;
      send.disabled = true;
      try {
        await rpc('admin_reject_renewal', { p_id: r.id, p_reason: reason, p_force: r.started });
        status(`Request for ${r.client} rejected.`, 'ok');
        await loadRenewals().catch(renewFailed);
      } catch (err) {
        if (err.status === 401) { failed(err); return; }
        note(msg, err.message, 'error');
        send.disabled = false;
      }
    });
    return form;
  }

  function doneRow(r) {
    const row = el('div', 'row done');
    const who = el('span', 'who');
    who.append(el('b', '', r.client), el('small', '', `${r.package_name} · ${rs(r.price_lkr)} · ${date(r.decided_at)}`));
    const end = el('span', 'end');
    end.dataset.state = r.status === 'approved' ? 'online' : 'off';
    end.append(el('b', '', r.status === 'approved' ? 'Approved' : 'Rejected'), el('small', '', r.status === 'approved' ? `until ${until(r.approved_expiry)}` : r.reason));
    row.append(who, end);
    if (r.warning) row.append(el('p', 'hint done-warn', r.warning));
    return row;
  }

  function renderShop() {
    if (document.activeElement !== $('wa-number')) $('wa-number').value = shop.whatsapp && `+${shop.whatsapp}`;
    const add = el('button', 'btn ghost small shop-add', 'Add package');
    add.type = 'button';
    add.addEventListener('click', () => { const f = packageForm(null, renderShop); add.replaceWith(f); f.querySelector('input').focus(); });
    $('shop-rows').replaceChildren(...shop.packages.map((p) => {
      const row = el('div', 'row pack');
      const who = el('span', 'who');
      who.append(el('b', '', p.name), el('small', '', what(p) + (p.active ? '' : ' · hidden from members')));
      const edit = el('button', 'btn ghost tiny', 'Edit');
      edit.type = 'button';
      edit.addEventListener('click', () => { const f = packageForm(p, renderShop); row.replaceWith(f); f.querySelector('input').focus(); });
      row.append(who, edit);
      return row;
    }), add);
  }

  function packageForm(p, close) {
    const form = el('form', 'row pack-form');
    form.noValidate = true;
    const field = (text, value, attrs) => {
      const label = el('label', 'field');
      const input = el('input');
      Object.assign(input, attrs);
      input.value = value ?? '';
      label.append(el('span', '', text), input);
      form.append(label);
      return input;
    };
    const num = { type: 'number', min: '1', step: '1', inputMode: 'numeric' };
    const name = field('Name', p && p.name, { maxLength: 60, placeholder: 'Monthly' });
    const days = field('Days', p && p.days, num);
    const price = field('Price (Rs)', p && p.price_lkr, { ...num, step: '0.01', inputMode: 'decimal' });
    const gb = field('Data in GB (empty = no limit)', p && p.data_gb, num);
    const on = el('label', 'check');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = p ? p.active : true;
    on.append(box, el('span', '', 'Members can choose this package'));
    const msg = el('p', 'hint pack-msg');
    msg.setAttribute('role', 'status');
    const acts = el('div', 'req-acts');
    const save = el('button', 'btn small', 'Save package');
    const cancel = el('button', 'btn ghost small', 'Cancel');
    save.type = 'submit';
    cancel.type = 'button';
    cancel.addEventListener('click', close);
    acts.append(save, cancel);
    const run = async (name_, args, done) => {
      acts.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try {
        await rpc(name_, args);
        status(done, 'ok');
        await loadRenewals().catch(renewFailed);
      } catch (e) {
        if (e.status === 401) { failed(e); return; }
        note(msg, e.message, 'error');
        acts.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      }
    };
    if (p) {
      const del = el('button', 'btn danger small', 'Delete');
      del.type = 'button';
      del.addEventListener('click', () => {
        if (window.confirm(`Delete the package “${p.name}”? Requests already sent keep their price and days.`)) run('admin_delete_package', { p_id: p.id }, 'Package deleted.');
      });
      acts.append(del);
    }
    form.append(on, msg, acts);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const whole = (i) => (i.value.trim() === '' ? null : Number(i.value));
      if ([days, gb].some((i) => whole(i) !== null && !Number.isInteger(whole(i))) || [days, price, gb].some((i) => i.validity.badInput)) {
        note(msg, 'Days and data must be whole numbers.', 'warn');
        return;
      }
      run('admin_save_package', { p_id: p ? p.id : null, p_name: name.value, p_days: whole(days), p_price: whole(price), p_data_gb: whole(gb), p_active: box.checked }, 'Package saved.');
    });
    return form;
  }

  async function saveWhatsapp(e) {
    e.preventDefault();
    const btn = $('wa-save');
    btn.disabled = true;
    note($('wa-hint'), 'Saving…');
    try {
      shop.whatsapp = await rpc('admin_save_whatsapp', { p_number: $('wa-number').value });
      $('wa-number').value = shop.whatsapp && `+${shop.whatsapp}`;
      note($('wa-hint'), shop.whatsapp ? 'Saved.' : 'Saved. Members cannot renew until there is a number.', 'ok');
      renderRenewals();
    } catch (err) {
      if (err.status === 401) failed(err); else note($('wa-hint'), err.message, 'error');
    } finally { btn.disabled = false; }
  }

  /* ---------- Editor ---------- */
  function renderTabs() {
    $('tabs').replaceChildren(...PAGES.map((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tab' + (p.id === current ? ' is-active' : '');
      b.textContent = p.label;
      b.addEventListener('click', () => { current = p.id; renderTabs(); renderFields(); });
      return b;
    }));
    const page = PAGES.find((p) => p.id === current);
    $('view').href = page.path;
  }

  function field(label, value, onInput, { multiline = false, placeholder = '' } = {}) {
    const wrap = document.createElement('label');
    wrap.className = 'field';
    const span = document.createElement('span');
    span.textContent = label;
    const input = document.createElement(multiline ? 'textarea' : 'input');
    if (!multiline) input.type = 'text';
    else input.rows = 4;
    input.value = value;
    input.placeholder = placeholder;
    input.addEventListener('input', () => { onInput(input.value); markDirty(); });
    wrap.append(span, input);
    return wrap;
  }

  function button(text, cls, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  }

  function renderFields() {
    const page = PAGES.find((p) => p.id === current);
    const data = content[current];
    const out = [];

    out.push(field('Title', data.title, (v) => { data.title = v; }, { placeholder: page.label }));
    out.push(field('Text', data.text, (v) => { data.text = v; }, { multiline: true }));

    if (page.items) {
      const head = document.createElement('div');
      head.className = 'items-head';
      const h = document.createElement('h2');
      h.textContent = 'Cards';
      head.append(h, button('+ Add card', 'btn small', () => {
        data.items.push({ name: '', price: '', features: [], link: '', button: '' });
        markDirty();
        renderFields();
      }));
      out.push(head);

      if (!data.items.length) {
        const p = document.createElement('p');
        p.className = 'empty';
        p.textContent = 'No cards yet. The page shows "Coming soon."';
        out.push(p);
      }

      data.items.forEach((it, i) => {
        const card = document.createElement('div');
        card.className = 'item';
        const bar = document.createElement('div');
        bar.className = 'item-bar';
        const n = document.createElement('b');
        n.textContent = `Card ${i + 1}`;
        const move = (to) => () => {
          const [x] = data.items.splice(i, 1);
          data.items.splice(to, 0, x);
          markDirty();
          renderFields();
        };
        const up = button('↑', 'btn ghost small', move(i - 1));
        const down = button('↓', 'btn ghost small', move(i + 1));
        up.disabled = i === 0;
        down.disabled = i === data.items.length - 1;
        up.setAttribute('aria-label', 'Move up');
        down.setAttribute('aria-label', 'Move down');
        const del = button('Remove', 'btn danger small', () => {
          if (!confirm(`Remove card ${i + 1}${it.name ? ` (${it.name})` : ''}?`)) return;
          data.items.splice(i, 1);
          markDirty();
          renderFields();
        });
        bar.append(n, up, down, del);

        const grid = document.createElement('div');
        grid.className = 'item-grid';
        grid.append(
          field('Name', it.name || '', (v) => { it.name = v; }, { placeholder: 'Basic' }),
          field('Price', it.price || '', (v) => { it.price = v; }, { placeholder: 'Rs. 500 / month' }),
          field('Features (one per line)', (it.features || []).join('\n'), (v) => { it.features = v.split('\n').map((s) => s.trim()).filter(Boolean); }, { multiline: true }),
          field('Button link', it.link || '', (v) => { it.link = v.trim(); }, { placeholder: 'https://wa.me/94...' }),
          field('Button text', it.button || '', (v) => { it.button = v; }, { placeholder: 'Get it' }),
        );
        card.append(bar, grid);
        out.push(card);
      });
    }
    $('fields').replaceChildren(...out);
  }

  function markDirty() {
    dirty = true;
    status('Not saved', 'warn');
  }

  async function save() {
    const btn = $('save');
    btn.disabled = true;
    status('Saving…');
    try {
      const text = JSON.stringify(content, null, 2) + '\n';
      const blob = await gh('POST', '/git/blobs', { content: text, encoding: 'utf-8' });
      const tree = await gh('POST', '/git/trees', { base_tree: head.tree, tree: [{ path: FILE, mode: '100644', type: 'blob', sha: blob.sha }] });
      const commit = await gh('POST', '/git/commits', { message: 'Update site content from admin', tree: tree.sha, parents: [head.commit] });
      await gh('PATCH', `/git/refs/heads/${BRANCH}`, { sha: commit.sha, force: false });
      head = { commit: commit.sha, tree: tree.sha };
      dirty = false;
      status('Saved. Live in about 30 seconds.', 'ok');
    } catch (e) {
      if (e.status === 401) status(e.message, 'error');
      else status(e.status === 422 ? 'The site changed since you opened this page. Reload and try again.' : e.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  $('google').addEventListener('click', googleSignIn);
  $('signout').addEventListener('click', async () => {
    if (dirty && !confirm('You have changes that are not saved. Sign out anyway?')) return;
    await signOut();
    content = null;
    members = null;
    vpn = null;
    renewals = null;
    shop = null;
    $('renew').hidden = true;
    $('renew-rows').replaceChildren();
    $('renew-done').replaceChildren();
    $('vpn-count').hidden = true;
    open = null;
    dirty = false;
    showSignIn();
  });
  $('save').addEventListener('click', save);
  document.querySelectorAll('.section-btn').forEach((b) => b.addEventListener('click', () => show(b.dataset.section)));
  $('add-form').addEventListener('submit', addPurchase);
  $('add-who').addEventListener('input', whoHint);
  $('add-amount').addEventListener('input', pointsHint);
  $('add-product').addEventListener('change', pointsHint);
  $('search').addEventListener('input', () => members && renderRows());
  $('reload').addEventListener('click', () => loadMembers().catch(failed));
  $('renew-reload').addEventListener('click', () => loadRenewals().catch(renewFailed));
  $('shop-open').addEventListener('click', () => {
    $('shop').hidden = !$('shop').hidden;
    $('shop-open').setAttribute('aria-expanded', String(!$('shop').hidden));
  });
  $('wa-form').addEventListener('submit', saveWhatsapp);
  $('vpn-reload').addEventListener('click', () => loadVpn().catch(failed));
  $('vpn-panel').addEventListener('click', () => { xuiForm($('xui').hidden); if (!$('xui').hidden) $('xui-url').focus(); });
  $('xui-form').addEventListener('submit', saveXui);
  $('vpn-search').addEventListener('input', () => vpn && renderVpn());
  document.querySelectorAll('#vpn-filters .tab').forEach((b) => b.addEventListener('click', () => {
    vpnFilter = b.dataset.filter;
    document.querySelectorAll('#vpn-filters .tab').forEach((t) => t.classList.toggle('is-active', t === b));
    if (vpn) renderVpn();
  }));
  window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

  const redirectError = fromRedirect();
  if (readSession()) start(); else showSignIn(redirectError);
})();
