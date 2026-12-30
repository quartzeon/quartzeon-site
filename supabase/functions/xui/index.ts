// Supabase Edge Function "xui": the only place that talks to the 3x-ui panel.
// It reads the clients for the admin page and the member's card. The one thing it changes on the panel is a
// client's expiry date and data limit, when an admin approves a renewal (supabase/vpn_renewals.sql).
//
// Where the panel is:
//   Best: the admin pastes the panel link and API token on the admin page (VPN tab > Panel connection).
//   POST {url, token} tests them on the panel and only then saves them in public.xui_config
//   (supabase/xui_config.sql). The token is never sent back to the page.
//   Fallback, if nothing is saved: these function secrets
//     XUI_URL    the panel address with its secret path, e.g. https://vpn.example.com:2053/abcd1234
//     XUI_TOKEN  the panel's API token (3x-ui v3.0.2+, Settings > Security > API Token)
//     XUI_USER   panel username  } only for older panels
//     XUI_PASS   panel password  } with no API token
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are given to every function by Supabase.
//
// Only a signed-in admin (public.is_admin() in supabase/admin.sql) gets an answer,
// except GET ?mine=1: any signed-in member gets their own linked clients (supabase/vpn_links.sql),
// with only the few fields their card shows, and POST {action: 'link', client}: the member gets the VPN
// links of one of their own linked clients.
// Admin: POST {action: 'approve', id} approves a renewal request.

const ORIGINS = ['https://quartzeon.com', 'https://www.quartzeon.com', 'http://localhost:5173'];

function cors(origin: string | null) {
  return {
    'Access-Control-Allow-Origin': origin && ORIGINS.includes(origin) ? origin : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin',
  };
}

function reply(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(origin), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

// The panel client names linked to the signed-in member, or null when the sign-in is not valid.
async function myClients(auth: string): Promise<string[] | null> {
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/my_vpn_clients`, {
    method: 'POST',
    headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY')!, Authorization: auth, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) return null;
  const list = await res.json().catch(() => null);
  return Array.isArray(list) ? list.map(String) : null;
}

async function isAdmin(auth: string) {
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/is_admin`, {
    method: 'POST',
    headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY')!, Authorization: auth, 'Content-Type': 'application/json' },
    body: '{}',
  });
  return res.ok && (await res.json()) === true;
}

type Config = { url: string; token: string };

function db(path: string, init: RequestInit = {}) {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  return fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
}

// The panel saved from the admin page, or else the function secrets.
async function config(): Promise<Config & { saved: boolean }> {
  const res = await db('xui_config?id=eq.1&select=url,token');
  const row = res.ok ? ((await res.json()) as Config[])[0] : undefined;
  if (row?.url) return { url: row.url, token: row.token ?? '', saved: true };
  return { url: Deno.env.get('XUI_URL') ?? '', token: (Deno.env.get('XUI_TOKEN') ?? '').trim(), saved: false };
}

function cleanUrl(raw: unknown) {
  let url = String(raw ?? '').trim().replace(/\/+$/, '').replace(/\/panel(\/.*)?$/, '');
  if (!/^https?:\/\/[^\s/]+/i.test(url)) return '';
  try { new URL(url); } catch { return ''; }
  return url;
}

