// fast-myers — a faster drop-in for makefun-diff 1.0.0.
//
// An original implementation of exactly the rule makefun-diff 1.0.0 states in
// its header: a text is cut into lines after every "\n" (a "\r" is part of its
// line; a last line with no "\n" is a line too); two lines are equal only when
// they are the same code units, newline or its absence included; the common
// prefix of lines is kept, then the common suffix of the lines left; between
// them Myers's greedy search from the first lines, keeping on each diagonal
// the path reaching furthest into the old text and, when a deletion and an
// insertion reach the same point, the deletion's — never moving past either
// text's end, pruning no edge diagonal, following every run of equal lines as
// far as it goes; the first path to reach both ends is the script. The patch
// is "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then each
// hunk "@ os ol ns nl" with one line per line it covers ("=" kept, "-"
// deleted, "+" inserted); each run of changes lists its deletions before its
// insertions and shows up to 3 kept lines before and after it; two runs at
// most 6 kept lines apart share a hunk. A line that ends its text with no
// newline is written with one and followed by a line "%". Identical texts are
// the first line alone.
//
// Speed comes from the data layout, not from a different algorithm: lines are
// interned to integer ids once per case (equality becomes one integer
// compare), and the Myers search runs on one small Int32Array per edit
// level — level d holds d+1 entries (diagonal k at index (k+d)/2) and stores
// x, the old lines the furthest d-edit path on that diagonal has consumed,
// -1 when the diagonal is unreachable — so the working set stays cache-hot
// and no path objects are ever allocated. The patch is rendered from the
// same id arrays. The edit script is recovered by walking the stored V
// levels back down with the same tie-break and the same end-of-text guards
// the forward search used, so the script — and therefore the patch — is
// byte-identical to makefun-diff's on every input.

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/**
 * The runs of the edit script of the middle slices a[o .. o+n1) into
 * b[o .. o+m1), as [kind, count] in order, pushed through pushRun (which
 * merges neighbours of one kind). The slices are the texts with their common
 * prefix and suffix already removed, so neither slice is empty of work.
 */
