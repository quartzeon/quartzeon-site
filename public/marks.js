/* Quartz Eon card security print, like on a bank note. Used by the points card and /v/.
   - guilloche: fine wavy lines and a rosette, drawn from the member ID, so every card's
     pattern is different and a card with someone else's ID on it shows the wrong pattern
   - microtext: "QUARTZ EON · M9364" in tiny letters round the edge (zoom in to read it)
   - a tiny quartz-crystal mark hidden in the middle of the rosette
   QEMarks.layer(id) returns an <svg> that fills the card (400 × 252, the card's own shape). */
window.QEMarks = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const W = 400, H = 252;

  // the same ID always gives the same numbers (FNV-1a hash, then mulberry32)
  function seeded(text) {
    let h = 0x811c9dc5;
    for (const c of text) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
    return () => {
      h = (h + 0x6d2b79f5) >>> 0;
      let t = h;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const node = (tag, attrs) => {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  };
  const r1 = (n) => Math.round(n * 10) / 10;

  function layer(id) {
    const key = id || 'QUARTZEON';
    const rand = seeded('qe-card:' + key);
    const pick = (lo, hi) => lo + rand() * (hi - lo);

    const svg = node('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true', class: 'qe-marks' });

    // 1. interlaced waves across the card: two sine waves per line, each line shifted a little
    const f1 = pick(0.012, 0.03), f2 = pick(0.035, 0.07);
    const a1 = pick(5, 11), a2 = pick(1.5, 4);
    const p0 = pick(0, Math.PI * 2), step = pick(0.25, 0.6);
    let waves = '';
    for (let k = 0; k < 22; k++) {
      const base = 8 + k * 11.2, ph = p0 + k * step;
      for (let x = 0; x <= W; x += 4) {
        const y = base + a1 * Math.sin(x * f1 + ph) + a2 * Math.sin(x * f2 - ph * 1.7);
        waves += (x ? 'L' : 'M') + x + ' ' + r1(y);
      }
    }
    svg.append(node('path', { d: waves, class: 'qe-wave' }));

    // 2. a rosette (spirograph) in the bottom-right, where the big ring is
    const cx = 318, cy = 168;
    const R = 46, r = Math.round(pick(9, 21)), d = pick(14, 30);
    const loops = r / gcd(R, r);
    let rose = '';
    for (let i = 0, n = 720; i <= n; i++) {
      const t = (i / n) * Math.PI * 2 * loops;
      const x = cx + (R - r) * Math.cos(t) + d * Math.cos(((R - r) / r) * t);
      const y = cy + (R - r) * Math.sin(t) - d * Math.sin(((R - r) / r) * t);
      rose += (i ? 'L' : 'M') + r1(x) + ' ' + r1(y);
    }
    svg.append(node('path', { d: rose, class: 'qe-rose' }));

    // 3. the hidden mark: a tiny quartz crystal right in the rosette's middle
    svg.append(node('path', { d: `M${cx} ${cy - 3.2}l1.6 1.4v3.6l-1.6 1.4l-1.6-1.4v-3.6z`, class: 'qe-crystal' }));

    // 4. microtext round the edge
    const inset = 4.5, rad = 14;
    const ring = node('path', {
      id: 'qe-ring-' + key + '-' + Math.floor(rand() * 1e9),
      d: `M${inset + rad} ${inset}H${W - inset - rad}A${rad} ${rad} 0 0 1 ${W - inset} ${inset + rad}`
        + `V${H - inset - rad}A${rad} ${rad} 0 0 1 ${W - inset - rad} ${H - inset}`
        + `H${inset + rad}A${rad} ${rad} 0 0 1 ${inset} ${H - inset - rad}`
        + `V${inset + rad}A${rad} ${rad} 0 0 1 ${inset + rad} ${inset}`,
      fill: 'none',
    });
    const words = (id ? `QUARTZ EON · ${id} · ` : 'QUARTZ EON · ').repeat(60);
    const text = node('text', { class: 'qe-micro' });
    const along = node('textPath', { href: '#' + ring.id });
    along.textContent = words;
    text.append(along);
    const defs = node('defs', {});
    defs.append(ring);
    svg.append(defs, text);
    return svg;
  }

  function gcd(a, b) { return b ? gcd(b, a % b) : a; }

  return { layer };
})();
