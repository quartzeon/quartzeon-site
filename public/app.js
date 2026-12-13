/* ---------- Dot grid: dots near the mouse light up, then fade back ---------- */
(() => {
  const cv = document.querySelector('.bg-dots');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const GAP = 16, R = 1;
  const RADIUS = 120;            // how far from the mouse dots light up
  // animate on every device (phones too); only "reduce motion" keeps it still
  const live = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, dpr = 1, dots = [];
  let mx = -9999, my = -9999, raf = 0;

  function build() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = innerWidth; H = innerHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    dots = [];
    for (let y = GAP / 2; y < H + GAP; y += GAP)
      for (let x = GAP / 2; x < W + GAP; x += GAP)
        dots.push({ x, y, g: 0,
          k: 0.75 + Math.random() * 0.5 });   // a little uneven, not a perfect circle
    draw();
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,.4)';
    ctx.beginPath();
    for (const d of dots) {
      if (d.g > 0.02) continue;
      ctx.moveTo(d.x + R, d.y);
      ctx.arc(d.x, d.y, R, 0, Math.PI * 2);
    }
    ctx.fill();
    // lit dots: same size, just brighter
    ctx.fillStyle = '#fff';
    for (const d of dots) {
      if (d.g <= 0.02) continue;
      ctx.globalAlpha = 0.4 + d.g * 0.6;
      ctx.beginPath(); ctx.arc(d.x, d.y, R, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function step() {
    let moving = false;
    for (const d of dots) {
      const dist = Math.hypot(d.x - mx, d.y - my);
      const reach = RADIUS * d.k;
      let t = 0;
      if (dist < reach) { const f = 1 - dist / reach; t = f * f * (3 - 2 * f); }
      d.g += (t - d.g) * (t > d.g ? 0.25 : 0.06);   // light up fast, fade slowly
      if (Math.abs(t - d.g) > 0.004) moving = true;
    }
    draw();
    raf = moving ? requestAnimationFrame(step) : 0;
  }
  const wake = () => { if (!raf) raf = requestAnimationFrame(step); };

  build();
  addEventListener('resize', build);
  if (!live) return;
  const at = e => { mx = e.clientX; my = e.clientY; wake(); };
  addEventListener('pointermove', at, { passive: true });
  addEventListener('pointerdown', at, { passive: true });
  const away = () => { mx = my = -9999; wake(); };
  document.addEventListener('pointerleave', away);
  addEventListener('pointerup', e => { if (e.pointerType !== 'mouse') away(); });
  addEventListener('pointercancel', away);
})();

/* ---------- Footer: "Quartz." drawn out of dots, with glints drifting down through it ---------- */
(() => {
  const cv = document.querySelector('.footer-word');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const yr = document.querySelector('.footer .year');
  if (yr) yr.textContent = new Date().getFullYear();

  const WORD = 'Quartz.';
  // animate on every device (phones too); only "reduce motion" keeps it still
  const live = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, dots = [], mx = -9999, my = -9999, raf = 0, t0 = performance.now();
  let last = 0;

  function build() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = cv.clientWidth;
    if (!W) return;

    // about half the width on big screens, nearly full width on phones so it stays readable
    const font = s => `800 ${s}px "Segoe UI Variable Display","Segoe UI",system-ui,sans-serif`;
    const meas = document.createElement('canvas').getContext('2d');
    meas.font = font(100);
    const frac = W < 520 ? 0.94 : W < 900 ? 0.72 : 0.55;
    const size = Math.floor(100 * W / meas.measureText(WORD).width * frac);
    meas.font = font(size);
    const m = meas.measureText(WORD);
    const top = m.actualBoundingBoxAscent, bot = m.actualBoundingBoxDescent;
    const pad = Math.round(size * 0.06);
    H = Math.ceil(top + bot + pad * 2);
    cv.style.height = H + 'px';
    cv.width = W * dpr; cv.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const off = document.createElement('canvas');
    off.width = W; off.height = H;
    const o = off.getContext('2d');
    o.font = font(size);
    o.textBaseline = 'alphabetic';
    o.fillStyle = '#fff';
    o.fillText(WORD, (W - m.width) / 2, pad + top);
    const img = o.getImageData(0, 0, W, H).data;

    const step = Math.max(3, Math.round(size / 36));   // spacing of the dots (tighter on small words)
    STEP = step;
    dots = [];
    for (let y = 0; y < H; y += step)
      for (let x = 0; x < W; x += step) {
        if (img[(y * W + x) * 4 + 3] < 128) continue;
        if (Math.random() < 0.05) continue;              // a few gaps, like scattered sand
        const big = Math.random() < 0.08;
        dots.push({
          x: x + (Math.random() - 0.5) * step * 0.6,
          y: y + (Math.random() - 0.5) * step * 0.6,
          r: big ? 1.4 + Math.random() * 0.9 : 0.8 + Math.random() * 0.8,
          a: big ? 1 : 0.5 + Math.random() * 0.35,
          ph: Math.random() * Math.PI * 2,
          ox: 0, oy: 0, k: 0.5 + Math.random() * 0.9, sp: 0.06 + Math.random() * 0.1
        });
      }
    draw(performance.now());
  }

  // sparkles that drift down: a little glint slides down through the letters,
  // lighting the dots it passes so they twinkle on and then fade behind it
  let sparks = [], spawnIn = 0, STEP = 5;
  function sparkle(dt) {
    spawnIn -= dt;
    if (spawnIn <= 0 && dots.length) {
      const d = dots[(Math.random() * dots.length) | 0];
      sparks.push({ x: d.x, y: d.y, vy: STEP * (4 + Math.random() * 5), life: 1.6 + Math.random() * 1.8 });
      spawnIn = 0.12 + Math.random() * 0.25;
    }
    sparks = sparks.filter(p => (p.life -= dt) > 0 && p.y < H + 10);
    for (const p of sparks) {
      p.y += p.vy * dt;
      for (const d of dots) {
        const dx = d.x - p.x, dy = d.y - p.y;
        const rx = STEP * 0.8, ry = STEP * 0.6;
        if (dx > -rx && dx < rx && dy > -ry && dy < ry) {
          const on = Math.min(1, p.life) * (1 - Math.abs(dx) / rx);
          if (on > (d.lit || 0)) { d.lit = on; d.fade = 0.9 + Math.random() * 0.8; }
        }
      }
    }
    for (const d of dots) if (d.lit > 0) d.lit = Math.max(0, d.lit - dt * d.fade);
  }

  function draw(now) {
    const t = (now - t0) / 1000;
    ctx.clearRect(0, 0, W, H);
    for (const d of dots) {
      const tw = 0.75 + 0.25 * Math.sin(t * 0.8 + d.ph);   // soft twinkle
      const L = d.lit || 0;
      const x = d.x + d.ox, y = d.y + d.oy;
      ctx.globalAlpha = Math.min(1, d.a * tw + L * 0.9);
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x, y, d.r, 0, Math.PI * 2);
      ctx.fill();
      if (L > 0.05) {                                      // soft glint around a sparkling dot
        ctx.globalAlpha = L * 0.35;
        ctx.beginPath();
        ctx.arc(x, y, d.r * 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0); last = now;
    sparkle(dt);
    if (live) {
      for (const d of dots) {
        let tx = 0, ty = 0;
        const dx = d.x - mx, dy = d.y - my, dist = Math.hypot(dx, dy);
        const reach = 70 * (0.75 + d.k * 0.35);
        if (dist < reach && dist > 0.01) {
          const f = 1 - dist / reach;
          const s = f * f * (3 - 2 * f) * 18 * d.k;
          tx = dx / dist * s; ty = dy / dist * s;
        }
        d.ox += (tx - d.ox) * d.sp;
        d.oy += (ty - d.oy) * d.sp;
      }
    }
    draw(now);
    raf = requestAnimationFrame(frame);
  }

  // only animate while the footer is on screen
  new IntersectionObserver(([e]) => {
    if (!live) return;                        // reduce motion: stays still
    if (e.isIntersecting) { if (!raf) raf = requestAnimationFrame(frame); }
    else { cancelAnimationFrame(raf); raf = 0; last = 0; }
  }).observe(cv);

  const at = e => {
    const b = cv.getBoundingClientRect();
    mx = e.clientX - b.left; my = e.clientY - b.top;
  };
  addEventListener('pointermove', at, { passive: true });
  addEventListener('pointerdown', at, { passive: true });   // a finger tap on a phone
  const away = () => { mx = my = -9999; };
  document.addEventListener('pointerleave', away);
  addEventListener('pointerup', e => { if (e.pointerType !== 'mouse') away(); });
  addEventListener('pointercancel', away);
  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(build, 150); });
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(build);
})();

