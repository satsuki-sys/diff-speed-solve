// Faster drop-in for makefun-diff 1.0.0.
//
// Same answer, same rule: lines split after every "\n" only; common prefix
// then common suffix kept; between them Myers's greedy search that keeps, on
// each diagonal, the path reaching furthest into the old text, prefers a
// deletion when deletion and insertion reach the same point, never moves past
// either text's end, prunes no edge diagonal, and follows every run of equal
// lines as far as it goes; the first path to reach both ends is the script.
// Patch: "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then per
// hunk "@ os ol ns nl" and one line per line it covers ("=", "-" or "+"),
// deletions before insertions in each change run, up to 3 kept lines of
// context, runs at most 6 kept lines apart sharing a hunk, a line with no
// trailing newline written with one plus a "%" line. Identical texts give
// the header line alone.
//
// Speed comes from representation, not from a different algorithm: lines are
// interned to small integers once (equality is one integer compare), the
// greedy search keeps every diagonal's furthest point in one flat Int32Array
// (row d starts at d*d, diagonal k at d*d + k + d), and the script is
// recovered by walking those rows back down instead of carrying a linked
// list of path objects through the search. No allocation happens inside the
// search loop at all.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

// Scratch V table, grown as the search needs it and reused across cases.
// It holds only working numbers, never any answer: every case recomputes
// its own rows from its own lines.
let _v = new Int32Array(1 << 20);
let _vCap = 1 << 20;

function ensureV(need) {
  if (need <= _vCap) return;
  let cap = _vCap;
  while (cap < need) cap *= 2;
  const next = new Int32Array(cap);
  next.set(_v);
  _v = next;
  _vCap = cap;
}

// Split a text into lines and intern each line's content (without its "\n")
// to an integer id shared by both texts, so equal lines share an id. Only
// a text's last line can lack a "\n": such a line gets a fresh id that no
// line content has, shared with the other text's last line only when that
// one is bare too and has the same content.
function tokenize(text, table) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const bare = parts[last] !== '';
  const count = bare ? parts.length : last;
  const ids = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const s = parts[i];
    let id = table.get(s);
    if (id === undefined) {
      id = table.size;
      table.set(s, id);
    }
    ids[i] = id;
  }
  return { parts, ids, bare, count };
}

// The greedy search over the middle regions A (n lines) and B (m lines).
// Returns { d, k } of the first state to reach both ends; _v holds every
// row, _v[d*d + k + d] being the old lines consumed after that state's snake.
function search(A, B, n, m) {
  // NB: _v is reallocated by ensureV as it grows, so refresh this alias
  // after every growth: a stale alias silently drops writes past the old
  // array's end and the search would never reach the end.
  let V = _v;
  let x = 0;
  const xLim0 = n < m ? n : m;
  while (x < xLim0 && A[x] === B[x]) x++;
  V[0] = x;
  if (x >= n && x >= m) return { d: 0, k: 0 };
  for (let d = 1; d <= n + m; d++) {
    ensureV((d + 1) * (d + 1));
    V = _v;
    const prevRow = (d - 1) * d; // (d-1)*(d-1) + (d-1)
    const row = d * d + d; // d*d + d, slot for diagonal k at row + k
    // Diagonal k's insertion path is diagonal k+2's deletion path: the
    // slot read as xIns here is read again as xDel next time round, so
    // carry it over instead of reading _v twice.
    let carry = -1;
    for (let k = -d; k <= d; k += 2) {
      const xDel = carry;
      let xIns = -1;
      if (k < d) {
        const v = V[prevRow + k + 1];
        if (v >= 0) xIns = v;
      }
      carry = xIns;
      // A deletion is possible while the (d-1, k-1) path has old lines
      // left; an insertion while it has new lines left. Of the two, the
      // one reaching further into the old text wins, a deletion on a tie.
      const canDel = xDel >= 0 && xDel < n;
      const canIns = xIns >= 0 && xIns - (k + 1) < m;
      const byDel = canDel ? xDel : -2;
      const byIns = canIns ? xIns - 1 : -2;
      let px;
      if (byDel >= byIns) {
        if (!canDel) {
          V[row + k] = -1;
          continue;
        }
        px = xDel + 1;
      } else {
        px = xIns;
      }
      // The snake runs while both texts have lines left: xx < n and
      // xx - k < m, one limit for both.
      let xx = px;
      let yy = xx - k;
      const xLim = n < m + k ? n : m + k;
      while (xx + 3 < xLim && A[xx] === B[yy] && A[xx + 1] === B[yy + 1] && A[xx + 2] === B[yy + 2] && A[xx + 3] === B[yy + 3]) {
        xx += 4;
        yy += 4;
      }
      while (xx < xLim && A[xx] === B[yy]) {
        xx++;
        yy++;
      }
      V[row + k] = xx;
      if (xx >= n && yy >= m) return { d, k };
    }
  }
  throw new Error('diff: the search ended without reaching both ends');
}

