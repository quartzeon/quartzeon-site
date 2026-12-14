// Supabase Edge Function "xui": reads the VPN clients from the 3x-ui panel for the admin page.
// Read only: it never changes anything on the panel.
//
// Secrets (Supabase dashboard > Edge Functions > Secrets):
//   XUI_URL    the panel address with its secret path, e.g. https://vpn.example.com:2053/abcd1234
//   XUI_TOKEN  the panel's API token (3x-ui v3.0.2+, Settings > Security > API Token). Best: no password needed.
//   XUI_USER   panel username  } only for older panels
//   XUI_PASS   panel password  } with no API token
// SUPABASE_URL and SUPABASE_ANON_KEY are given to every function by Supabase.
//
// Only a signed-in admin (public.is_admin() in supabase/admin.sql) gets an answer.

const ORIGINS = ['https://quartzeon.com', 'https://www.quartzeon.com', 'http://localhost:5173'];

function cors(origin: string | null) {
  return {
    'Access-Control-Allow-Origin': origin && ORIGINS.includes(origin) ? origin : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Vary': 'Origin',
  };
}

function reply(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(origin), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function isAdmin(auth: string) {
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/is_admin`, {
    method: 'POST',
    headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY')!, Authorization: auth, 'Content-Type': 'application/json' },
    body: '{}',
  });
  return res.ok && (await res.json()) === true;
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
async function access(base: string): Promise<Record<string, string>> {
  const token = (Deno.env.get('XUI_TOKEN') ?? '').trim();
  if (token) return { Authorization: `Bearer ${token}` };
  return { Cookie: await login(base) };
}

async function panel(base: string, auth: Record<string, string>, method: string, path: string) {
  const res = await fetch(`${base}${path}`, { method, headers: { ...auth, Accept: 'application/json' }, redirect: 'manual' });
  if (res.status === 401 || res.status === 403) throw new Error('The 3x-ui panel refused the API token or session. Check XUI_TOKEN (or XUI_USER and XUI_PASS).');
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) throw new Error(`3x-ui ${path} failed (${res.status}).`);
  return data.obj;
}

type Stat = { email: string; up: number; down: number; total: number; expiryTime: number; enable: boolean; lastOnline?: number };

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== 'GET') return reply({ error: 'Method not allowed' }, 405, origin);

  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ') || !(await isAdmin(auth))) return reply({ error: 'Admins only.' }, 401, origin);

  const base = (Deno.env.get('XUI_URL') ?? '').replace(/\/+$/, '');
  if (!base) return reply({ error: 'XUI_URL is not set in the Supabase function secrets.' }, 500, origin);

  try {
    const pauth = await access(base);
    const inbounds = await panel(base, pauth, 'GET', '/panel/api/inbounds/list');
    let online: string[] = [];
    try { online = (await panel(base, pauth, 'POST', '/panel/api/inbounds/onlines')) ?? []; } catch { /* older panels */ }

    const clients = [];
    for (const ib of inbounds ?? []) {
      let settings: { clients?: Record<string, unknown>[] } = {};
      try { settings = JSON.parse(ib.settings || '{}'); } catch { /* keep empty */ }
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
          online: online.includes(email),
          lastOnline: s?.lastOnline ?? 0,
        });
      }
    }
    return reply({
      inbounds: (inbounds ?? []).map((ib: Record<string, unknown>) => ({ remark: ib.remark, protocol: ib.protocol, port: ib.port, enabled: !!ib.enable })),
      clients,
      at: Date.now(),
    }, 200, origin);
  } catch (e) {
    return reply({ error: e instanceof Error ? e.message : String(e) }, 502, origin);
  }
});