// Log in to the panel and return its session cookie.
async function login(base: string) {
  const res = await fetch(`${base}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ username: Deno.env.get('XUI_USER') ?? '', password: Deno.env.get('XUI_PASS') ?? '' }),
    redirect: 'manual',
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) throw new Error('Could not sign in to the 3x-ui panel. Check XUI_URL, XUI_USER and XUI_PASS.');
  const cookies = res.headers.getSetCookie().map((c) => c.split(';')[0]).filter(Boolean);
  if (!cookies.length) throw new Error('The 3x-ui panel gave no session.');
  return cookies.join('; ');
}

// With an API token the panel takes it as a Bearer header; otherwise sign in for a session cookie.
async function access(base: string, token: string): Promise<Record<string, string>> {
  if (token) return { Authorization: `Bearer ${token}` };
  return { Cookie: await login(base) };
}

async function panel(base: string, auth: Record<string, string>, method: string, path: string, body?: unknown) {
  let res: Response;
  try {
    const headers: Record<string, string> = { ...auth, Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    res = await fetch(`${base}${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error('Could not reach the 3x-ui panel. Check the panel link, and that the panel is open to the internet.');
  }
  if (res.status === 401 || res.status === 403) throw new Error('The 3x-ui panel refused the API token. Check the token in Panel connection.');
  if (res.status === 404) throw new Error('No 3x-ui panel API at this link. Copy the link from the browser while the panel is open, with its secret path.');
  if (res.status >= 300 && res.status < 400) throw new Error('The 3x-ui panel did not take the API token (it asked to sign in). Check the panel link and token.');
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) throw new Error(`3x-ui ${path} failed (${res.status}).`);
  return data.obj;
}

type Stat = { email: string; up: number; down: number; total: number; expiryTime: number; enable: boolean; lastOnline?: number };

type Client = {
  email: string; inbound: string; inboundEnabled: boolean; enabled: boolean; up: number; down: number;
  limit: number; expiry: number; limitIp: number; comment: string; tgId: string; online: boolean; lastOnline: number;
};

// Every client on the panel, with its use, limits and whether it is online.
async function readClients(base: string, pauth: Record<string, string>, inbounds?: Record<string, any>[]): Promise<Client[]> {
  inbounds = inbounds ?? await panel(base, pauth, 'GET', '/panel/api/inbounds/list');
  // The online list moved between panel versions; try both places.
  let online: string[] = [];
  for (const path of ['/panel/api/inbounds/onlines', '/panel/api/clients/onlines']) {
    try {
      const list = await panel(base, pauth, 'POST', path);
      if (Array.isArray(list)) { online = list.map(String); break; }
    } catch { /* try the next one */ }
  }
  const now = Date.now();

  const clients: Client[] = [];
  for (const ib of inbounds ?? []) {
    // Newer panels (v3) send settings as an object, older ones as JSON text.
    let settings: { clients?: Record<string, unknown>[] } = {};
    if (ib.settings && typeof ib.settings === 'object') settings = ib.settings;
    else { try { settings = JSON.parse(ib.settings || '{}'); } catch { /* keep empty */ } }
    const stats = new Map<string, Stat>((ib.clientStats ?? []).map((s: Stat) => [s.email, s]));
    for (const c of settings.clients ?? []) {
      const email = String(c.email ?? '');
      const s = stats.get(email);
      clients.push({
        email,
        inbound: ib.remark || `${ib.protocol}:${ib.port}`,
        inboundEnabled: !!ib.enable,
        enabled: s ? !!s.enable && c.enable !== false : c.enable !== false,
        up: s?.up ?? 0,
        down: s?.down ?? 0,
        limit: Number(c.totalGB ?? s?.total ?? 0), // bytes, 0 = no limit
        expiry: Number(c.expiryTime ?? s?.expiryTime ?? 0), // ms; 0 = never; below 0 = days counted from first use
        limitIp: Number(c.limitIp ?? 0),
        comment: String(c.comment ?? ''),
        tgId: c.tgId ? String(c.tgId) : '',
        // Also count anyone the panel saw in the last 2 minutes.
        online: online.includes(email) || (Number(s?.lastOnline) > 0 && now - Number(s?.lastOnline) < 120000),
        lastOnline: Number(s?.lastOnline ?? 0),
      });
    }
  }
  return clients;
}

// ---------- renewals ----------
const DAY = 86400000;
const GB = 1024 ** 3;

type Renewal = {
  id: string; client_email: string; days: number; data_gb: number | null; status: string; warning: string | null;
  before_expiry: number | null; before_total: number | null; target_expiry: number | null; target_total: number | null;
  approved_expiry: number | null;
};
type Held = { expiry: number; total: number; used: number; enabled: boolean; resets: boolean; inboundIds: number[] };

