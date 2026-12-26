# What we know about the real game

The row generator (`src/domain/puzzle/row-generator.ts`) is built on these findings, and the model
trains on its rows. **When new recordings disagree with a line here: change the line, change the
setting next to it, then retrain** ([training-handoff.md](training-handoff.md)).

Check them against all recordings with `npm run compare-rows`. Last checked 26 December 2026:
10,061 rows, 1,015 of them from turn 600 on.

| Finding | Evidence | Generator setting |
| --- | --- | --- |
| Rows get harder, then level off around turn 200-260. 1-wide blocks go from about 42% to 19%, 3- and 4-wide from about 22% to 47%. | Strong | `schedule` |
| **Rows get harder again from about turn 600.** 3-wide goes from about 27% to 33%, 2-wide from 33% to 28%, 1-wide from 19% to 15%. On the same boards, real rows were worse than simulated ones (which stayed level) by 7.7 ± 1.4 turns of value; before turn 600 there was no difference. | Good: 1,015 rows, seen in all 4 trial games that got there. Unsure: the shape. It looks strongest at 600-700, and may ease off after | `schedule.lastStage`, since 26 December. No model has been trained with it yet |
| One gap in about 58% of rows, otherwise two, and this doesn't change over time. Gaps favour the edges, and pairs sit side by side about half the time. | Strong | `emptyLayouts` |
| A run of 2-4 free cells is mostly filled by one block. | Strong | `exactFitBonus` |
| A dog (bomb) comes about every 24 rows pushed, the first around turn 21. | Strong: 103 of 105 gaps are within one row of 24 or a multiple of it (a dog in between went off unseen) | `bombGaps`, `firstBombTurn` |
| The gap varies by a row now and then (23 or 25). | Unsure: about 1 in 6, and our turn count may have slipped instead | `bombGaps` |
| The dog is the leftmost of the row's narrowest blocks. | Strong: 114 of 114 | `bombCell` |
| Rows don't depend on the board (height, filled cells, number of blocks). | Good: 966 late rows, two games | None needed |
| **A nearly empty board is topped up to three rows.** After the first turns, a push that leaves fewer than three rows is followed by extra rows until there are three. | Strong: 90 of 91 (the exception is probably a misread). In the first two turns the board stayed at two rows (5 of 5) | `topsUpAfterPush` in `engine.ts`, since 26 December. The model trained on 25 December did not have it yet. Turn counts in older recordings slip by a row each time |
| Closing the game **on the board** and reopening it keeps the board, score and bells, but draws a new Next Row. Leaving with Back first keeps the row. | Good: new row 4 of 4 times on the board, same row 3 of 3 times after Back | Not in the simulation yet (see the handoff) |

## Playing and training well

What this means for using a model and training the next one (steps in [training-handoff.md](training-handoff.md)).
No model has been trained with these yet; the bot already follows those on restarts and bells.

| Finding | Evidence | Use |
| --- | --- | --- |
| **Too many 3- and 4-wide blocks is the real warning sign**, more than height. At height 5-6, the third of boards with the fewest 1-2 wide blocks got to 9 rows or more within 20 turns 50% of the time, the third with the most 7%. The current model undervalues this. | Good: 1,064 boards from turn 260 on, but only 6 games | Give the model the mix of block sizes |
| **Act two rows from the top, not one.** With one row left, some boards can't be saved by any Next Row. | Fair: 6 of 80 boards 9 rows high, 0 of 91 boards 8 rows high | Restart early; count such boards as lost in training |
| **A restart costs about 13 turns of time** (136 s, against about 12 s a turn on Recoil). | Good: 31 restarts | Count work in turns; restart when it saves more than it costs |
| **Bells are the last resort**: when no move survives and restarts would cost more than about 10. | A choice, not a measurement | `BELL_WORTH`; never let the search count on a bell as free |
| **On a bad board, use a bell with a decent Next Row.** The next 12 turns took 3.4 restarts after a bell on a poor row, 2.1 on a middling and 1.4 on a good one. On most other stuck boards the row made no difference. | Weak: 8 simulated boards | Leave a poor row, don't wait for the best |

Still open: how early restarting pays off on calm boards, and whether giving up a bad round can be worth one of the
three attempts.

**Not known yet**

- Whether a restart moves the dog or gift schedule.
- Whether rows ease off again after turn 700 (only 470 rows so far).
- How often a gift box gives a Little Bell: 6 of 16 destroyed gifts so far (three games). Every free bell came in
  the turn a gift was destroyed; it is not a fixed number of points.
- When gifts come: in the longest game about every 30-32 rows (turns 28, 58, 120, 150, 181, 212, 242, 274, 303,
  335, 365, then 420 and 450). None seen in Trial Mode yet. Not in the generator.
- Whether the order of rows matters. Probably not: replaying real rows in order (30 simulated games) went no
  better than the same rows shuffled.
- Whether Trial Mode and real rounds have the same rows. They look alike so far.

Dogs on turns marked `unexplained` don't count as evidence: some are old dogs that fell to the
bottom row.
