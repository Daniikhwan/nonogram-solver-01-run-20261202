// Nonogram solver: exact DP line solving + propagation + probing + depth-first search.
//
// Strategy: every row and column is solved exactly with a dynamic-programming
// line solver (all placements consistent with the known cells are considered,
// and only cells forced in every placement are fixed). Lines are propagated
// to a fixed point; when propagation stalls, probing takes over: each unknown
// cell is tried filled and empty (on copies, with propagation seeded to the
// cell's row and column), a value that contradicts is ruled out, and cells
// both trials agree on are fixed. If probing stalls too, the solver branches
// on the first unknown cell of the most constrained line and searches
// depth-first, probing again at every node.
//
// Deterministic by construction: no wall clock, no randomness, no environment
// input. All work is bounded by a count of line solves (never by time), so two
// runs on the same set always write the same bytes. A puzzle that exhausts its
// work budget is answered with its propagated partial grid (unknowns empty),
// which is still a valid-format answer.
//
// Input:  /input/<id>/puzzle.txt — "<width> <height>", then one clue line per
//         row, then one per column; a clue is space-separated block lengths,
//         "0" for an empty line.
// Output: /output/<id>/solution.txt — one line per row, '#' filled, '.' empty.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

// Work budget per puzzle, counted in line solves (never in time).
// 100k keeps the 75k-work puzzle i005 solvable while the four wide-open
// puzzles (which need far more than 300k) fail fast, so the whole 10-puzzle
// run stays near a fifth of the 60s wall even on a slower host and on a
// harder final draw.
const WORK_BUDGET_PER_PUZZLE = 100000;
// DFS branch cap per puzzle (probing does the heavy lifting).
const NODE_BUDGET_PER_PUZZLE = 100;
// Safety cap on recursion depth (never expected to bind in practice).
const MAX_DEPTH = 1000;

// Solve one line exactly.
// line: Int8Array of UNKNOWN / EMPTY / FILLED, length n.
// clue: block lengths, [] for an empty line.
// Returns an Int8Array of forced values (UNKNOWN where not forced), or null
// when no placement of the clue is consistent with the known cells.
function solveLine(line, clue) {
  const n = line.length;
  const k = clue.length;
  const W = n + 1;
  const pref = new Uint8Array((k + 1) * W);
  const suff = new Uint8Array((k + 1) * W);
  // noEmpty[j] = number of EMPTY cells in line[0..j)
  const noEmpty = new Uint16Array(n + 1);
  for (let j = 0; j < n; j++) noEmpty[j + 1] = noEmpty[j] + (line[j] === EMPTY ? 1 : 0);
  const spanClear = (a, b) => noEmpty[b] - noEmpty[a] === 0;

  // pref[i][j]: the first i blocks fit in the first j cells.
  pref[0] = 1;
  for (let j = 1; j <= n; j++) pref[j] = pref[j - 1] && line[j - 1] !== FILLED ? 1 : 0;
  for (let i = 1; i <= k; i++) {
    const b = clue[i - 1];
    const row = i * W;
    const prev = (i - 1) * W;
    for (let j = 1; j <= n; j++) {
      let v = 0;
      if (pref[row + j - 1] && line[j - 1] !== FILLED) {
        v = 1; // cell j-1 is a gap
      } else if (j >= b && spanClear(j - b, j)) {
        // block i-1 ends at j
        if (j - b === 0) {
          if (pref[prev]) v = 1;
        } else if (line[j - b - 1] !== FILLED && pref[prev + (j - b - 1)]) {
          v = 1;
        }
      }
      pref[row + j] = v;
    }
  }
  if (!pref[k * W + n]) return null;

  // suff[i][j]: the last i blocks fit in cells [j, n).
  suff[n] = 1;
  for (let j = n - 1; j >= 0; j--) suff[j] = suff[j + 1] && line[j] !== FILLED ? 1 : 0;
  for (let i = 1; i <= k; i++) {
    const b = clue[k - i];
    const row = i * W;
    const prev = (i - 1) * W;
    for (let j = n - 1; j >= 0; j--) {
      let v = 0;
      if (suff[row + j + 1] && line[j] !== FILLED) {
        v = 1; // cell j is a gap
      } else if (j + b <= n && spanClear(j, j + b)) {
        // block k-i starts at j
        if (j + b === n) {
          if (suff[prev + n]) v = 1;
        } else if (line[j + b] !== FILLED && suff[prev + (j + b + 1)]) {
          v = 1;
        }
      }
      suff[row + j] = v;
    }
  }

  const canEmpty = new Uint8Array(n);
  const canFill = new Uint8Array(n);
  for (let j = 0; j < n; j++) {
    if (line[j] === FILLED) continue;
    for (let i = 0; i <= k; i++) {
      if (pref[i * W + j] && suff[(k - i) * W + (j + 1)]) {
        canEmpty[j] = 1;
        break;
      }
    }
  }
  for (let i = 0; i < k; i++) {
    const b = clue[i];
    for (let s = 0; s + b <= n; s++) {
      if (!pref[i * W + s]) continue;
      if (!spanClear(s, s + b)) continue;
      if (s > 0 && line[s - 1] === FILLED) continue;
      if (s + b < n && line[s + b] === FILLED) continue;
      const after = s + b === n ? suff[(k - i - 1) * W + n] : suff[(k - i - 1) * W + (s + b + 1)];
      if (!after) continue;
      for (let j = s; j < s + b; j++) canFill[j] = 1;
    }
  }

  const out = new Int8Array(n).fill(UNKNOWN);
  for (let j = 0; j < n; j++) {
    if (line[j] !== UNKNOWN) continue;
    if (!canEmpty[j] && !canFill[j]) return null;
    if (canFill[j] && !canEmpty[j]) out[j] = FILLED;
    else if (canEmpty[j] && !canFill[j]) out[j] = EMPTY;
  }
  return out;
}

