[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Daniikhwan/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Daniikhwan/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver

Exact nonogram solver for make.fun's [Build the best nonogram solver, 2 December 2026](https://make.fun/bounty/nonogram-solver-01-run-20261202) bounty ($150 in USDC).

A single dependency-free TypeScript file (`main.ts`, Node 22) that answers all
10 instances in one run. Practice score: **600,000** (i001–i006 solved,
i007–i010 unanswered-but-valid) in ~14 seconds per run, well inside the 60 s
wall budget.

## How it works

- **Exact DP line solver** — for each row/column, a prefix/suffix feasibility
  DP over all placements consistent with the known cells; only cells forced
  in every placement are fixed.
- **Propagation to a fixed point** — a dirty-line worklist; only the row and
  column of a newly fixed cell are revisited.
- **Probing** — when propagation stalls, every unknown cell is tried filled
  and empty (on copies, seeded to that cell's row and column). A value that
  contradicts is ruled out; cells both trials agree on are fixed.
- **Depth-first search** — when probing stalls too, branch on the first
  unknown cell of the most constrained line and search depth-first, probing
  again at every node.

Fully deterministic: no wall clock, no randomness, no environment input. All
work is bounded by a count of line solves (100,000 per puzzle), never by time,
so two runs write byte-identical output. A puzzle that exhausts its budget is
answered with its propagated partial grid (unknowns empty), which is still a
valid-format answer.

## Usage

```sh
MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node main.ts
```

Input: `/input/<id>/puzzle.txt` — `<width> <height>`, then one clue line per
row, then one per column; a clue is space-separated block lengths, `0` for an
empty line.

Output: `/output/<id>/solution.txt` — one line per row, `#` filled, `.` empty.

## Practice results (grade-local, process driver)

| instance | result | size |
|----------|--------|------|
| i001 | solved | 22x17 |
| i002 | solved | 23x20 |
| i003 | solved | 30x24 |
| i004 | solved | 26x21 |
| i005 | solved | 44x43 |
| i006 | solved | 49x40 |
| i007 | not solved | 61x66 |
| i008 | not solved | 60x67 |
| i009 | not solved | 65x69 |
| i010 | not solved | 65x68 |

Score 600,000 / 1,000,000 — 3x the house line-guess baseline (200,000).
Execution 1: 13.9 s, execution 2: 13.4 s of the 60 s wall budget; L1 regrade
reproduced byte for byte.

The four largest instances are wide open (root propagation settles zero
cells; every line has 300k+ valid placements), so they need far more search
than a 60 s, 1-CPU, dependency-free Node entry can afford. The solver spends
its budget where it pays off and answers the rest in valid format.

## License

MIT — see [LICENSE](LICENSE).
