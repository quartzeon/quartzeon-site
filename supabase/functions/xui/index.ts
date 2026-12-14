// Supabase Edge Function "xui": reads the VPN clients from the 3x-ui panel for the admin page.
// Read only: it never changes anything on the panel.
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
// with only the few fields their card shows.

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

async function panel(base: string, auth: Record<string, string>, method: string, path: string) {
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { method, headers: { ...auth, Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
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
      const clients = all
        .filter((c) => names.includes(c.email))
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

  if (!auth.startsWith('Bearer ') || !(await isAdmin(auth))) return reply({ error: 'Admins only.' }, 401, origin);

  // Save a new panel link and token, but only after the panel accepts them.
  if (req.method === 'POST') {
    const body = await req.json().catch(() => ({}));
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
