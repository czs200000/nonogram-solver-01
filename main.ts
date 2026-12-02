// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// Strategy: exact line solving with forward/backward dynamic programming
// (every cell of a line is marked filled-possible / empty-possible, the
// intersection forces cells), iterated to a fixpoint over rows and columns,
// then search: branch on the placements of the most constrained line
// (each placement sets a whole line), with cell probing at shallow depth
// as a fallback. All budgets are counted in line evaluations, never in
// wall-clock time, so the two graded executions are byte-identical.
//
// Input:  /input/<id>/puzzle.txt  ("W H", H row clue lines, W column clue lines;
//         a clue line of "0" means an empty line)
// Output: /output/<id>/solution.txt ('#' filled, '.' empty, one line per row)
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const DEBUG = !!process.env.MAKEFUN_DEBUG;

// Work budget, counted in line-solver evaluations. The whole set shares one
// pool; each puzzle also has a per-puzzle cap so one hard puzzle cannot eat
// the pool before the others are tried.
const GLOBAL_EVAL_BUDGET = 300_000;
const MAX_PLACEMENTS = 1;

type Puzzle = { w: number; h: number; rows: number[][]; cols: number[][] };

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [w, h] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l: string): number[] => {
    const t = l.trim();
    if (t === '0' || t === '') return [];
    return t.split(/\s+/).map(Number);
  };
  const rows: number[][] = [];
  const cols: number[][] = [];
  for (let y = 0; y < h; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < w; x++) cols.push(clue(lines[1 + h + x]));
  return { w, h, rows, cols };
}

// Reusable DP scratch, grown on demand. solveLine is always called
// sequentially, so one shared pair of tables is enough.
let prefBuf = new Uint8Array(0);
let suffBuf = new Uint8Array(0);
let emptyPrefBuf = new Int32Array(0);
let prefN = 0;
let prefM = 0;

function ensureTables(m: number, n: number): void {
  if (prefBuf.length < (m + 1) * (n + 1)) {
    prefBuf = new Uint8Array((m + 1) * (n + 1));
    suffBuf = new Uint8Array((m + 1) * (n + 1));
  }
  prefN = n;
  prefM = m;
}

const P = (j: number, i: number): number => prefBuf[j * (prefN + 1) + i];
const S = (j: number, i: number): number => suffBuf[j * (prefN + 1) + i];

// Fill the shared pref/suff tables for one line. Returns false when no
// placement of the clue is consistent with the known cells.
// pref[j][i]: first j blocks fit inside the first i cells (indices 0..i-1)
// with every cell after the last block up to i-1 empty.
// suff[j][i]: blocks j..m-1 fit inside cells [i, n).
function analyzeLine(vals: Uint8Array, clue: number[]): boolean {
  const n = vals.length;
  const m = clue.length;
  ensureTables(m, n);
  if (emptyPrefBuf.length < n + 1) emptyPrefBuf = new Int32Array(n + 1);
  const emptyPref = emptyPrefBuf;
  for (let i = 0; i < n; i++) emptyPref[i + 1] = emptyPref[i] + (vals[i] === EMPTY ? 1 : 0);
  const setP = (j: number, i: number, v: number): void => {
    prefBuf[j * (n + 1) + i] = v;
  };
  const setS = (j: number, i: number, v: number): void => {
    suffBuf[j * (n + 1) + i] = v;
  };
  setP(0, 0, 1);
  for (let i = 1; i <= n; i++) setP(0, i, prefBuf[i - 1] && vals[i - 1] !== FILLED ? 1 : 0);
  for (let j = 1; j <= m; j++) {
    const len = clue[j - 1];
    for (let i = 0; i <= n; i++) {
      let ok = 0;
      if (i > 0 && vals[i - 1] !== FILLED && prefBuf[j * (n + 1) + i - 1]) ok = 1;
      const s = i - len;
      if (s >= 0 && emptyPref[i] - emptyPref[s] === 0) {
        if (s === 0) {
          if (prefBuf[(j - 1) * (n + 1)]) ok = 1;
        } else if (vals[s - 1] !== FILLED && prefBuf[(j - 1) * (n + 1) + s - 1]) {
          ok = 1;
        }
      }
      setP(j, i, ok);
    }
  }
  setS(m, n, 1);
  for (let i = n - 1; i >= 0; i--) setS(m, i, suffBuf[m * (n + 1) + i + 1] && vals[i] !== FILLED ? 1 : 0);
  for (let j = m - 1; j >= 0; j--) {
    const len = clue[j];
    for (let i = n; i >= 0; i--) {
      let ok = 0;
      if (i < n && vals[i] !== FILLED && suffBuf[j * (n + 1) + i + 1]) ok = 1;
      const e = i + len;
      if (e <= n && emptyPref[e] - emptyPref[i] === 0) {
        if (e === n) {
          if (suffBuf[(j + 1) * (n + 1) + n]) ok = 1;
        } else if (vals[e] !== FILLED && suffBuf[(j + 1) * (n + 1) + e + 1]) {
          ok = 1;
        }
      }
      setS(j, i, ok);
    }
  }
  return prefBuf[m * (n + 1) + n] === 1;
}