function myersRuns(a, b, o, n1, m1, pushRun) {
  // The V history: Vs[d] is level d's array of d+1 entries (diagonal k at
  // index (k+d)/2), storing x, the old lines the furthest d-edit path on
  // that diagonal has consumed; -1 means the diagonal is unreachable.
  const Vs = [];

  // d = 0: the snake from the first lines.
  let x = 0;
  let y = 0;
  while (x < n1 && y < m1 && a[o + x] === b[o + y]) { x++; y++; }
  const V0 = new Int32Array(1);
  V0[0] = x;
  Vs.push(V0);
  let D = -1;
  if (x === n1 && y === m1) {
    D = 0;
  } else {
    for (let d = 1; d <= n1 + m1; d++) {
      const Vp = Vs[d - 1];
      const Vc = new Int32Array(d + 1);
      let done = false;
      // k = -d: only the insertion from diagonal -d+1 can reach it.
      {
        const k = -d;
        const pvI = Vp[0];
        let xx = -1;
        if (pvI >= 0 && pvI - (k + 1) < m1) {
          xx = pvI;
          let yy = xx - k;
          while (xx < n1 && yy < m1 && a[o + xx] === b[o + yy]) { xx++; yy++; }
        }
        Vc[0] = xx;
        if (xx === n1 && xx - k === m1) { D = d; done = true; }
      }
      // Interior diagonals: both neighbours exist at level d-1.
      if (!done) {
        for (let k = -d + 2, j = 1; k <= d - 2; k += 2, j++) {
          const pvD = Vp[j - 1];
          const xd = pvD >= 0 && pvD < n1 ? pvD + 1 : -1;
          const pvI = Vp[j];
          const xi = pvI >= 0 && pvI - (k + 1) < m1 ? pvI : -1;
          let xx;
          if (xd >= 0 && xi >= 0) xx = xd >= xi ? xd : xi; // the deletion on a tie
          else if (xd >= 0) xx = xd;
          else if (xi >= 0) xx = xi;
          else { Vc[j] = -1; continue; }
          // Follow every run of lines equal in both as far as it goes.
          let yy = xx - k;
          while (xx < n1 && yy < m1 && a[o + xx] === b[o + yy]) { xx++; yy++; }
          Vc[j] = xx;
          if (xx === n1 && yy === m1) { D = d; done = true; break; }
        }
      }
      // k = d: only the deletion from diagonal d-1 can reach it.
      if (!done) {
        const k = d;
        const pvD = Vp[d - 1];
        let xx = -1;
        if (pvD >= 0 && pvD < n1) {
          xx = pvD + 1;
          let yy = xx - k;
          while (xx < n1 && yy < m1 && a[o + xx] === b[o + yy]) { xx++; yy++; }
        }
        Vc[d] = xx;
        if (xx === n1 && xx - k === m1) { D = d; done = true; }
      }
      Vs.push(Vc);
      if (done) break;
    }
  }
  if (D < 0) throw new Error('fast-myers: the search ended without reaching both ends');

  // Walk the stored levels back down from (n1, m1), undoing each level's
  // edit and its snake with the same tie-break and guards the search used.
  // At level d-1, diagonal k' sits at index (k' + d - 1) / 2.
  const segs = [];
  let bx = n1;
  let by = m1;
  for (let d = D; d >= 1; d--) {
    const Vp = Vs[d - 1];
    const k = bx - by;
    const pvD = k - 1 >= -(d - 1) ? Vp[(k + d - 2) / 2] : -1;
    const xd = pvD >= 0 && pvD < n1 ? pvD + 1 : -1;
    const pvI = k + 1 <= d - 1 ? Vp[(k + d) / 2] : -1;
    const xi = pvI >= 0 && pvI - (k + 1) < m1 ? pvI : -1;
    let del;
    if (xd >= 0 && xi >= 0) del = xd >= xi;
    else if (xd >= 0) del = true;
    else del = false;
    const pk = del ? k - 1 : k + 1;
    const px = Vp[(pk + d - 1) / 2];
    const py = px - pk;
    const x0 = del ? px + 1 : px;
    const y0 = del ? py : py + 1;
    const keep = bx - x0;
    if (keep > 0) segs.push([KEEP, keep]);
    segs.push([del ? DEL : INS, 1]);
    bx = px;
    by = py;
  }
  // The d = 0 snake from the first lines.
  if (bx > 0) segs.push([KEEP, bx]);
  for (let i = segs.length - 1; i >= 0; i--) pushRun(segs[i][0], segs[i][1]);
}

/** makefun-diff 1.0.0's answer for one case's input, faster. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  // Tokenize both texts and intern every distinct line to an integer id, so
  // line equality is one integer compare and the original line strings stay
  // available for the patch. One map per case: nothing is shared or cached
  // from one case to the next.
  const lines = [];
  const ids = new Map();
  const intern = (s) => {
    let id = ids.get(s);
    if (id === undefined) { id = lines.length; ids.set(s, id); lines.push(s); }
    return id;
  };
  const tokenize = (text) => {
    const parts = text.split('\n');
    const last = parts.length - 1;
    const out = new Int32Array(parts.length);
    let w = 0;
    for (let i = 0; i < last; i++) out[w++] = intern(parts[i] + '\n');
    if (parts[last] !== '') out[w++] = intern(parts[last]);
    return out.subarray(0, w);
  };
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  // The edit script's runs, in order, merged neighbours of one kind.
  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  };
  if (prefix > 0) pushRun(KEEP, prefix);
  const n1 = n - prefix - suffix;
  const m1 = m - prefix - suffix;
  if (n1 > 0 || m1 > 0) myersRuns(a, b, prefix, n1, m1, pushRun);
  if (suffix > 0) pushRun(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let r = 0; r < runs.length; r++) {
    const kind = runs[r][0];
    const count = runs[r][1];
    if (kind === KEEP) { o += count; p += count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DEL) { c.dels += count; o += count; deleted += count; }
    else { c.ins += count; p += count; inserted += count; }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) out.push(written('=', lines[a[at]]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', lines[a[c.o + i]]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', lines[b[c.p + i]]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', lines[a[at]]));
  }
  return out.join('');
}
