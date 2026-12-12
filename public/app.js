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
      vec3 dark = vec3(0.05, 0.11, 0.50);
      vec3 mid  = vec3(0.09, 0.20, 0.78);
      vec3 hi   = vec3(0.17, 0.33, 0.97);
      float g = clamp(uv.x * 0.65 + uv.y * 0.35, 0.0, 1.0);
      vec3 col = mix(dark, mid, smoothstep(0.0, 0.55, g));
      col = mix(col, hi, smoothstep(0.55, 1.0, g));

      // soft glow breathing in the bottom-right corner
      float glow = exp(-length((uv - vec2(1.05, 1.05 + 0.04 * sin(tt))) * vec2(1.4, 1.8)) * 2.2);
      col += vec3(0.07, 0.12, 0.36) * glow;

      // back ribbon, high and faint
      float y3 = 0.30 - 0.12 * uv.x + 0.07 * sin(x * 0.9 - tt * 0.8 + 4.0) + 0.02 * sin(x * 2.4 - tt * 1.3);
      col = ribbon(col, uv.y - y3, vec3(0.14, 0.27, 0.86), 0.25, 0.22, 4.5);

      // middle ribbon
      float y2 = 0.50 - 0.14 * uv.x + 0.09 * sin(x * 1.05 - tt * 0.9 + 2.0) + 0.03 * sin(x * 2.2 - tt * 1.4);
      col = ribbon(col, uv.y - y2, vec3(0.16, 0.30, 0.92), 0.28, 0.30, 3.5);

      // front ribbon: the big glossy sweep near the bottom
      float y1 = 0.78 - 0.18 * uv.x + 0.11 * sin(x * 1.25 - tt * 1.0 + 0.6) + 0.035 * sin(x * 2.7 - tt * 1.6);
      col = ribbon(col, uv.y - y1, vec3(0.22, 0.38, 0.98), 0.55, 0.70, 2.0);

      // gentle vignette so the edges sit deeper
      vec2 v = uv - 0.5;
      col *= 1.0 - 0.18 * dot(v, v);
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


/* A small drop of glass stretches out of the profile bubble toward the pointer,
   joined by a liquid neck, and springs back in when the pointer pulls away. */
