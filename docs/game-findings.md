# What we know about the real game

The row generator (`src/domain/puzzle/row-generator.ts`) is built on these findings, and the model
trains on its rows. **When new recordings disagree with a line here: change the line, change the
setting next to it, then retrain** ([training-handoff.md](training-handoff.md)).

Check them against all recordings with `npm run compare-rows`. Last checked 25 December 2026:
7 games, 2,208 rows, but only one game goes past turn 526.

| Finding | Evidence | Generator setting |
| --- | --- | --- |
| Rows get harder, then level off around turn 200-260. 1-wide blocks go from about 42% to 19%, 3- and 4-wide from about 22% to 47%. | Strong | `schedule` |
| One gap in about 58% of rows, otherwise two, and this doesn't change over time. Gaps favour the edges, and pairs sit side by side about half the time. | Strong | `emptyLayouts` |
| A run of 2-4 free cells is mostly filled by one block. | Strong | `exactFitBonus` |
| A dog (bomb) comes about every 24 rows pushed, the first around turn 21. | Strong: all 63 gaps are within one row of 24 or a multiple of it (a dog in between went off unseen) | `bombGaps`, `firstBombTurn` |
| The gap varies by a row now and then (23 or 25). | Unsure: 10 of 63, and our turn count may have slipped instead | `bombGaps` |
| The dog is the leftmost of the row's narrowest blocks. | Strong: 70 of 70, 31 of them ties | `bombCell` |
| Rows don't depend on the board (height, filled cells, number of blocks). | Good: 966 late rows, two games | None needed |

**Not known yet**

- Whether anything changes after turn 600 or so.
- What gives a free Little Bell. Likely the red gift boxes on some 1-wide blocks: one was there shortly
  before 4 of the 6 seen so far, but several gifts gave no bell. None seen in Trial Mode. Every turn
  now records the bell count and the gifts (`bellsAfter`, `gifts`).
- Whether Trial Mode and real rounds have the same rows. They look alike so far.

Dogs on turns marked `unexplained` don't count as evidence: some are old dogs that fell to the
bottom row.