// Solve one line exactly using the tables analyzeLine just filled.
// Returns null on contradiction, else the cells the line forces.
function solveLine(vals: Uint8Array, clue: number[]): Array<[number, number]> | null {
  const n = vals.length;
  const m = clue.length;
  if (!analyzeLine(vals, clue)) return null;
  const canFill = new Uint8Array(n);
  const canEmpty = new Uint8Array(n);
  for (let x = 0; x < n; x++) {
    if (vals[x] === FILLED) continue;
    for (let j = 0; j <= m; j++) {
      if (P(j, x) && S(j, x + 1)) {
        canEmpty[x] = 1;
        break;
      }
    }
  }
  for (let j = 0; j < m; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= n; s++) {
      const e = s + len;
      if (emptyPrefBuf[e] - emptyPrefBuf[s] !== 0) continue;
      const preOk = s === 0 ? P(j, 0) === 1 : vals[s - 1] !== FILLED && P(j, s - 1) === 1;
      if (!preOk) continue;
      const postOk = e === n ? S(j + 1, n) === 1 : vals[e] !== FILLED && S(j + 1, e + 1) === 1;
      if (!postOk) continue;
      for (let x = s; x < e; x++) canFill[x] = 1;
    }
  }
  const forced: Array<[number, number]> = [];
  for (let x = 0; x < n; x++) {
    if (vals[x] !== UNKNOWN) continue;
    if (!canEmpty[x] && !canFill[x]) return null;
    if (!canEmpty[x]) forced.push([x, FILLED]);
    else if (!canFill[x]) forced.push([x, EMPTY]);
  }
  return forced;
}