// What the panel holds for one client right now.
async function readClient(base: string, pauth: Record<string, string>, email: string): Promise<Held> {
  const got = await panel(base, pauth, 'GET', `/panel/api/clients/get?email=${encodeURIComponent(email)}`);
  const c = got?.client;
  if (!c || c.email !== email) throw new Error(`The panel has no client called ${email}.`);
  return {
    expiry: Number(c.expiryTime ?? 0),
    total: Number(c.totalGB ?? 0),
    used: Number(got.usedTraffic ?? 0),
    enabled: c.enable !== false,
    resets: (!!c.trafficReset && c.trafficReset !== 'never') || Number(c.reset ?? 0) > 0,
    inboundIds: (got.inboundIds ?? []).map(Number),
  };
}

// The new expiry and data limit. Panel dates: above 0 = a date, 0 = never ends, below 0 = days counted from first use.
export function renewed(now: number, held: Held, days: number, dataGb: number | null) {
  const expiry = held.expiry > 0 ? Math.max(now, held.expiry) + days * DAY
    : held.expiry < 0 ? held.expiry - days * DAY // still not started: more days, same rule
    : 0;                                         // never ends: leave it so
  let total = 0; // no data limit
  if (dataGb) {
    const active = held.expiry <= 0 || held.expiry > now;
    // The use counter is not reset, so the new data goes on top of what is left (or of what was used).
    if (held.resets) total = dataGb * GB;
    else total = (active && held.total > 0 ? Math.max(held.total, held.used) : held.used) + dataGb * GB;
  }
  return { expiry, total };
}

async function rpc(name: string, args: unknown): Promise<Renewal> {
  const res = await db(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message ?? `Saving failed (${res.status}).`);
  return data;
}

// Approve a request. Safe to press twice or to try again after a failure: the new values are saved
// before the panel is touched, and every later try writes those same values.
async function approve(id: string, admin: string | null) {
  const found = await db(`vpn_renewals?id=eq.${id}&select=*`);
  let row = found.ok ? ((await found.json()) as Renewal[])[0] : undefined;
  if (!row) throw new Error('That request is gone. Reload the page.');
  if (row.status === 'approved') return { ok: true, already: true, expiry: row.approved_expiry, warning: row.warning };
  if (row.status !== 'waiting') throw new Error(`This request is already ${row.status}.`);

  const cfg = await config();
  const base = cleanUrl(cfg.url);
  if (!base) throw new Error('The 3x-ui panel is not connected yet.');
  const pauth = await access(base, cfg.token);

  const email = row.client_email;
  let held = await readClient(base, pauth, email);
  if (row.target_expiry === null && held.expiry === 0 && held.total === 0) {
    throw new Error('This client has no end date and no data limit, so there is nothing to renew. Reject the request.');
  }
  const next = renewed(Date.now(), held, row.days, row.data_gb);
  row = await rpc('vpn_renewal_start', {
    p_id: id, p_before_expiry: held.expiry, p_before_total: held.total, p_expiry: next.expiry, p_total: next.total,
  });
  if (row.status === 'approved') return { ok: true, already: true, expiry: row.approved_expiry, warning: row.warning };
  if (row.status !== 'waiting') throw new Error(`This request is already ${row.status}.`);

  const target = { expiry: Number(row.target_expiry), total: Number(row.target_total) };
  const same = (h: Held, expiry: number, total: number) => h.expiry === expiry && h.total === total;
  if (!same(held, target.expiry, target.total)) {
    if (!same(held, Number(row.before_expiry), Number(row.before_total))) {
      throw new Error('This client was changed in the panel after the approval was started. Nothing more was added. Check its date in the panel, then reject this request or set the client by hand.');
    }
    // Only these two are sent: the panel keeps every setting that is left out (key, flow, limits, notes), and it
    // switches the client back on by itself if it was only off because the plan had ended.
    await panel(base, pauth, 'POST', `/panel/api/clients/update?email=${encodeURIComponent(email)}`, {
      expiryTime: target.expiry, totalGB: target.total,
    });
    held = await readClient(base, pauth, email);
    if (!same(held, target.expiry, target.total)) {
      throw new Error('The panel did not keep the new date. The request is not approved; press Approve to try again.');
    }
  }

  const notes: string[] = [];
  if (!held.enabled) notes.push('The client is still switched off in the panel. Switch it on there.');
  if (held.expiry === 0) notes.push('This client has no end date, so only its data limit changed.');
  try {
    const inbounds = await panel(base, pauth, 'GET', '/panel/api/inbounds/list');
    for (const ib of inbounds ?? []) {
      const ends = Number(ib.expiryTime ?? 0);
      if (held.inboundIds.includes(Number(ib.id)) && ends > 0 && held.expiry > ends) {
        notes.push(`The new date is after "${ib.remark}" itself ends (${new Date(ends).toLocaleDateString('en-GB', { timeZone: 'Asia/Colombo', day: 'numeric', month: 'short', year: 'numeric' })}). Extend it in the panel before then.`);
      }
    }
  } catch { /* the renewal itself worked */ }
  const warning = notes.join(' ') || null;
  await rpc('vpn_renewal_finish', { p_id: id, p_expiry: held.expiry, p_warning: warning, p_admin: admin });
  return { ok: true, expiry: held.expiry, warning };
}