/* ---------- Quartz Points card: points from VPN purchases (sign-in lives on /login) ---------- */
const Points = (() => {
  // tiers by points; points themselves are worked out in Supabase (my_points)
  const TIERS = [
    { name: 'Bronze', at: 0 },
    { name: 'Silver', at: 500 },
    { name: 'Gold', at: 1500 },
    { name: 'Platinum', at: 5000 },
  ];
  const auth = window.QEAuth;

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const NS = 'http://www.w3.org/2000/svg';
  const badgeIcon = document.createElementNS(NS, 'svg');
  badgeIcon.setAttribute('viewBox', '0 0 24 24');
  badgeIcon.setAttribute('aria-hidden', 'true');
  const crown = document.createElementNS(NS, 'path');
  crown.setAttribute('d', 'M4 8l4 3.5L12 5l4 6.5L20 8l-1.6 10H5.6z');
  badgeIcon.append(crown);

  const card = el('section', 'pts');
  card.setAttribute('aria-label', 'Quartz Points');
  const top = el('div', 'pts-top');
  const badge = el('div', 'pts-badge');
  badge.append(badgeIcon);
  const head = el('div', 'pts-head');
  const who = el('p', 'pts-who');
  head.append(el('h2', 'pts-title', 'Quartz Points'), who);
  const tier = el('span', 'pts-tier');
  top.append(badge, head, tier);

  const bal = el('div', 'pts-bal');
  const num = el('span', 'pts-num', '0');
  bal.append(num, el('span', 'pts-unit', 'points'));

  const bar = el('div', 'pts-bar');
  const fill = el('div', 'pts-fill');
  bar.append(fill);
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  const next = el('p', 'pts-next');
  card.append(top, bal, bar, next);

  function paint(name, p) {
    let i = 0;
    while (i + 1 < TIERS.length && p >= TIERS[i + 1].at) i++;
    const cur = TIERS[i], nx = TIERS[i + 1];
    const pct = nx ? Math.min(100, ((p - cur.at) / (nx.at - cur.at)) * 100) : 100;
    num.textContent = p.toLocaleString('en-US');
    tier.textContent = cur.name;
    fill.style.width = pct + '%';
    bar.setAttribute('aria-valuenow', String(Math.round(pct)));
    who.textContent = name || 'Buy a VPN to start earning points';
    next.textContent = !p ? 'Every Rs 100 on a VPN gives you 10 points'
      : nx ? `${(nx.at - p).toLocaleString('en-US')} points to ${nx.name}` : 'Top tier reached';
  }

  paint('', 0);
  if (auth && auth.signedIn()) {
    Promise.all([auth.user(), auth.points()]).then(([u, p]) => { if (u) paint(u.name, p); });
  }
  return { card };
})();