// Enumerate the line's consistent placements (full line values) using the
// tables analyzeLine just filled. Returns null when there are more than
// MAX_PLACEMENTS (too many to branch on), else the list of placements.
function linePlacements(vals: Uint8Array, clue: number[]): Array<Uint8Array> | null {
  const n = vals.length;
  const m = clue.length;
  const out: Array<Uint8Array> = [];
  const cur = new Uint8Array(n);
  for (let i = 0; i < n; i++) cur[i] = vals[i] === FILLED ? FILLED : UNKNOWN;
  const place = (j: number, minStart: number): boolean => {
    if (out.length > MAX_PLACEMENTS) return false;
    if (j === m) {
      for (let i = minStart; i < n; i++) {
        if (vals[i] === FILLED) return true;
        cur[i] = EMPTY;
      }
      out.push(Uint8Array.from(cur));
      return true;
    }
    const len = clue[j];
    for (let s = minStart; s + len <= n; s++) {
      if (s > 0 && vals[s - 1] === FILLED) continue;
      let clear = true;
      for (let x = s; x < s + len; x++) {
        if (vals[x] === EMPTY) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;
      const preOk = s === 0 ? P(j, 0) === 1 : vals[s - 1] !== FILLED && P(j, s - 1) === 1;
      if (!preOk) continue;
      const e = s + len;
      const postOk = e === n ? S(j + 1, n) === 1 : vals[e] !== FILLED && S(j + 1, e + 1) === 1;
      if (!postOk) continue;
      for (let x = minStart; x < s; x++) {
        if (vals[x] === FILLED) {
          clear = false;
          break;
        }
        cur[x] = EMPTY;
      }
      if (!clear) continue;
      for (let x = s; x < e; x++) cur[x] = FILLED;
      if (!place(j + 1, e + 1)) return false;
      for (let x = s; x < e; x++) cur[x] = UNKNOWN;
    }
    return true;
  };
  if (m === 0) {
    for (let i = 0; i < n; i++) if (vals[i] === FILLED) return [];
    const only = new Uint8Array(n).fill(EMPTY);
    return [only];
  }
  place(0, 0);
  if (out.length > MAX_PLACEMENTS) return null;
  return out;
}

class Solver {
  w: number;
  h: number;
  rows: number[][];
  cols: number[][];
  cells: Uint8Array;
  evals = 0;
  evalLimit: number;
  lineBuf: Uint8Array;

  constructor(p: Puzzle, evalLimit: number) {
    this.w = p.w;
    this.h = p.h;
    this.rows = p.rows;
    this.cols = p.cols;
    this.cells = new Uint8Array(p.w * p.h);
    this.evalLimit = evalLimit;
    this.lineBuf = new Uint8Array(Math.max(p.w, p.h));
  }

  get(x: number, y: number): number {
    return this.cells[y * this.w + x];
  }
  set(x: number, y: number, v: number): void {
    this.cells[y * this.w + x] = v;
  }

  lineValues(isRow: boolean, idx: number): Uint8Array {
    const out = this.lineBuf;
    if (isRow) {
      const base = idx * this.w;
      for (let x = 0; x < this.w; x++) out[x] = this.cells[base + x];
    } else {
      for (let y = 0; y < this.h; y++) out[y] = this.cells[y * this.w + idx];
    }
    return out.subarray(0, isRow ? this.w : this.h);
  }

  setLine(isRow: boolean, idx: number, vals: Uint8Array): void {
    if (isRow) {
      const base = idx * this.w;
      for (let x = 0; x < this.w; x++) this.cells[base + x] = vals[x];
    } else {
      for (let y = 0; y < this.h; y++) this.cells[y * this.w + idx] = vals[y];
    }
  }

  applyLine(isRow: boolean, idx: number, forced: Array<[number, number]>): Array<[number, number]> {
    const changed: Array<[number, number]> = [];
    for (const [pos, v] of forced) {
      const x = isRow ? pos : idx;
      const y = isRow ? idx : pos;
      if (this.cells[y * this.w + x] === UNKNOWN) {
        this.cells[y * this.w + x] = v;
        changed.push([x, y]);
      }
    }
    return changed;
  }

  // Propagate every queued line to a fixpoint. Queue holds line ids:
  // 0..h-1 rows, h..h+w-1 columns. Returns false on contradiction.
  propagate(queue: number[]): boolean {
    const inQueue = new Uint8Array(this.h + this.w);
    for (const id of queue) inQueue[id] = 1;
    let head = 0;
    while (head < queue.length) {
      const id = queue[head++];
      inQueue[id] = 0;
      if (this.evals >= this.evalLimit) return true; // budget spent: keep partial
      const isRow = id < this.h;
      const idx = isRow ? id : id - this.h;
      const clue = isRow ? this.rows[idx] : this.cols[idx];
      const vals = this.lineValues(isRow, idx);
      this.evals++;
      const forced = solveLine(vals, clue);
      if (forced === null) return false;
      const changed = this.applyLine(isRow, idx, forced);
      for (const [x, y] of changed) {
        const cross = isRow ? this.h + x : y;
        if (!inQueue[cross]) {
          inQueue[cross] = 1;
          queue.push(cross);
        }
      }
    }
    return true;
  }

  allLines(): number[] {
    const q: number[] = [];
    for (let i = 0; i < this.h + this.w; i++) q.push(i);
    return q;
  }

  solved(): boolean {
    for (let i = 0; i < this.cells.length; i++) if (this.cells[i] === UNKNOWN) return false;
    return true;
  }

  unknownCount(): number {
    let c = 0;
    for (let i = 0; i < this.cells.length; i++) if (this.cells[i] === UNKNOWN) c++;
    return c;
  }

  // The line with the fewest unknown cells (> 0). Returns [isRow, idx, unknowns].
  mostConstrainedLine(): [boolean, number, number] {
    let best: [boolean, number, number] = [true, 0, 1e9];
    for (let y = 0; y < this.h; y++) {
      let u = 0;
      for (let x = 0; x < this.w; x++) if (this.get(x, y) === UNKNOWN) u++;
      if (u > 0 && u < best[2]) best = [true, y, u];
    }
    for (let x = 0; x < this.w; x++) {
      let u = 0;
      for (let y = 0; y < this.h; y++) if (this.get(x, y) === UNKNOWN) u++;
      if (u > 0 && u < best[2]) best = [false, x, u];
    }
    return best;
  }

  clone(): Solver {
    const s = new Solver({ w: this.w, h: this.h, rows: this.rows, cols: this.cols }, this.evalLimit);
    s.cells.set(this.cells);
    s.evals = this.evals;
    return s;
  }

  // Trial: set one cell and propagate only its row and column.
  // Returns true when consistent (grid mutated), false on contradiction.
  trial(x: number, y: number, v: number): boolean {
    this.set(x, y, v);
    return this.propagate([y, this.h + x]);
  }

  // Probe every unknown cell of the most constrained line: a value whose
  // trial contradicts is ruled out for good. Trial work is charged back to
  // this solver's budget. Returns the forced cells found (already applied).
  probe(): Array<[number, number, number]> {
    const [isRow, idx] = this.mostConstrainedLine();
    const positions: Array<[number, number]> = [];
    const len = isRow ? this.w : this.h;
    for (let p = 0; p < len; p++) {
      const x = isRow ? p : idx;
      const y = isRow ? idx : p;
      if (this.get(x, y) === UNKNOWN) positions.push([x, y]);
    }
    const forced: Array<[number, number, number]> = [];
    for (const [x, y] of positions) {
      if (this.get(x, y) !== UNKNOWN) continue;
      if (this.evals >= this.evalLimit) break;
      const t1 = this.clone();
      if (!t1.trial(x, y, FILLED)) {
        this.evals = Math.max(this.evals, t1.evals);
        forced.push([x, y, EMPTY]);
        continue;
      }
      this.evals = Math.max(this.evals, t1.evals);
      const t2 = this.clone();
      if (!t2.trial(x, y, EMPTY)) {
        forced.push([x, y, FILLED]);
      }
      this.evals = Math.max(this.evals, t2.evals);
    }
    for (const [x, y, v] of forced) this.set(x, y, v);
    return forced;
  }

  search(depth: number): boolean {
    if (!this.propagate(this.allLines())) return false;
    if (this.solved()) return true;
    if (this.evals >= this.evalLimit) return false;
    if (DEBUG && depth === 0) {
      console.error(`  [root] after propagation: unknown=${this.unknownCount()}`);
    }

    const [isRow, idx] = this.mostConstrainedLine();
    const lineId = isRow ? idx : this.h + idx;
    const clue = isRow ? this.rows[idx] : this.cols[idx];
    const vals = this.lineValues(isRow, idx);
    analyzeLine(vals, clue);
    const placements = linePlacements(vals, clue);
    if (placements !== null && placements.length >= 2) {
      for (const pl of placements) {
        const t = this.clone();
        t.setLine(isRow, idx, pl);
        if (t.propagate([lineId]) && t.search(depth + 1)) {
          this.cells.set(t.cells);
          this.evals = t.evals;
          return true;
        }
        this.evals = Math.max(this.evals, t.evals);
        if (this.evals >= this.evalLimit) break;
      }
      return false;
    }
    if (placements !== null && placements.length === 1) {
      this.setLine(isRow, idx, placements[0]);
      return this.search(depth + 1);
    }

    // Too many placements to branch on: probe at shallow depth (deeper,
    // trials burn the budget without forcing anything), then branch on a
    // single cell: the unknown cell of the most constrained line whose
    // crossing line is most constrained too.
    if (depth <= 2) {
      const forced = this.probe();
      if (forced.length > 0) return this.search(depth + 1);
    }
    const len = isRow ? this.w : this.h;
    const rowU = new Int32Array(this.h);
    const colU = new Int32Array(this.w);
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++)
        if (this.get(x, y) === UNKNOWN) {
          rowU[y]++;
          colU[x]++;
        }
    let bx = -1;
    let by = -1;
    let bestScore = 1e9;
    for (let p = 0; p < len; p++) {
      const x = isRow ? p : idx;
      const y = isRow ? idx : p;
      if (this.get(x, y) === UNKNOWN) {
        const score = rowU[y] + colU[x];
        if (score < bestScore) {
          bestScore = score;
          bx = x;
          by = y;
        }
      }
    }
    if (bx < 0) return true;
    for (const v of [FILLED, EMPTY]) {
      const t = this.clone();
      const ok = t.trial(bx, by, v) && t.search(depth + 1);
      this.evals = Math.max(this.evals, t.evals);
      if (ok) {
        this.cells.set(t.cells);
        return true;
      }
      if (this.evals >= this.evalLimit) break;
    }
    return false;
  }

  render(): string {
    const out: string[] = [];
    for (let y = 0; y < this.h; y++) {
      let row = '';
      for (let x = 0; x < this.w; x++) row += this.get(x, y) === FILLED ? '#' : '.';
      out.push(row);
    }
    return out.join('\n') + '\n';
  }
}