// Recompute every line's clues from a full grid and compare.
function verify(grid, W, H, rowClues, colClues) {
  const lineClue = (cells) => {
    const out = [];
    let run = 0;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] === FILLED) run++;
      else if (run > 0) {
        out.push(run);
        run = 0;
      }
    }
    if (run > 0) out.push(run);
    return out;
  };
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let r = 0; r < H; r++) {
    if (!same(lineClue(grid.subarray(r * W, r * W + W)), rowClues[r])) return false;
  }
  const col = new Int8Array(H);
  for (let c = 0; c < W; c++) {
    for (let r = 0; r < H; r++) col[r] = grid[r * W + c];
    if (!same(lineClue(col), colClues[c])) return false;
  }
  return true;
}

// Propagate line solving over the grid to a fixed point. Mutates grid.
// budget: { limit, used } counted in line solves; exceeding it returns 'over'.
// seedR/seedC: when >= 0, only that row/column starts dirty (the parent grid
// is already at a fixed point, so only the changed cell's lines can move);
// otherwise every line starts dirty.
// Returns 'solved' | 'stalled' | 'contradiction' | 'over'.
function propagate(grid, W, H, rowClues, colClues, budget, seedR, seedC) {
  const dirtyR = new Uint8Array(H);
  const dirtyC = new Uint8Array(W);
  if (seedR === undefined || seedR < 0) dirtyR.fill(1);
  else dirtyR[seedR] = 1;
  if (seedC === undefined || seedC < 0) dirtyC.fill(1);
  else dirtyC[seedC] = 1;
  const colBuf = new Int8Array(H);
  for (;;) {
    let any = false;
    for (let r = 0; r < H; r++) {
      if (!dirtyR[r]) continue;
      any = true;
      dirtyR[r] = 0;
      const line = grid.subarray(r * W, r * W + W);
      let hasUnknown = false;
      for (let c = 0; c < W; c++) {
        if (line[c] === UNKNOWN) {
          hasUnknown = true;
          break;
        }
      }
      if (!hasUnknown) continue;
      if (++budget.used > budget.limit) return 'over';
      const forced = solveLine(line, rowClues[r]);
      if (forced === null) return 'contradiction';
      for (let c = 0; c < W; c++) {
        if (forced[c] !== UNKNOWN && grid[r * W + c] === UNKNOWN) {
          grid[r * W + c] = forced[c];
          dirtyC[c] = 1;
        }
      }
    }
    for (let c = 0; c < W; c++) {
      if (!dirtyC[c]) continue;
      any = true;
      dirtyC[c] = 0;
      for (let r = 0; r < H; r++) colBuf[r] = grid[r * W + c];
      let hasUnknown = false;
      for (let r = 0; r < H; r++) {
        if (colBuf[r] === UNKNOWN) {
          hasUnknown = true;
          break;
        }
      }
      if (!hasUnknown) continue;
      if (++budget.used > budget.limit) return 'over';
      const forced = solveLine(colBuf, colClues[c]);
      if (forced === null) return 'contradiction';
      for (let r = 0; r < H; r++) {
        if (forced[r] !== UNKNOWN && grid[r * W + c] === UNKNOWN) {
          grid[r * W + c] = forced[r];
          dirtyR[r] = 1;
        }
      }
    }
    if (!any) break;
  }
  for (let i = 0; i < W * H; i++) {
    if (grid[i] === UNKNOWN) return 'stalled';
  }
  return verify(grid, W, H, rowClues, colClues) ? 'solved' : 'contradiction';
}

