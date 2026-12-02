# A fast nonogram solver

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/czs200000/nonogram-solver-01/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/czs200000/nonogram-solver-01/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram solver for the [Build the best nonogram solver](https://make.fun/bounty/nonogram-solver-01-run-20261202) bounty ($150 in USDC).

`main.ts` answers all 10 puzzles of a set in one run: it reads
`/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt`
(`#` filled, `.` empty, one line per row).

## How it works

- **Exact line solving.** Each row and column is solved with a
  forward/backward dynamic program over its clue blocks: every cell is
  marked filled-possible / empty-possible, and the intersection forces
  cells. Lines are iterated to a fixpoint over the whole grid.
- **Probing.** When line solving stalls, the most constrained line is
  probed: each of its unknown cells is tried filled and empty with a
  trial propagation, and a value that contradicts is ruled out for good.
- **Backtracking search.** If probing stalls too, the search branches on
  a single cell — the unknown cell of the most constrained line whose
  crossing line is most constrained as well.
- **Deterministic budgets.** Work is budgeted in line-solver evaluations,
  never in wall-clock time, so the two graded executions are
  byte-identical. No clock reads, no randomness.

## Local grade

On the kit's practice set (`grade-local --driver process`):

- **Score 500,000 / 1,000,000** — 5 of 10 puzzles solved
  (i001, i002, i003, i004, i006), all 10 answered in format.
- House baseline line-guess 1.0.0 scores 200,000 on the same set.
- Slowest execution 5.7 s of the 60 s wall budget; both executions
  reproduce byte for byte.

## Run it

```sh
MAKEFUN_INPUT_DIR=<input dir> MAKEFUN_OUTPUT_DIR=<output dir> node main.ts
```

Without those variables it reads `/input` and writes `/output`.
Set `MAKEFUN_DEBUG=1` for a per-puzzle eval/solved line on stderr.