// ---------- VPN links ----------
const MAIN_HOST = 'vpn.quartzeon.com';
const CDN_HOST = 'cdn.quartzeon.com';

// Takes the links the panel made and gives back only the two kinds we hand out, always on our own names:
// the main one (Reality) and the backup through the CDN (WebSocket + TLS). Never a server address.
export function memberLinks(raw: unknown) {
  const out: { kind: 'main' | 'backup'; url: string }[] = [];
  for (const line of Array.isArray(raw) ? raw : []) {
    const m = /^vless:\/\/([^@/?#]+)@(\[[^\]]+\]|[^:/?#]+):(\d+)\/?\?([^#]*)/.exec(String(line));
    if (!m) continue;
    const q = new URLSearchParams(m[4]);
    let kind: 'main' | 'backup', host: string;
    if (q.get('security') === 'reality' && m[3] === '443') {
      kind = 'main';
      host = MAIN_HOST;
    } else if (q.get('type') === 'ws') {
      kind = 'backup';
      host = CDN_HOST;
      q.set('security', 'tls');
      q.set('sni', CDN_HOST);
      q.set('host', CDN_HOST);
      q.delete('flow');
    } else continue;
    const url = `vless://${m[1]}@${host}:443?${q.toString().replace(/\+/g, '%20')}#${encodeURIComponent(kind === 'main' ? 'Quartz VPN' : 'Quartz VPN backup')}`;
    if (!out.some((l) => l.url === url)) out.push({ kind, url });
  }
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'main' ? -1 : 1));
}