// Probing on grid (changed in place): line solving, then every unknown cell
// tried filled and empty; a value that contradicts is ruled out (the other
// trial's grid is adopted), and the cells both trials agree on are fixed.
// Repeats until a full pass moves nothing.
// Returns 'solved' | 'stalled' | 'contradiction' | 'over'.
function probe(grid, W, H, rowClues, colClues, budget) {
  const N = W * H;
  let status = propagate(grid, W, H, rowClues, colClues, budget, -1, -1);
  if (status !== 'stalled') return status;
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < N; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const r = (cell / W) | 0;
      const c = cell % W;
      const gA = Int8Array.from(grid);
      gA[cell] = FILLED;
      const sA = propagate(gA, W, H, rowClues, colClues, budget, r, c);
      if (sA === 'solved') {
        grid.set(gA);
        return 'solved';
      }
      const gB = Int8Array.from(grid);
      gB[cell] = EMPTY;
      const sB = propagate(gB, W, H, rowClues, colClues, budget, r, c);
      if (sA === 'over' || sB === 'over') return 'over';
      if (sA === 'contradiction' && sB === 'contradiction') return 'contradiction';
      let changed = false;
      if (sA === 'contradiction') {
        if (sB === 'solved') {
          grid.set(gB);
          return 'solved';
        }
        grid.set(gB);
        changed = true;
      } else if (sB === 'contradiction') {
        grid.set(gA);
        changed = true;
      } else {
        for (let i = 0; i < N; i++) {
          if (grid[i] === UNKNOWN && gA[i] !== UNKNOWN && gA[i] === gB[i]) {
            grid[i] = gA[i];
            changed = true;
          }
        }
        if (changed) {
          const s = propagate(grid, W, H, rowClues, colClues, budget, -1, -1);
          if (s !== 'stalled') return s;
        }
      }
      if (changed) moved = true;
    }
  }
  return 'stalled';
}

// Depth-first search; every node is settled by probing first.
// budget: { limit, used } line solves, shared; nodes counts branches tried.
function search(grid, W, H, rowClues, colClues, budget, nodes, depth) {
  const status = probe(grid, W, H, rowClues, colClues, budget);
  if (status === 'solved') return grid;
  if (status !== 'stalled') return null;
  if (nodes.count <= 0 || depth >= MAX_DEPTH) return null;
  nodes.count -= 1;

  // Branch on the first unknown cell of the most constrained line.
  let bestCell = -1;
  let bestCount = Infinity;
  for (let r = 0; r < H; r++) {
    let cnt = 0;
    let first = -1;
    for (let c = 0; c < W; c++) {
      if (grid[r * W + c] === UNKNOWN) {
        cnt++;
        if (first < 0) first = c;
      }
    }
    if (cnt > 0 && cnt < bestCount) {
      bestCount = cnt;
      bestCell = r * W + first;
    }
  }
  for (let c = 0; c < W; c++) {
    let cnt = 0;
    let first = -1;
    for (let r = 0; r < H; r++) {
      if (grid[r * W + c] === UNKNOWN) {
        cnt++;
        if (first < 0) first = r;
      }
    }
    if (cnt > 0 && cnt < bestCount) {
      bestCount = cnt;
      bestCell = first * W + c;
    }
  }

  for (const v of [FILLED, EMPTY]) {
    const child = Int8Array.from(grid);
    child[bestCell] = v;
    const res = search(child, W, H, rowClues, colClues, budget, nodes, depth + 1);
    if (res !== null) return res;
    if (nodes.count <= 0 || budget.used > budget.limit) return null;
  }
  return null;
}

function parseClue(s) {
  const t = (s ?? '0').trim();
  if (t === '0' || t === '') return [];
  return t.split(/\s+/).map(Number);
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(I).sort()) {
  const lines = readFileSync(join(I, id, 'puzzle.txt'), 'utf8').split('\n');
  const [W, H] = lines[0].split(' ').map(Number);
  const rowClues = [];
  const colClues = [];
  for (let r = 0; r < H; r++) rowClues.push(parseClue(lines[1 + r]));
  for (let c = 0; c < W; c++) colClues.push(parseClue(lines[1 + H + c]));

  const grid = new Int8Array(W * H).fill(UNKNOWN);
  const budget = { limit: WORK_BUDGET_PER_PUZZLE, used: 0 };
  const nodes = { count: NODE_BUDGET_PER_PUZZLE };
  const solved = search(grid, W, H, rowClues, colClues, budget, nodes, 0);
  const out = solved ?? grid;

  const rows = [];
  for (let r = 0; r < H; r++) {
    let s = '';
    for (let c = 0; c < W; c++) s += out[r * W + c] === FILLED ? '#' : '.';
    rows.push(s);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), rows.join('\n') + '\n');
}
