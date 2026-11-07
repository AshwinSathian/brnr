/**
 * QR code encoder: byte mode, error correction level M, versions 1–40. A trimmed port of
 * Project Nayuki's QR Code generator (MIT, https://www.nayuki.io/page/qr-code-generator-library),
 * kept to the one segment type and level BRNR needs, so the share link carries no dependency.
 * Returns the module grid, row by row (true = dark).
 */

// Error correction level M (ISO/IEC 18004 table 9), indexed by version.
const ECC_PER_BLOCK = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];
const BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];
/** Level M's two format bits. */
const ECL_BITS = 0;

const bit = (x: number, i: number) => ((x >>> i) & 1) !== 0;

/** Level M's table entries for a version (1–40). */
function levelM(ver: number): { eccLen: number; numBlocks: number } {
  const eccLen = ECC_PER_BLOCK[ver];
  const numBlocks = BLOCKS[ver];
  if (ver < 1 || eccLen === undefined || numBlocks === undefined) throw new RangeError("No such QR version");
  return { eccLen, numBlocks };
}

/** Grid cells; every index used here is in range by construction. */
const cell = (g: boolean[][], x: number, y: number) => g[y]?.[x] ?? false;
const setCell = (g: boolean[][], x: number, y: number, v: boolean) => {
  const row = g[y];
  if (row) row[x] = v;
};

function rawModules(ver: number): number {
  let n = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const align = Math.floor(ver / 7) + 2;
    n -= (25 * align - 10) * align - 55;
    if (ver >= 7) n -= 36;
  }
  return n;
}

const dataCodewords = (ver: number) => {
  const { eccLen, numBlocks } = levelM(ver);
  return Math.floor(rawModules(ver) / 8) - eccLen * numBlocks;
};

function gfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsDivisor(degree: number): number[] {
  let r = new Array<number>(degree - 1).fill(0).concat([1]);
  let root = 1;
  for (let i = 0; i < degree; i++) {
    // Each term takes the next one's old value, as the map reads the previous array.
    r = r.map((c, j) => gfMul(c, root) ^ (r[j + 1] ?? 0));
    root = gfMul(root, 0x02);
  }
  return r;
}

function rsRemainder(data: number[], divisor: number[]): number[] {
  let r = divisor.map(() => 0);
  for (const b of data) {
    const factor = b ^ (r.shift() ?? 0);
    r.push(0);
    r = r.map((x, i) => x ^ gfMul(divisor[i] ?? 0, factor));
  }
  return r;
}

