# What we know about the real game

The row generator (`src/domain/puzzle/row-generator.ts`) is built on these findings, and the model
trains on its rows. **When new recordings disagree with a line here: change the line, change the
setting next to it, then retrain** ([training-handoff.md](training-handoff.md)).

Check them against all recordings with `npm run compare-rows`. Last checked 25 December 2026:
10 games, 3,370 rows; two games go past turn 526 (639 and 959).

| Finding | Evidence | Generator setting |
| --- | --- | --- |
| Rows get harder, then level off around turn 200-260. 1-wide blocks go from about 42% to 19%, 3- and 4-wide from about 22% to 47%. | Strong | `schedule` |
| One gap in about 58% of rows, otherwise two, and this doesn't change over time. Gaps favour the edges, and pairs sit side by side about half the time. | Strong | `emptyLayouts` |
| A run of 2-4 free cells is mostly filled by one block. | Strong | `exactFitBonus` |
| A dog (bomb) comes about every 24 rows pushed, the first around turn 21. | Strong: 103 of 105 gaps are within one row of 24 or a multiple of it (a dog in between went off unseen) | `bombGaps`, `firstBombTurn` |
| The gap varies by a row now and then (23 or 25). | Unsure: about 1 in 6, and our turn count may have slipped instead | `bombGaps` |
| The dog is the leftmost of the row's narrowest blocks. | Strong: 114 of 114 | `bombCell` |
| Rows don't depend on the board (height, filled cells, number of blocks). | Good: 966 late rows, two games | None needed |
| Closing the game **on the board** and reopening it keeps the board, score and bells, but draws a new Next Row. Leaving with Back first keeps the row. | Good: new row 4 of 4 times on the board, same row 3 of 3 times after Back | Not in the simulation yet (see the handoff) |

**Not known yet**

- Whether a restart moves the dog or gift schedule.
- Whether anything changes after turn 600 or so.
- How often a gift box gives a Little Bell: 6 of 16 destroyed gifts so far (three games). Every free bell came in
  the turn a gift was destroyed; it is not a fixed number of points.
- When gifts come: in the longest game about every 30-32 rows (turns 28, 58, 120, 150, 181, 212, 242, 274, 303,
  335, 365, then 420 and 450). None seen in Trial Mode yet. Not in the generator.
- Whether the order of rows matters. Probably not: replaying real rows in order (30 simulated games) went no
  better than the same rows shuffled.
- Whether Trial Mode and real rounds have the same rows. They look alike so far.

Dogs on turns marked `unexplained` don't count as evidence: some are old dogs that fell to the
bottom row.
