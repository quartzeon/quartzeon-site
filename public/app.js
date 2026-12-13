// Quartz Eon — animated blue background (deep blue with silky flowing ribbons).
// Draws with WebGL on a small canvas; the CSS gradient underneath is the fallback.
(() => {
  const canvas = document.querySelector('.bg-canvas');
  if (!canvas) return;
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' });
  if (!gl) return;

  const vert = `
    attribute vec2 a;
    void main() { gl_Position = vec4(a, 0.0, 1.0); }
  `;

  const frag = `
    precision mediump float;
    uniform vec2 r;
    uniform float t;

    // one silky ribbon: a soft sheet below a curve, glossy at the fold
    vec3 ribbon(vec3 col, float d, vec3 sheetCol, float sheetAmt, float gloss, float fall) {
      float sheet = smoothstep(-0.008, 0.05, d) * exp(-max(d, 0.0) * fall);
      col = mix(col, sheetCol, sheet * sheetAmt);
      // shadow tucked just above the fold
      col *= 1.0 - 0.14 * gloss * exp(-pow((d + 0.045) * 11.0, 2.0));
      // bright glossy fold, then softer silk lines inside the sheet
      float fold = exp(-pow(d * 22.0, 2.0));
      float silk = exp(-pow((d - 0.035) * 14.0, 2.0)) * 0.55
                 + exp(-pow((d - 0.090) * 10.0, 2.0)) * 0.30;
      col += vec3(0.24, 0.34, 0.66) * (fold * 0.55 + silk * 0.6) * gloss;
      return col;
    }

    // deep royal blue with big silky ribbons sweeping across
    vec3 scene(vec2 uv) {
      float asp = r.x / r.y;
      float x = uv.x * asp;
      float tt = t * 0.32;

      // base: darker at the top-left, brighter blue to the bottom-right
      vec3 dark = vec3(0.07, 0.16, 0.64);
      vec3 mid  = vec3(0.10, 0.23, 0.84);
      vec3 hi   = vec3(0.17, 0.33, 0.97);
      float g = clamp(uv.x * 0.65 + uv.y * 0.35, 0.0, 1.0);
      vec3 col = mix(dark, mid, smoothstep(0.0, 0.55, g));
      col = mix(col, hi, smoothstep(0.55, 1.0, g));

      // soft glow breathing in the bottom-right corner
      float glow = exp(-length((uv - vec2(1.05, 1.05 + 0.04 * sin(tt))) * vec2(1.4, 1.8)) * 2.2);
      col += vec3(0.07, 0.12, 0.36) * glow;

      // top ribbon, right under the header
      float y4 = 0.12 - 0.08 * uv.x + 0.06 * sin(x * 0.8 - tt * 0.75 + 5.5) + 0.02 * sin(x * 2.1 - tt * 1.2);
      col = ribbon(col, uv.y - y4, vec3(0.15, 0.29, 0.90), 0.32, 0.55, 4.0);

      // upper ribbon
      float y3 = 0.34 - 0.12 * uv.x + 0.07 * sin(x * 0.9 - tt * 0.8 + 4.0) + 0.02 * sin(x * 2.4 - tt * 1.3);
      col = ribbon(col, uv.y - y3, vec3(0.16, 0.30, 0.92), 0.34, 0.60, 3.8);

      // middle ribbon
      float y2 = 0.56 - 0.14 * uv.x + 0.09 * sin(x * 1.05 - tt * 0.9 + 2.0) + 0.03 * sin(x * 2.2 - tt * 1.4);
      col = ribbon(col, uv.y - y2, vec3(0.18, 0.33, 0.95), 0.38, 0.65, 3.2);

      // front ribbon: the big glossy sweep near the bottom
      float y1 = 0.82 - 0.18 * uv.x + 0.11 * sin(x * 1.25 - tt * 1.0 + 0.6) + 0.035 * sin(x * 2.7 - tt * 1.6);
      col = ribbon(col, uv.y - y1, vec3(0.22, 0.38, 0.98), 0.55, 0.70, 2.0);

      // gentle vignette so the edges sit deeper
      vec2 v = uv - 0.5;
      col *= 1.0 - 0.08 * dot(v, v);
      return col;
    }

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 uv = gl_FragCoord.xy / r;
      uv.y = 1.0 - uv.y;

      // frosted glass: a gentle wobble so the waves look softly bent
      uv += 0.006 * vec2(sin(uv.y * 18.0 + t * 0.3), cos(uv.x * 14.0 - t * 0.25));
      vec3 col = scene(uv);

      // soft sheen on the glass, brighter at the top-left corner
      col += vec3(0.20, 0.30, 0.70) * 0.06 * (1.0 - smoothstep(0.0, 1.1, length(uv - vec2(0.15, 0.05))));

      // fine frost grain
      col += (hash(gl_FragCoord.xy) - 0.5) * 0.02;

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = compile(gl.VERTEX_SHADER, vert);
  const fs = compile(gl.FRAGMENT_SHADER, frag);
  if (!vs || !fs) return;
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(prog, 'a');
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  const uR = gl.getUniformLocation(prog, 'r');
  const uT = gl.getUniformLocation(prog, 't');

  // render at half resolution: the picture is soft, so this looks the same and costs less
  const resize = () => {
    const scale = Math.min(0.75, 1.5 / (window.devicePixelRatio || 1));
    canvas.width = Math.max(1, Math.round(innerWidth * scale));
    canvas.height = Math.max(1, Math.round(innerHeight * scale));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uR, canvas.width, canvas.height);
  };
  resize();
  addEventListener('resize', resize);

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const start = performance.now();
  let raf = 0;
  const draw = (now) => {
    gl.uniform1f(uT, (now - start) / 1000 + 8);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!still.matches && !document.hidden) raf = requestAnimationFrame(draw);
  };
  const play = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); };
  document.addEventListener('visibilitychange', play);
  still.addEventListener('change', play);
  canvas.classList.add('is-live');
  play();
})();


/* ---------- Dot grid: dots near the mouse light up, then fade back ---------- */
(() => {
  const cv = document.querySelector('.bg-dots');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const GAP = 16, R = 1;
  const RADIUS = 120;            // how far from the mouse dots light up
  const live = matchMedia('(pointer: fine)').matches &&
               !matchMedia('(prefers-reduced-motion: reduce)').matches;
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
  addEventListener('pointermove', e => { mx = e.clientX; my = e.clientY; wake(); }, { passive: true });
  document.addEventListener('pointerleave', () => { mx = my = -9999; wake(); });
})();

/* ---------- Footer: "Quartz." drawn out of dots, with glints drifting down through it ---------- */
(() => {
  const cv = document.querySelector('.footer-word');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const yr = document.querySelector('.footer .year');
  if (yr) yr.textContent = new Date().getFullYear();

  const WORD = 'Quartz.';
  const live = matchMedia('(pointer: fine)').matches &&
               !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, dots = [], mx = -9999, my = -9999, raf = 0, t0 = performance.now();
  let last = 0;

  function build() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = cv.clientWidth;
    if (!W) return;

    // size the word to about half the width (centred), then fit the canvas height to it
    const font = s => `800 ${s}px "Segoe UI Variable Display","Segoe UI",system-ui,sans-serif`;
    const meas = document.createElement('canvas').getContext('2d');
    meas.font = font(100);
    const size = Math.floor(100 * W / meas.measureText(WORD).width * 0.55);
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

    const step = Math.max(4, Math.round(size / 42));   // spacing of the dots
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
    if (!live) return;                        // reduced motion / touch: stays still
    if (e.isIntersecting) { if (!raf) raf = requestAnimationFrame(frame); }
    else { cancelAnimationFrame(raf); raf = 0; last = 0; }
  }).observe(cv);

  addEventListener('pointermove', e => {
    const b = cv.getBoundingClientRect();
    mx = e.clientX - b.left; my = e.clientY - b.top;
  }, { passive: true });
  document.addEventListener('pointerleave', () => { mx = my = -9999; });
  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(build, 150); });
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(build);
})();

/* ---------- Header: liquid glass lens map (edges refract, centre stays clear) ---------- */
(() => {
  const nav = document.querySelector('.navbar');
  const img = document.getElementById('glass-map');
  if (!nav || !img || !CSS.supports('backdrop-filter', 'url(#glass)')) return;
  function build() {
    const r = nav.getBoundingClientRect();
    const w = Math.round(r.width), h = Math.round(r.height);
    if (!w || !h) return;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'), im = g.createImageData(w, h), px = im.data;
    const rad = h / 2, bezel = Math.min(18, rad);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      // distance to the pill edge and the outward direction
      const cx = Math.min(Math.max(x + .5, rad), w - rad), cy = h / 2;
      let dx = x + .5 - cx, dy = y + .5 - cy;
      const len = Math.hypot(dx, dy) || 1;
      const d = rad - len;                       // 0 at edge, grows inward
      let s = d < bezel ? Math.pow(1 - Math.max(d, 0) / bezel, 2) : 0;
      dx /= len; dy /= len;
      const i = (y * w + x) * 4;
      px[i] = 128 + dx * s * 127;
      px[i + 1] = 128 + dy * s * 127;
      px[i + 2] = 128; px[i + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    img.setAttribute('href', c.toDataURL());
    img.setAttribute('width', w); img.setAttribute('height', h);
    nav.classList.add('has-lens');
  }
  build();
  let t; addEventListener('resize', () => { clearTimeout(t); t = setTimeout(build, 150); });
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
    const data = content && content[page];
    if (!data) return;

    const wrap = el('section', 'page-inner');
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
