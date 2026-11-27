# diff-speed-solve

A faster drop-in for makefun-diff 1.0.0: `solve.js` answers every `{ old, new }`
with exactly make.fun's own patch, and `main.ts` is the program the harness
runs over the cases. Same greedy Myers search, same tie-break, same patch —
the speed comes from interning lines to integers and keeping the search's
furthest points in one flat typed array instead of a linked list of paths.

[![diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/satsuki-sys/diff-speed-solve/rank.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/satsuki-sys/diff-speed-solve/reward.svg)](https://make.fun/c/diff-speed-01-run-20261126)