// The user id in a sign-in token. Only used after Supabase itself has accepted the token.
function userId(auth: string): string | null {
  try {
    const part = auth.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part)).sub ?? null;
  } catch { return null; }
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== 'GET' && req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405, origin);

  const auth = req.headers.get('Authorization') ?? '';

  // A member's own VPN, for their card.
  if (req.method === 'GET' && new URL(req.url).searchParams.has('mine')) {
    const names = auth.startsWith('Bearer ') ? await myClients(auth) : null;
    if (!names) return reply({ error: 'Sign in first.' }, 401, origin);
    if (!names.length) return reply({ clients: [] }, 200, origin);
    const cfg = await config();
    const base = cleanUrl(cfg.url);
    if (!base) return reply({ clients: [], error: 'VPN details are not available right now.' }, 200, origin);
    try {
      const all = await readClients(base, await access(base, cfg.token));
      // A client can be on more than one inbound (main and CDN); the card shows it once.
      const own = new Map<string, Client>();
      for (const c of all) {
        if (!names.includes(c.email)) continue;
        const had = own.get(c.email);
        own.set(c.email, had ? { ...had, inboundEnabled: had.inboundEnabled || c.inboundEnabled, enabled: had.enabled || c.enabled, online: had.online || c.online } : c);
      }
      const clients = [...own.values()]
        .map((c) => ({
          name: c.email,
          used: c.up + c.down,
          limit: c.limit,
          expiry: c.expiry,
          enabled: c.enabled && c.inboundEnabled,
          online: c.online,
        }));
      return reply({ clients, at: Date.now() }, 200, origin);
    } catch {
      return reply({ clients: [], error: 'VPN details are not available right now.' }, 200, origin);
    }
  }

  const body = req.method === 'POST' ? await req.json().catch(() => null) ?? {} : {};

  // A member's own VPN links, only when they ask to see them.
  if (body.action === 'link') {
    const names = auth.startsWith('Bearer ') ? await myClients(auth) : null;
    if (!names) return reply({ error: 'Sign in first.' }, 401, origin);
    const name = String(body.client ?? '');
    if (!names.includes(name)) return reply({ error: 'That plan is not linked to your account.' }, 403, origin);
    try {
      if (/[/\\]/.test(name)) throw new Error('name');
      const cfg = await config();
      const base = cleanUrl(cfg.url);
      const links = memberLinks(await panel(base, await access(base, cfg.token), 'GET', `/panel/api/clients/links/${encodeURIComponent(name)}`));
      if (!links.length) throw new Error('none');
      return reply({ links }, 200, origin);
    } catch {
      return reply({ error: 'Your VPN link is not available right now. Try again later.' }, 502, origin);
    }
  }

  if (!auth.startsWith('Bearer ') || !(await isAdmin(auth))) return reply({ error: 'Admins only.' }, 401, origin);

  if (body.action === 'approve') {
    const id = String(body.id ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return reply({ error: 'That request is gone. Reload the page.' }, 400, origin);
    try {
      return reply(await approve(id, userId(auth)), 200, origin);
    } catch (e) {
      return reply({ error: e instanceof Error ? e.message : String(e) }, 502, origin);
    }
  }
  if (body.action) return reply({ error: 'Unknown action.' }, 400, origin);

  // Save a new panel link and token, but only after the panel accepts them.
  if (req.method === 'POST') {
    const url = cleanUrl(body.url);
    const token = String(body.token ?? '').trim();
    if (!url) return reply({ error: 'Paste the panel link, starting with https:// (with its secret path).' }, 400, origin);
    if (!token) return reply({ error: 'Paste the API token from the panel (Settings > Security > API Token).' }, 400, origin);
    try {
      const inbounds = await panel(url, { Authorization: `Bearer ${token}` }, 'GET', '/panel/api/inbounds/list');
      const res = await db('xui_config', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ id: 1, url, token, updated_at: new Date().toISOString() }),
      });
      if (!res.ok) return reply({ error: `The panel works, but saving failed (${res.status}). Run supabase/xui_config.sql first.` }, 500, origin);
      return reply({ ok: true, url, inbounds: (inbounds ?? []).length }, 200, origin);
    } catch (e) {
      return reply({ error: e instanceof Error ? e.message : String(e) }, 400, origin);
    }
  }

  const cfg = await config();
  const base = cleanUrl(cfg.url);
  if (!base) return reply({ needsSetup: true, error: 'The 3x-ui panel is not connected yet. Paste its link and API token in Panel connection.' }, 200, origin);

  try {
    const pauth = await access(base, cfg.token);
    const inbounds = await panel(base, pauth, 'GET', '/panel/api/inbounds/list');
    const clients = await readClients(base, pauth, inbounds);
    return reply({
      inbounds: (inbounds ?? []).map((ib: Record<string, unknown>) => ({ remark: ib.remark, protocol: ib.protocol, port: ib.port, enabled: !!ib.enable })),
      clients,
      panel: { url: base, saved: cfg.saved },
      at: Date.now(),
    }, 200, origin);
  } catch (e) {
    return reply({ error: e instanceof Error ? e.message : String(e), panel: { url: base, saved: cfg.saved } }, 502, origin);
  }
});