/* ---------- Pages: Home, VPN, VPS, Accounts (content from content.json) ---------- */
(() => {
  const main = document.querySelector('main.page');
  const links = [...document.querySelectorAll('.nav-btn[data-page]')];
  if (!main || !links.length) return;

  const PAGES = { '/': 'home', '/vpn': 'vpn', '/vps': 'vps', '/accounts': 'accounts' };
  let content = null;

  const pageFor = (path) => PAGES[path.replace(/\/+$/, '') || '/'] || 'home';
  const safeUrl = (u) => {
    try { const x = new URL(u, location.origin); return /^https?:$/.test(x.protocol) ? x.href : ''; }
    catch { return ''; }
  };
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };

  function render(page) {
    links.forEach((a) => {
      const on = a.dataset.page === page;
      a.classList.toggle('is-active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    const label = links.find((a) => a.dataset.page === page);
    document.title = page === 'home' ? 'Quartz Eon' : `${label ? label.textContent.trim() : ''} · Quartz Eon`;

    main.replaceChildren();
    const data = (content && content[page]) || (page === 'home' ? {} : null);
    if (!data) return;

    const wrap = el('section', 'page-inner');
    if (page === 'home') wrap.append(Points.card);
    if (data.title) wrap.append(el('h1', 'page-title', data.title));
    if (data.text) wrap.append(el('p', 'page-text', data.text));

    const items = Array.isArray(data.items) ? data.items : [];
    if (items.length) {
      const grid = el('div', 'cards');
      items.forEach((it) => {
        const card = el('article', 'card');
        if (it.name) card.append(el('h2', 'card-name', it.name));
        if (it.price) card.append(el('p', 'card-price', it.price));
        const feats = Array.isArray(it.features) ? it.features.filter(Boolean) : [];
        if (feats.length) {
          const ul = el('ul', 'card-features');
          feats.forEach((f) => ul.append(el('li', '', f)));
          card.append(ul);
        }
        const href = safeUrl(it.link || '');
        if (href) {
          const a = el('a', 'card-btn', it.button || 'Get it');
          a.href = href;
          if (new URL(href).origin !== location.origin) { a.target = '_blank'; a.rel = 'noopener'; }
          card.append(a);
        }
        grid.append(card);
      });
      wrap.append(grid);
    } else if (page !== 'home') {
      wrap.append(el('p', 'page-soon', 'Coming soon.'));
    }
    if (wrap.childElementCount) main.append(wrap);
  }

  links.forEach((a) => a.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    const path = a.getAttribute('href');
    if (path !== location.pathname) history.pushState(null, '', path);
    render(pageFor(path));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }));
  window.addEventListener('popstate', () => render(pageFor(location.pathname)));

  render(pageFor(location.pathname));
  fetch('/content.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => { content = d; render(pageFor(location.pathname)); })
    .catch(() => {});
})();
