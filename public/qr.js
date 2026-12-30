/* Tiny QR code maker (no library): versions 1–20, error level L, byte mode, up to 858 bytes.
   Made for card links like "https://quartzeon.com/v/#M9364-7KQ2XA" and for a member's VPN link. Returns a
   square grid of true (dark) / false (light), 21 to 97 wide; the smallest version that fits is used.
   Follows the QR spec; the Reed–Solomon and layout steps are the same as Nayuki's reference code. */
window.QEQR = (() => {
  // level L, versions 1–20: error codewords in each block, and the number of blocks
  const ECC = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28];
  const BLOCKS = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8];

  // all codewords (data and error) that fit in a version
  function room(v) {
    let bits = (16 * v + 128) * v + 64;
    if (v >= 2) {
      const n = Math.floor(v / 7) + 2;
      bits -= (25 * n - 10) * n - 55;
      if (v >= 7) bits -= 36;
    }
    return Math.floor(bits / 8);
  }
  const dataRoom = (v) => room(v) - ECC[v - 1] * BLOCKS[v - 1];
  const lengthBits = (v) => (v < 10 ? 8 : 16);

  // where the small alignment squares sit (the same list for x and y)
  function alignment(v) {
    if (v === 1) return [];
    const n = Math.floor(v / 7) + 2;
    const step = Math.floor((v * 8 + n * 3 + 5) / (n * 4 - 4)) * 2;
    const at = [6];
    for (let pos = v * 4 + 10; at.length < n; pos -= step) at.splice(1, 0, pos);
    return at;
  }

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

  function codewords(bytes, v) {
    const DATA = dataRoom(v);
    const bits = [];
    const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
    put(0b0100, 4);              // byte mode
    put(bytes.length, lengthBits(v));
    bytes.forEach((b) => put(b, 8));
    put(0, Math.min(4, DATA * 8 - bits.length)); // terminator
    while (bits.length % 8) bits.push(0);
    const out = [];
    for (let i = 0; i < bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (let pad = 0xec; out.length < DATA; pad ^= 0xec ^ 0x11) out.push(pad);

    // split into blocks (the later ones may be one codeword longer), then take one from each in turn
    const count = BLOCKS[v - 1], ecc = ECC[v - 1], total = room(v);
    const short = Math.floor(total / count) - ecc;
    const shorts = count - (total % count);
    const div = rsDivisor(ecc);
    const blocks = [];
    for (let i = 0, k = 0; i < count; i++) {
      const data = out.slice(k, k += short + (i < shorts ? 0 : 1));
      blocks.push({ data, ecc: rsRemainder(data, div) });
    }
    const all = [];
    for (let i = 0; i <= short; i++) for (const b of blocks) if (i < b.data.length) all.push(b.data[i]);
    for (let i = 0; i < ecc; i++) for (const b of blocks) all.push(b.ecc[i]);
    return all;
  }

  function make(text) {
    const bytes = [...new TextEncoder().encode(text)];
    let version = 1;
    while (version <= 20 && 4 + lengthBits(version) + bytes.length * 8 > dataRoom(version) * 8) version++;
    if (version > 20) throw new Error('QR text too long');
    const SIZE = 17 + version * 4;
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
    // the small alignment squares (versions 2 and up), not where the finder squares are
    const at = alignment(version), last = at.length - 1;
    at.forEach((ay, i) => at.forEach((ax, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }));
    // version number, twice (versions 7 and up)
    if (version >= 7) {
      let r = version;
      for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
      const bits = (version << 12) | r;
      for (let i = 0; i < 18; i++) {
        const dark = ((bits >>> i) & 1) === 1;
        const a = SIZE - 11 + (i % 3), b = Math.floor(i / 3);
        set(a, b, dark);
        set(b, a, dark);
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
    const data = codewords(bytes, version);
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

  // an <svg> of the code with a quiet edge (2 modules unless asked); the light parts are left clear for the CSS background
  function svg(text, q = 2) {
    const grid = make(text);
    const NS = 'http://www.w3.org/2000/svg';
    const n = grid.length + q * 2;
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