// Walk the stored rows back from (D, K) and record the script's ops,
// 0 keep, 1 delete, 2 insert, into a fresh array. The ops run from index
// `start` to the array's end.
function backtrack(A, B, n, m, D, K) {
  const ops = new Uint8Array(n + m);
  let pos = n + m;
  let x = n;
  let y = m;
  let d = D;
  let k = K;
  while (d > 0) {
    const prevRow = (d - 1) * d;
    let xDel = -1;
    let xIns = -1;
    if (k > -d) {
      const v = _v[prevRow + k - 1];
      if (v >= 0) xDel = v;
    }
    if (k < d) {
      const v = _v[prevRow + k + 1];
      if (v >= 0) xIns = v;
    }
    const canDel = xDel >= 0 && xDel < n;
    const canIns = xIns >= 0 && xIns - (k + 1) < m;
    const byDel = canDel ? xDel : -2;
    const byIns = canIns ? xIns - 1 : -2;
    let xPre;
    if (byDel >= byIns) {
      if (!canDel) throw new Error('diff: no deletion to walk back over');
      xPre = xDel + 1;
      while (x > xPre) {
        ops[--pos] = 0;
        x--;
        y--;
      }
      ops[--pos] = 1;
      x = xDel;
      d--;
      k--;
    } else {
      xPre = xIns;
      while (x > xPre) {
        ops[--pos] = 0;
        x--;
        y--;
      }
      ops[--pos] = 2;
      y = xIns - (k + 1);
      d--;
      k++;
    }
  }
  while (x > 0) {
    ops[--pos] = 0;
    x--;
    y--;
  }
  return { ops, start: pos };
}

// One patch line: its op, the line, a newline, and "%" on a line of its own
// when the line had no trailing newline.
function written(op, part, bare) {
  return bare ? `${op}${part}\n%\n` : `${op}${part}\n`;
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff: the input is { old, new }, two strings');
  }
  const table = new Map();
  const a = tokenize(input.old, table);
  const b = tokenize(input.new, table);
  const n = a.count;
  const m = b.count;
  let fresh = table.size;
  if (a.bare && b.bare && a.parts[n - 1] === b.parts[m - 1]) {
    a.ids[n - 1] = fresh;
    b.ids[m - 1] = fresh;
  } else {
    if (a.bare) a.ids[n - 1] = fresh++;
    if (b.bare) b.ids[m - 1] = fresh++;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a.ids[prefix] === b.ids[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a.ids[n - 1 - suffix] === b.ids[m - 1 - suffix]) suffix++;

  const n2 = n - prefix - suffix;
  const m2 = m - prefix - suffix;
  const A = a.ids.subarray(prefix, n - suffix);
  const B = b.ids.subarray(prefix, m - suffix);
  const { d, k } = search(A, B, n2, m2);
  const { ops, start } = backtrack(A, B, n2, m2, d, k);

  // The change runs: each a stretch of deletions and insertions between
  // two kept lines, at old line o and new line p.
  const changes = [];
  let o = prefix;
  let p = prefix;
  let deleted = 0;
  let inserted = 0;
  for (let i = start; i < ops.length; i++) {
    const op = ops[i];
    if (op === 0) {
      o++;
      p++;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (op === 1) {
      c.dels++;
      o++;
      deleted++;
    } else {
      c.ins++;
      p++;
      inserted++;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', a.parts[at], a.bare && at === n - 1));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a.parts[c.o + i], a.bare && c.o + i === n - 1));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b.parts[c.p + i], b.bare && c.p + i === m - 1));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a.parts[at], a.bare && at === n - 1));
  }
  return out.join('');
}
