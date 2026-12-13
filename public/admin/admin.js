// Quartz Eon admin. Sign in with Google (Supabase Auth). Saves go through the
// Supabase Edge Function "github", which holds the GitHub token on the server and
// only accepts the owner's Google account. Every save is one commit to
// public/content.json; Cloudflare Pages puts it live about 30 seconds later.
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

  async function start() {
    $('signin').hidden = true;
    try {
      await load();
      $('editor').hidden = false;
      $('signout').hidden = false;
      renderTabs();
      renderFields();
    } catch (e) {
      if (e.status === 401) { writeSession(null); showSignIn(e.message); }
      else status(e.message, 'error');
    }
  }

  function showSignIn(err = '') {
    status('');
    $('editor').hidden = true;
    $('signout').hidden = true;
    $('signin').hidden = false;
    $('signin-error').textContent = err;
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
    dirty = false;
    showSignIn();
  });
  $('save').addEventListener('click', save);
  window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

  const redirectError = fromRedirect();
  if (readSession()) start(); else showSignIn(redirectError);
})();
