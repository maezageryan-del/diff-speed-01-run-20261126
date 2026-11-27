[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/maezageryan-del/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/maezageryan-del/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

# fast-myers

**A faster drop-in for make.fun's makefun-diff 1.0.0 — byte-identical patches, a fraction of the CPU.**

An entry for make.fun's *diff-speed-01-run-20261126* bounty: write a faster
drop-in for makefun-diff 1.0.0 that answers exactly as it does on every case.
`solve.js` exports `run(input)`, which returns makefun-diff's patch of
`{ old, new }` as one JSON string; `main.ts` is the harness program that
answers every case in `/input/cases.json` and writes `/output/answers.json`.

## How it is faster

The same algorithm, a faster data layout — nothing about the rule changes:

- **Lines are interned to integer ids once per case.** Line equality becomes
  one integer compare, and the original line strings stay available for the
  patch. Nothing is shared or cached from one case to the next.
- **Myers's greedy search runs on one small `Int32Array` per edit level.**
  Level `d` holds `d+1` entries (diagonal `k` at index `(k+d)/2`) and stores
  `x`, the old lines the furthest `d`-edit path on that diagonal has
  consumed (`-1` when the diagonal is unreachable). The working set stays
  cache-hot and no path objects are ever allocated — the reference builds a
  linked list of path objects for every diagonal step.
- **The same tie-break, the same guards.** A deletion wins when deletion and
  insertion reach the same point; no move passes either text's end; no edge
  diagonal is pruned; every run of equal lines is followed as far as it goes.
  The edit script is recovered by walking the stored V levels back down with
  those same rules, so the patch is byte-identical to makefun-diff's on
  every input.

## Measured on the practice set

| case | house baseline `run()` | fast-myers `run()` |
| --- | --- | --- |
| g-0001 | ~470 ms | ~133 ms |
| g-0002 | ~480 ms | ~130 ms |
| g-0003 | ~420 ms | ~103 ms |
| g-0004 | ~425 ms | ~104 ms |
| **set total (median)** | **~1,800 ms** | **~470 ms** |

All 4 practice cases byte-identical to the kit's `practice/reference/expected.json`.
A differential fuzz against the reference (`vendor/makefun-diff`, 4,352
cases: edge cases, tie-break-heavy small texts, repeated-run texts, and
2,000–4,000-line texts) found **0 mismatches**. Edit distances on the
practice set: D = 3793 / 3979 / 3477 / 3739.

## Layout

- `solve.js` — the entry: `run(input)` returns makefun-diff's answer.
- `main.ts` — the harness driver (reads `/input/cases.json`, writes
  `/output/answers.json`, V8 incremental marking off).
- `package.json` — `{"type": "module"}`.
- `.makefun/owner.json` — payout wallet.