function solvePuzzle(p: Puzzle, evalLimit: number): { text: string; evals: number; solved: boolean; unknown: number } {
  const s = new Solver(p, evalLimit);
  if (process.env.MAKEFUN_PROP_ONLY) {
    s.propagate(s.allLines());
    return { text: s.render(), evals: s.evals, solved: s.solved(), unknown: s.unknownCount() };
  }
  const solved = s.search(0);
  return { text: s.render(), evals: s.evals, solved, unknown: s.unknownCount() };
}

function main(): void {
  const ids = readdirSync(INPUT_DIR)
    .filter((d) => /^i\d+$/.test(d))
    .sort();
  let remaining = GLOBAL_EVAL_BUDGET;
  for (const id of ids) {
    const dir = join(INPUT_DIR, id);
    const text = readFileSync(join(dir, 'puzzle.txt'), 'utf8');
    const puzzle = parsePuzzle(text);
    const cells = puzzle.w * puzzle.h;
    const cap = Math.min(remaining, 12_000 + cells * 4);
    const r = solvePuzzle(puzzle, cap);
    remaining = Math.max(0, remaining - r.evals);
    if (DEBUG) {
      console.error(`${id} ${puzzle.w}x${puzzle.h} evals=${r.evals} solved=${r.solved} unknown=${r.unknown}`);
    }
    const outDir = join(OUTPUT_DIR, id);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'solution.txt'), r.text, 'utf8');
  }
}

main();
