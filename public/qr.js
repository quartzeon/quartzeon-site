/* Tiny QR code maker (no library): versions 1–4, error level L, byte mode, up to 78 bytes.
   Enough for a card link like "https://quartzeon.com/v/#M9364-7KQ2XA". Returns a square grid of
   true (dark) / false (light), 21 to 33 wide; the smallest version that fits is used.
   Follows the QR spec; the Reed–Solomon and layout steps are the same as Nayuki's reference code. */
window.QEQR = (() => {
  // per version (1–4, level L, one block each): data codewords, error codewords, alignment centre
  const VERSIONS = [[19, 7, 0], [34, 10, 18], [55, 15, 22], [80, 20, 26]];

  const mul = (x, y) => {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  };

  function rsDivisor(degree) {
    const r = new Array(degree).fill(0);
    r[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < r.length; j++) {
        r[j] = mul(r[j], root);
        if (j + 1 < r.length) r[j] ^= r[j + 1];
      }
      root = mul(root, 0x02);
    }
    return r;
  }

  function rsRemainder(data, div) {
    const r = div.map(() => 0);
    for (const b of data) {
      const f = b ^ r.shift();
      r.push(0);
      div.forEach((d, i) => { r[i] ^= mul(d, f); });
    }
    return r;
  }

  function codewords(bytes, DATA, ECC) {
    const bits = [];
    const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
    put(0b0100, 4);              // byte mode
    put(bytes.length, 8);
    bytes.forEach((b) => put(b, 8));
    put(0, Math.min(4, DATA * 8 - bits.length)); // terminator
    while (bits.length % 8) bits.push(0);
    const out = [];
    for (let i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (let pad = 0xec; out.length < DATA; pad ^= 0xec ^ 0x11) out.push(pad);
    return out.concat(rsRemainder(out, rsDivisor(ECC)));
  }

  function make(text) {
    const bytes = [...new TextEncoder().encode(text)];
    const v = VERSIONS.findIndex(([data]) => bytes.length <= data - 2);
    if (v < 0) throw new Error('QR text too long');
    const [DATA, ECC, ALIGN] = VERSIONS[v];
    const SIZE = 21 + v * 4;
    const m = Array.from({ length: SIZE }, () => new Array(SIZE).fill(false));
    const fn = Array.from({ length: SIZE }, () => new Array(SIZE).fill(false));
    const set = (x, y, dark) => { m[y][x] = dark; fn[y][x] = true; };

    // timing lines
    for (let i = 0; i < SIZE; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    // three finder squares with their white borders
    for (const [cx, cy] of [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]]) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) continue;
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          set(x, y, d !== 2 && d !== 4);
        }
      }
    }
    // the small alignment square (versions 2 and up)
    if (ALIGN) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) set(ALIGN + dx, ALIGN + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
    // format info: error level L (01), mask 0
    const fdata = (1 << 3) | 0;
    let rem = fdata;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const f = ((fdata << 10) | rem) ^ 0x5412;
    const bit = (i) => ((f >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(SIZE - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, SIZE - 15 + i, bit(i));
    set(8, SIZE - 8, true); // the one always-dark module

    // data in a zigzag from the bottom right, mask 0 ((x + y) even flips)
    const data = codewords(bytes, DATA, ECC);
    let i = 0;
    for (let right = SIZE - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let v = 0; v < SIZE; v++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const y = ((right + 1) & 2) === 0 ? SIZE - 1 - v : v;
          if (fn[y][x]) continue;
          let dark = false;
          if (i < data.length * 8) { dark = ((data[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
          m[y][x] = dark !== ((x + y) % 2 === 0);
        }
      }
    }
    return m;
  }

  // an <svg> of the code with a 2-module quiet edge; the light parts are left clear for the CSS background
  function svg(text) {
    const grid = make(text);
    const NS = 'http://www.w3.org/2000/svg';
    const q = 2, n = grid.length + q * 2;
    const el = document.createElementNS(NS, 'svg');
    el.setAttribute('viewBox', `0 0 ${n} ${n}`);
    el.setAttribute('shape-rendering', 'crispEdges');
    let d = '';
    grid.forEach((row, y) => row.forEach((dark, x) => { if (dark) d += `M${x + q} ${y + q}h1v1h-1z`; }));
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    el.append(path);
    return el;
  }

  return { make, svg };
})();
