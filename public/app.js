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
  // five grades, lowest first; every 100 points moves you up one grade and the count starts again at 0.
  // total points are worked out in Supabase (my_points)
  const GRADES = ['E', 'D', 'C', 'B', 'A'];
  const STEP = 100;
  const auth = window.QEAuth;

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  const NS = 'http://www.w3.org/2000/svg';
  const svg = (d) => {
    const n = document.createElementNS(NS, 'svg');
    n.setAttribute('viewBox', '0 0 24 24');
    n.setAttribute('aria-hidden', 'true');
    for (const x of d) { const path = document.createElementNS(NS, 'path'); path.setAttribute('d', x); n.append(path); }
    return n;
  };

  // a bank-card style face: brand and grade on top, chip, the member ID where a card number goes,
  // then the name and points along the bottom. Progress to the next grade sits under the card.
  const wrap = el('section', 'pts-wrap');
  wrap.setAttribute('aria-label', 'Quartz Points');
  const card = el('div', 'pts');

  const top = el('div', 'pts-top');
  const tier = el('span', 'pts-tier');
  top.append(el('h2', 'pts-title', 'Quartz Points'), tier);

  const chipRow = el('div', 'pts-chips');
  const chip = el('span', 'pts-chip');
  chip.setAttribute('aria-hidden', 'true');
  const wave = svg(['M8.5 8.5a5 5 0 0 1 0 7', 'M12 6a8.5 8.5 0 0 1 0 12', 'M15.5 3.5a12 12 0 0 1 0 17']);
  wave.setAttribute('class', 'pts-wave');
  chipRow.append(chip, wave);

  const idTag = el('p', 'pts-id', '•••••');
  idTag.setAttribute('aria-label', 'Member ID');

  const foot = el('div', 'pts-foot');
  const holder = el('div', 'pts-cell');
  const who = el('span', 'pts-who');
  holder.append(el('span', 'pts-label', 'Member'), who);
  const bal = el('div', 'pts-cell pts-cell-end');
  const num = el('span', 'pts-num', '0');
  bal.append(el('span', 'pts-label', 'Points'), num);
  foot.append(holder, bal);

  // security print (wavy lines, rosette, microtext) drawn from the member ID; see marks.js
  const marks = () => (window.QEMarks ? window.QEMarks.layer(idTag.dataset.id || '') : document.createComment(''));
  let print = marks();
  const code = el('span', 'pts-code');
  code.setAttribute('aria-label', 'Check code');

  card.append(print, top, chipRow, idTag, foot);

  const bar = el('div', 'pts-bar');
  const fill = el('div', 'pts-fill');
  bar.append(fill);
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  const next = el('p', 'pts-next');
  wrap.append(card, bar, next);

  function paint(name, p) {
    const i = Math.min(GRADES.length - 1, Math.floor(p / STEP));
    const isTop = i === GRADES.length - 1;
    const inGrade = p - i * STEP; // back to 0 on each new grade; keeps counting once at A
    const pct = Math.min(100, (inGrade / STEP) * 100);
    num.textContent = inGrade.toLocaleString('en-US');
    tier.textContent = 'Grade ' + GRADES[i];
    wrap.dataset.grade = GRADES[i].toLowerCase();
    fill.style.width = pct + '%';
    bar.setAttribute('aria-valuenow', String(Math.round(pct)));
    who.textContent = name || 'Guest';
    next.textContent = !p ? 'Every Rs 100 on a VPN gives you 10 points'
      : isTop ? 'Top grade reached'
      : `${STEP - inGrade} points to Grade ${GRADES[i + 1]}`;
  }

  // the member's own VPN plans (linked by the admin page): data used, end date, online
  const DAY = 86400000;
  const gb = (n) => {
    if (!n) return '0 GB';
    const g = n / 1073741824;
    return g >= 1 ? `${+g.toFixed(2)} GB` : `${Math.round(n / 1048576)} MB`;
  };
  const rs = (n) => 'Rs ' + Number(n).toLocaleString('en-US');
  const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const btn = (cls, text) => { const b = el('button', cls, text); b.type = 'button'; return b; };
  const say = (node, text) => { node.textContent = text; node.hidden = !text; };

  function copyBtn(text, label) {
    const b = btn('pts-btn', label);
    let back;
    b.addEventListener('click', async () => {
      let ok = true;
      try { await navigator.clipboard.writeText(text); } catch { ok = false; }
      b.textContent = ok ? 'Copied' : 'Could not copy';
      clearTimeout(back);
      back = setTimeout(() => { b.textContent = label; }, 1800);
    });
    return b;
  }

  // where the newest renewal request stands; approved ones stay for a week
  function requestNote(r, shop) {
    if (!r) return null;
    if (r.status === 'approved' && Date.now() - new Date(r.decided) > 7 * DAY) return null;
    const box = el('div', 'pts-req');
    box.dataset.state = r.status;
    box.append(
      el('strong', '', r.status === 'waiting' ? 'Waiting for approval' : r.status === 'approved' ? 'Renewal approved' : 'Renewal not approved'),
      el('span', '', `${r.package} · ${rs(r.price)} · sent ${day(r.at)}`),
    );
    if (r.status === 'rejected' && r.reason) box.append(el('span', 'pts-req-why', r.reason));
    if (r.status === 'waiting' && shop.whatsapp) {
      const text = [`Hi, I want to renew my VPN.`, `Plan: ${r.client}`, `Package: ${r.package} (${rs(r.price)})`, shop.member && `Member ID: ${shop.member}`].filter(Boolean).join('\n');
      const go = el('a', 'pts-btn pts-btn-main', 'Continue on WhatsApp');
      go.href = `https://wa.me/${shop.whatsapp}?text=${encodeURIComponent(text)}`;
      go.target = '_blank';
      go.rel = 'noopener noreferrer';
      box.append(el('span', 'pts-req-why', 'Message us on WhatsApp to pay. We add your days after that.'), go);
    }
    return box;
  }

  // choose a package and send the request; paying happens over WhatsApp
  function renewForm(client, shop, sent) {
    const form = el('form', 'pts-panel');
    form.noValidate = true;
    let pick = shop.packages.length === 1 ? shop.packages[0] : null;

    const set = el('fieldset', 'pts-packs');
    set.append(el('legend', 'pts-step', 'Choose a package'));
    for (const p of shop.packages) {
      const label = el('label', 'pts-pack');
      const radio = el('input');
      radio.type = 'radio';
      radio.name = 'pack';
      radio.checked = p === pick;
      radio.addEventListener('change', () => { pick = p; say(err, ''); });
      const text = el('span', 'pts-pack-text');
      text.append(el('strong', '', p.name), el('span', '', `${p.days} day${p.days === 1 ? '' : 's'} · ${p.data_gb ? p.data_gb + ' GB' : 'no data limit'}`));
      label.append(radio, text, el('span', 'pts-pack-price', rs(p.price)));
      set.append(label);
    }

    const err = el('p', 'pts-err');
    err.setAttribute('role', 'alert');
    err.hidden = true;
    const send = el('button', 'pts-btn pts-btn-main', 'Send request');
    send.type = 'submit';
    form.append(set, el('p', 'pts-tip', 'You pay over WhatsApp after this step.'), err, send);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (send.disabled) return;
      if (!pick) return say(err, 'Choose a package first.');
      say(err, '');
      const chosen = pick;
      const lock = (on) => { for (const x of form.querySelectorAll('input, button')) x.disabled = on; };
      lock(true);
      send.textContent = 'Sending…';
      const r = await auth.vpnRenew(client, chosen.id);
      if (!r.error) return sent({ client, package: chosen.name, price: chosen.price, status: 'waiting', at: new Date().toISOString() });
      lock(false);
      send.textContent = 'Send request';
      say(err, r.error);
    });
    return form;
  }

  // the VPN link as a QR code and a Copy button. Main and backup share the space.
  function linkView(links) {
    const box = el('div', 'pts-panel');
    const tabs = el('div', 'pts-tabs');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'Which link');
    const face = el('div', 'pts-qr');
    const tip = el('p', 'pts-tip');
    const slot = el('div');
    const open = (l) => {
      for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.kind === l.kind));
      face.hidden = false;
      try {
        face.replaceChildren(window.QEQR.svg(l.url, 4));
        face.setAttribute('role', 'img');
        face.setAttribute('aria-label', 'QR code of your VPN link');
      } catch { face.hidden = true; }
      tip.textContent = l.kind === 'backup'
        ? 'Use this one when the main link does not connect.'
        : 'Scan it in your VPN app, or copy the link and paste it there.';
      slot.replaceChildren(copyBtn(l.url, 'Copy link'));
    };
    for (const l of links) {
      const b = btn('pts-tab', l.kind === 'backup' ? 'Backup' : 'Main');
      b.dataset.kind = l.kind;
      b.addEventListener('click', () => open(l));
      tabs.append(b);
    }
    if (links.length > 1) box.append(tabs);
    box.append(face, tip, slot, el('p', 'pts-tip pts-tip-warn', 'Keep it to yourself. Anyone with this link uses your data.'));
    open(links[0]);
    return box;
  }

  // Renew and Show VPN link under one plan; only one of them is open at a time
  function planActions(c, shop, urgent) {
    const box = el('div', 'pts-acts');
    const bar = el('div', 'pts-act-bar');
    const slot = el('div');
    const canRenew = shop && shop.packages.length && shop.whatsapp && !(c.expiry === 0 && !(c.limit > 0));
    let req = shop && shop.requests.find((r) => r.client === c.name);
    let note = requestNote(req, shop);
    const renew = btn(urgent ? 'pts-btn pts-btn-main' : 'pts-btn', 'Renew');
    const link = btn('pts-btn', 'Show VPN link');
    let opened = '';
    let turn = 0;
    const paintBar = () => {
      renew.textContent = opened === 'renew' ? 'Close' : 'Renew';
      renew.classList.toggle('pts-btn-main', urgent && opened !== 'renew'); // while open, Send is the main button
      link.textContent = opened === 'link' ? 'Hide VPN link' : 'Show VPN link';
      renew.setAttribute('aria-expanded', String(opened === 'renew'));
      link.setAttribute('aria-expanded', String(opened === 'link'));
      renew.hidden = !canRenew || (!!req && req.status === 'waiting');
    };
    const close = () => { opened = ''; turn++; slot.replaceChildren(); paintBar(); };
    renew.addEventListener('click', () => {
      if (opened === 'renew') return close();
      close();
      opened = 'renew';
      slot.replaceChildren(renewForm(c.name, shop, (r) => {
        req = r;
        const fresh = requestNote(r, shop);
        if (note) note.replaceWith(fresh); else box.prepend(fresh);
        note = fresh;
        note.setAttribute('role', 'status');
        if (opened === 'renew') close(); else paintBar();
      }));
      paintBar();
    });
    link.addEventListener('click', async () => {
      if (opened === 'link') return close();
      close();
      opened = 'link';
      const mine = turn;
      slot.replaceChildren(el('p', 'pts-tip', 'Getting your link…'));
      paintBar();
      const r = await auth.vpnLinks(c.name);
      if (mine !== turn) return; // closed or switched while waiting
      const links = r.data && Array.isArray(r.data.links) ? r.data.links : [];
      if (links.length) return slot.replaceChildren(linkView(links));
      const err = el('p', 'pts-err', r.error || 'Your VPN link is not available right now. Try again later.');
      err.setAttribute('role', 'alert');
      slot.replaceChildren(err);
    });
    paintBar();
    bar.append(renew, link);
    if (note) box.append(note);
    box.append(bar, slot);
    return { box, canRenew, waiting: !!req && req.status === 'waiting' };
  }

  function showVpn(list, shop) {
    if (!list || !list.length) return;
    const box = el('section', 'pts-vpn');
    box.setAttribute('aria-label', 'Your VPN');
    box.append(el('h2', 'pts-vpn-title', list.length > 1 ? 'Your VPN plans' : 'Your VPN'));
    const now = Date.now();
    for (const c of list) {
      const row = el('article', 'pts-vpn-row');
      const head = el('div', 'pts-vpn-head');
      const name = el('span', 'pts-vpn-name', c.name || 'VPN');
      const state = el('span', 'pts-vpn-state');
      const ended = c.expiry > 0 && c.expiry <= now;
      const full = c.limit > 0 && c.used >= c.limit;
      const off = !c.enabled || ended || full;
      state.dataset.on = off ? 'off' : c.online ? 'on' : 'idle';
      state.textContent = off ? (ended ? 'Ended' : full ? 'Data used up' : 'Off') : c.online ? 'Online' : 'Offline';
      head.append(name, state);

      const use = el('p', 'pts-vpn-use');
      use.append(el('strong', '', gb(c.used)), document.createTextNode(c.limit > 0 ? ` of ${gb(c.limit)} used` : ' used · no data limit'));
      row.append(head, use);
      let pct = 0;
      if (c.limit > 0) {
        pct = Math.min(100, (c.used / c.limit) * 100);
        const track = el('div', 'pts-vpn-bar');
        const fill = el('span', 'pts-vpn-fill');
        fill.style.width = pct.toFixed(1) + '%';
        if (pct >= 90) fill.dataset.warn = '';
        track.append(fill);
        track.setAttribute('role', 'progressbar');
        track.setAttribute('aria-label', 'Data used');
        track.setAttribute('aria-valuemin', '0');
        track.setAttribute('aria-valuemax', '100');
        track.setAttribute('aria-valuenow', String(Math.round(pct)));
        row.append(track);
      }

      const when = el('p', 'pts-vpn-when');
      let days = Infinity;
      if (c.expiry > 0) {
        days = Math.ceil((c.expiry - now) / DAY);
        const date = new Date(c.expiry).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
        when.textContent = days > 0 ? `Ends ${date} · ${days} day${days === 1 ? '' : 's'} left` : `Ended ${date}`;
      } else if (c.expiry < 0) {
        const d = Math.round(-c.expiry / DAY);
        when.textContent = `${d} day${d === 1 ? '' : 's'}, starting from first use`;
      } else {
        when.textContent = 'No end date';
      }
      row.append(when);

      const urgent = ended || full || days <= 3 || pct >= 90;
      const acts = planActions(c, shop, urgent);
      if (urgent && !acts.waiting) {
        row.append(el('p', 'pts-vpn-note', (ended || full ? 'This plan has run out.' : 'This plan ends soon.')
          + (acts.canRenew ? ' Renew it below.' : ' Contact us to renew.')));
      }
      row.append(acts.box);
      box.append(row);
    }
    wrap.append(box);
  }

  // the member's ID, their check code, their own print, and the chip becomes a QR code that opens
  // quartzeon.com/v/#ID-CODE: that page asks Supabase whether this card is real
  function showId(id, check) {
    if (!id) return;
    idTag.dataset.id = id;
    idTag.textContent = id;
    const fresh = marks();
    print.replaceWith(fresh);
    print = fresh;
    if (!check) return;
    code.textContent = check;
    idTag.append(code);
    if (!window.QEQR) return;
    try {
      chip.replaceChildren(window.QEQR.svg(`${location.origin}/v/#${id}-${check}`));
      chip.classList.add('is-qr');
      chip.removeAttribute('aria-hidden');
      chip.setAttribute('role', 'img');
      chip.setAttribute('aria-label', `QR code: check card ${id} on quartzeon.com`);
    } catch { /* keep the plain chip */ }
  }

  paint('', 0);
  if (auth && auth.signedIn()) {
    Promise.all([auth.user(), auth.points(), auth.memberId()]).then(async ([u, p, id]) => {
      if (!u) return;
      paint(u.name, p);
      showId(id, id && auth.checkCode ? await auth.checkCode() : '');
      if (auth.vpn) {
        const [list, shop] = await Promise.all([auth.vpn(), auth.vpnShop()]);
        showVpn(list, shop);
      }
    });
  }
  return { card: wrap };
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