/** `mask` forces a mask pattern (tests); by default the lowest-penalty one is chosen. */
export function encodeQr(text: string, mask?: number): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  let ver = 1;
  for (; ; ver++) {
    if (ver > 40) throw new RangeError("Text too long for a QR code");
    if (4 + (ver < 10 ? 8 : 16) + bytes.length * 8 <= dataCodewords(ver) * 8) break;
  }

  // Data bits: byte mode, count, bytes, terminator, then pad bytes.
  const bits: number[] = [];
  const put = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  put(0x4, 4);
  put(bytes.length, ver < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const capacity = dataCodewords(ver) * 8;
  put(0, Math.min(4, capacity - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

  // Split into blocks, add Reed–Solomon ECC, interleave.
  const { eccLen, numBlocks } = levelM(ver);
  const raw = Math.floor(rawModules(ver) / 8);
  const shortBlocks = numBlocks - (raw % numBlocks);
  const shortLen = Math.floor(raw / numBlocks);
  const div = rsDivisor(eccLen);
  const blocks: number[][] = [];
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const dat = data.slice(k, k + shortLen - eccLen + (i < shortBlocks ? 0 : 1));
    k += dat.length;
    const ecc = rsRemainder(dat, div);
    if (i < shortBlocks) dat.push(0);
    blocks.push(dat.concat(ecc));
  }
  const codewords: number[] = [];
  for (let i = 0; i < (blocks[0]?.length ?? 0); i++)
    blocks.forEach((b, j) => {
      if (i !== shortLen - eccLen || j >= shortBlocks) codewords.push(b[i] ?? 0);
    });

  const size = ver * 4 + 17;
  const m = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const fn = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const setFn = (x: number, y: number, dark: boolean) => {
    setCell(m, x, y, dark);
    setCell(fn, x, y, true);
  };

  // Function patterns: timing, finders, alignment, format (placeholder), version.
  for (let i = 0; i < size; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) {
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) setFn(x, y, d !== 2 && d !== 4);
      }
  }
  const align: number[] = [];
  if (ver > 1) {
    const n = Math.floor(ver / 7) + 2;
    const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
    align.push(6);
    for (let p = size - 7; align.length < n; p -= step) align.splice(1, 0, p);
  }
  align.forEach((ax, i) =>
    align.forEach((ay, j) => {
      const n = align.length - 1;
      if ((i === 0 && j === 0) || (i === 0 && j === n) || (i === n && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) setFn(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }),
  );
  const drawFormat = (msk: number) => {
    const d = (ECL_BITS << 3) | msk;
    let rem = d;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const b = ((d << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i++) setFn(8, i, bit(b, i));
    setFn(8, 7, bit(b, 6));
    setFn(8, 8, bit(b, 7));
    setFn(7, 8, bit(b, 8));
    for (let i = 9; i < 15; i++) setFn(14 - i, 8, bit(b, i));
    for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, bit(b, i));
    for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, bit(b, i));
    setFn(8, size - 8, true);
  };
  drawFormat(0);
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const b = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const c = Math.floor(i / 3);
      setFn(a, c, bit(b, i));
      setFn(c, a, bit(b, i));
    }
  }

  // Codewords in the zigzag order.
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++)
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - v : v;
        if (!cell(fn, x, y) && i < codewords.length * 8) {
          setCell(m, x, y, bit(codewords[i >>> 3] ?? 0, 7 - (i & 7)));
          i++;
        }
      }
  }

  const applyMask = (msk: number) => {
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const inv = [
          (x + y) % 2 === 0,
          y % 2 === 0,
          x % 3 === 0,
          (x + y) % 3 === 0,
          (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
          ((x * y) % 2) + ((x * y) % 3) === 0,
          (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
          (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
        ][msk];
        if (!cell(fn, x, y) && inv) setCell(m, x, y, !cell(m, x, y));
      }
  };

  let best = mask ?? 0;
  if (mask === undefined) {
    let min = Infinity;
    for (let k = 0; k < 8; k++) {
      applyMask(k);
      drawFormat(k);
      const p = penalty(m);
      if (p < min) {
        min = p;
        best = k;
      }
      applyMask(k); // XOR undoes it
    }
  }
  applyMask(best);
  drawFormat(best);
  return m;
}

/** The standard mask penalty (rules N1–N4). */
function penalty(m: boolean[][]): number {
  const size = m.length;
  let score = 0;
  const addHistory = (run: number, h: number[]) => {
    if (h[0] === 0) run += size; // the light border before the first run
    h.pop();
    h.unshift(run);
  };
  const countFinders = (h: number[]) => {
    const [h0 = 0, n = 0, h2, h3, h4, h5, h6 = 0] = h;
    const core = n > 0 && h2 === n && h3 === n * 3 && h4 === n && h5 === n;
    return (core && h0 >= n * 4 && h6 >= n ? 1 : 0) + (core && h6 >= n * 4 && h0 >= n ? 1 : 0);
  };
  const line = (get: (a: number, b: number) => boolean) => {
    for (let a = 0; a < size; a++) {
      let color = false;
      let run = 0;
      const h = [0, 0, 0, 0, 0, 0, 0];
      for (let b = 0; b < size; b++) {
        if (get(a, b) === color) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score++;
        } else {
          addHistory(run, h);
          if (!color) score += countFinders(h) * 40;
          color = get(a, b);
          run = 1;
        }
      }
      if (color) {
        addHistory(run, h);
        run = 0;
      }
      addHistory(run + size, h);
      score += countFinders(h) * 40;
    }
  };
  line((y, x) => cell(m, x, y));
  line((x, y) => cell(m, x, y));
  let dark = 0;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const c = cell(m, x, y);
      if (c) dark++;
      if (y < size - 1 && x < size - 1 && c === cell(m, x + 1, y) && c === cell(m, x, y + 1) && c === cell(m, x + 1, y + 1)) score += 3;
    }
  const total = size * size;
  score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}

/** The dark modules as one SVG path, offset by a 4-module quiet zone. */
export function qrPath(m: boolean[][]): string {
  let d = "";
  m.forEach((row, y) => row.forEach((dark, x) => dark && (d += `M${x + 4} ${y + 4}h1v1h-1z`)));
  return d;
}