(() => {
  const ball = document.querySelector('.avatar');
  const drop = document.querySelector('.drop');
  if (!ball || !drop) return;
  const rim = drop.querySelector('path');
  const fine = matchMedia('(pointer: fine)');
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  const BOX = 220, C = BOX / 2;   // drop layer is centred on the bubble
  const R1 = 32;                  // bubble radius
  const R2 = 14;                  // the small drop, sitting around the pointer
  const REACH = R1 + 22;          // pull only when the pointer is right next to the bubble
  const MAX = REACH;              // furthest the drop stretches before letting go

  let px = 0, py = 0, near = false;
  let dx = 0, dy = 0, vx = 0, vy = 0;   // drop centre, relative to bubble centre
  let raf = 0;

  const place = () => {
    const b = ball.getBoundingClientRect();
    const h = drop.parentElement.getBoundingClientRect();
    drop.style.left = (b.left - h.left + b.width / 2 - C) + 'px';
    drop.style.top = (b.top - h.top + b.height / 2 - C) + 'px';
    return [b.left + b.width / 2, b.top + b.height / 2];
  };

  const pt = (x, y, a, r) => [x + r * Math.cos(a), y + r * Math.sin(a)];
  const f = (p) => p[0].toFixed(2) + ' ' + p[1].toFixed(2);

  // metaball bridge between the bubble and the drop (after Hiroyuki Sato)
  const shape = () => {
    const d = Math.hypot(dx, dy);
    if (d <= R1 - R2 + 0.5) return null;
    const c2x = C + dx, c2y = C + dy, v = 0.55, hs = 2.4;
    let u1 = 0, u2 = 0;
    if (d < R1 + R2) {
      u1 = Math.acos((R1 * R1 + d * d - R2 * R2) / (2 * R1 * d));
      u2 = Math.acos((R2 * R2 + d * d - R1 * R1) / (2 * R2 * d));
    }
    const ab = Math.atan2(dy, dx);
    const spread = Math.acos((R1 - R2) / d);
    const a1 = ab + u1 + (spread - u1) * v;
    const a2 = ab - u1 - (spread - u1) * v;
    const a3 = ab + Math.PI - u2 - (Math.PI - u2 - spread) * v;
    const a4 = ab - Math.PI + u2 + (Math.PI - u2 - spread) * v;
    const p1 = pt(C, C, a1, R1), p2 = pt(C, C, a2, R1);
    const p3 = pt(c2x, c2y, a3, R2), p4 = pt(c2x, c2y, a4, R2);
    const k0 = Math.min(v * hs, Math.hypot(p1[0] - p3[0], p1[1] - p3[1]) / (R1 + R2));
    const k = k0 * Math.min(1, (d * 2) / (R1 + R2));
    const h1 = pt(p1[0], p1[1], a1 - Math.PI / 2, R1 * k);
    const h2 = pt(p2[0], p2[1], a2 + Math.PI / 2, R1 * k);
    const h3 = pt(p3[0], p3[1], a3 + Math.PI / 2, R2 * k);
    const h4 = pt(p4[0], p4[1], a4 - Math.PI / 2, R2 * k);
    const big = (a3 - a4) > Math.PI ? 1 : 0;
    const edge = `M ${f(p1)} C ${f(h1)} ${f(h3)} ${f(p3)} A ${R2} ${R2} 0 ${big} 0 ${f(p4)} C ${f(h4)} ${f(h2)} ${f(p2)}`;
    // close along the bubble so the drop never overlaps the bubble's own glass
    return [edge, `${edge} A ${R1} ${R1} 0 0 1 ${f(p1)} Z`];
  };

  const step = () => {
    let tx = 0, ty = 0;
    if (near) {
      const [cx, cy] = place();
      const ox = px - cx, oy = py - cy, od = Math.hypot(ox, oy);
      if (od > R1) {
        // the drop's centre follows the pointer itself, up to MAX, then lets go
        const w = Math.min(od, MAX);
        tx = ox / od * w; ty = oy / od * w;
      }
    }
    // springy, so the drop wobbles as it slips back in
    const k = near ? 0.014 : 0.005;          // soft, slow-motion spring (slower still going back in)
    vx = (vx + (tx - dx) * k) * 0.87;
    vy = (vy + (ty - dy) * k) * 0.87;
    dx += vx; dy += vy;

    const s = shape();
    if (s) {
      drop.style.clipPath = `path('${s[1]}')`;
      rim.setAttribute('d', s[0]);
      drop.classList.add('is-out');
    } else {
      drop.classList.remove('is-out');
    }
    const resting = !near && Math.abs(dx) + Math.abs(dy) + Math.abs(vx) + Math.abs(vy) < 0.02;
    if (resting) { dx = dy = vx = vy = 0; drop.classList.remove('is-out'); raf = 0; return; }
    raf = requestAnimationFrame(step);
  };
  const wake = () => { if (!raf) raf = requestAnimationFrame(step); };

  addEventListener('pointermove', (e) => {
    if (!fine.matches || still.matches) return;
    px = e.clientX; py = e.clientY;
    const [cx, cy] = place();
    const d = Math.hypot(px - cx, py - cy);
    const wasNear = near;
    near = d < REACH;
    if (near || wasNear) wake();
  }, { passive: true });
  document.addEventListener('pointerleave', () => { near = false; wake(); });
  addEventListener('resize', place);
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

/* ---------- Footer: "Quartz." drawn out of dots that sparkle here and there ---------- */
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

    // size the word to fill the full width, then fit the canvas height to it
    const font = s => `800 ${s}px "Segoe UI Variable Display","Segoe UI",system-ui,sans-serif`;
    const meas = document.createElement('canvas').getContext('2d');
    meas.font = font(100);
    const size = Math.floor(100 * W / meas.measureText(WORD).width * 0.98);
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
    dots = [];
    for (let y = 0; y < H; y += step)
      for (let x = 0; x < W; x += step) {
        if (img[(y * W + x) * 4 + 3] < 128) continue;
        if (Math.random() < 0.12) continue;              // a few gaps, like scattered sand
        const big = Math.random() < 0.08;
        dots.push({
          x: x + (Math.random() - 0.5) * step * 0.6,
          y: y + (Math.random() - 0.5) * step * 0.6,
          r: big ? 1.3 + Math.random() * 0.9 : 0.6 + Math.random() * 0.8,
          a: big ? 0.7 : 0.25 + Math.random() * 0.3,
          ph: Math.random() * Math.PI * 2,
          ox: 0, oy: 0, k: 0.5 + Math.random() * 0.9, sp: 0.06 + Math.random() * 0.1
        });
      }
    draw(performance.now());
  }

  // sparkles: random dots here and there flash bright, then fade
  function sparkle(dt) {
    const n = Math.random() < dots.length * dt * 0.006 ? Math.ceil(dots.length * dt * 0.006) : 0;
    for (let i = 0; i < n; i++) {
      const d = dots[(Math.random() * dots.length) | 0];
      if (d && !(d.lit > 0.1)) { d.lit = 1; d.fade = 0.8 + Math.random() * 1.6; }
    }
    for (const d of dots) if (d.lit > 0) d.lit = Math.max(0, d.lit - dt * d.fade);
  }

  function draw(now) {
    const t = (now - t0) / 1000;
    ctx.clearRect(0, 0, W, H);
    for (const d of dots) {
      const tw = 0.75 + 0.25 * Math.sin(t * 1.6 + d.ph);   // soft twinkle
      const L = d.lit || 0;
      const x = d.x + d.ox, y = d.y + d.oy;
      ctx.globalAlpha = Math.min(1, d.a * tw + L * 0.9);
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x, y, d.r, 0, Math.PI * 2);
      ctx.fill();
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