/* ---------- Lens ring on the right edge: a round focus ring that turns as you scroll ---------- */
(() => {
  // numbered marks: 0 sits on the index line at the top of the page and they count up both ways (… 2 1 0 1 2 …)
  const GAP = 64;                 // px of ring surface between numbered marks
  const TICKS = 8;                // small ticks per gap
  const SPEED = 0.8;              // how far the ring turns per px scrolled
  const BULGE = 0.4;              // how far the edge curves in at the top and bottom (share of the ring width)

  const canvas = document.createElement('canvas');
  canvas.className = 'lens';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.append(canvas);
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, R = 0, dpr = 1;

  function size() {
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    R = H / 2;                    // the ring is a drum whose edge fills the window height
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }

  // the ring surface is a circle seen side on: a point s px along it sits at angle s/R,
  // shows at height R·sin, gets squashed by cos and darker as it turns away
  function draw() {
    queued = false;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const turn = window.scrollY * SPEED;
    const cy = H / 2;
    const step = GAP / TICKS;
    const half = (Math.PI / 2) * R; // surface visible from the front
    const fs = W < 30 ? 6.5 : 7.5;
    const depth = W * BULGE;
    // where the ring's edge sits at height y: right at the index line, curving in towards top and bottom
    const edge = (c) => W - depth * (1 - c);

    // the drum itself: a faint curved rim and a soft sheen in the middle, so it reads as round
    ctx.beginPath();
    for (let i = 0; i <= 48; i++) {
      const a = -Math.PI / 2 + (Math.PI * i) / 48;
      const x = edge(Math.cos(a)) - .5, y = cy + R * Math.sin(a);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.strokeStyle = 'rgba(255,255,255,.07)';
    ctx.lineWidth = 1;
    ctx.stroke();
    const sheen = ctx.createLinearGradient(0, 0, 0, H);
    sheen.addColorStop(0, 'rgba(255,255,255,0)');
    sheen.addColorStop(.5, 'rgba(255,255,255,.05)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(W - depth * .35, 0, depth * .35, H);

    ctx.textBaseline = 'middle';
    ctx.font = `600 ${fs}px "Segoe UI", system-ui, sans-serif`;

    const first = Math.floor((turn - half) / step);
    const last = Math.ceil((turn + half) / step);
    for (let k = first; k <= last; k++) {
      const a = (k * step - turn) / R;
      if (Math.abs(a) >= Math.PI / 2) continue;
      const c = Math.cos(a);
      const y = cy + R * Math.sin(a);
      const major = ((k % TICKS) + TICKS) % TICKS === 0;
      const len = major ? (W < 30 ? 7 : 11) : (W < 30 ? 3.5 : 5);
      const light = Math.pow(c, 2); // fades as the ring turns away
      const x = edge(c);
      const l = len * (.55 + .45 * c); // ticks shorten as they turn away
      ctx.fillStyle = `rgba(255,255,255,${(major ? .6 : .3) * light})`;
      ctx.fillRect(x - l, y - .5 * c, l, Math.max(.5, c));
      if (major) {
        const mark = String(Math.abs(k / TICKS));
        ctx.save();
        ctx.translate(Math.max(1, x - W + (W < 30 ? 3 : 5)), y);
        ctx.scale(1, c);               // numbers flatten near the top and bottom of the ring
        ctx.fillStyle = `rgba(255,255,255,${.7 * light})`;
        ctx.fillText(mark, 0, 0);
        ctx.restore();
      }
    }
    // the fixed white index line every lens reads its scale against
    const il = W < 30 ? 12 : 18;
    ctx.shadowColor = 'rgba(255,255,255,.6)';
    ctx.shadowBlur = 6;
    ctx.fillStyle = '#fff';
    ctx.fillRect(W - il, cy - .5, il, 1);
    ctx.shadowBlur = 0;
  }

  let queued = false;
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };

  size();
  draw();
  window.addEventListener('scroll', later, { passive: true });
  window.addEventListener('resize', () => { size(); later(); });
  if (document.fonts) document.fonts.ready.then(later);
})();
