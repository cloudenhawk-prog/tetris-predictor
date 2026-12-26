# The game and our simulated data

A live snapshot: what we observed, what the simulation assumes, and what doesn't match yet. Models learn almost only
from simulated games, so **this decides how good they can get**. When recordings disagree with a line: change the line,
the setting next to it, and train again. Checked 26 December 2026: 22 games, about 10,250 rows.

## How the data is made

- `row-generator.ts` makes the rows, `engine.ts` has the rules, `priced-play.ts` and `self-play.ts` play the games.
- **A row:** first the gaps (`emptyLayouts`), then each free run is filled from the left with blocks drawn one by one
  from the width odds of that turn (`schedule`), with a bonus for a block that fills the run (`exactFitBonus`).
- **Dogs** come from a clock per game (`BombClock`), not by chance.
- **Practice games** (priced design) start on: a real recorded board (33%); else late, turn 257-1100 (25%); else half
  at a random turn up to 307, half at turn 0. Late and random starts get their board from random moves, so those
  boards are less natural.
- Recordings fit the generator (`npm run calibrate-rows`) and check it (`npm run compare-rows`). Two long games are held
  out from the starting boards (`real-boards.ts`), not from the fit.

## What doesn't match yet (fix before the next long training)

1. **Whole rows are put together differently.** Average block sizes match, but the combinations don't (checked
   from turn 300). `compare-rows` only looks at averages, so it misses this. Share of rows, real / simulated:

   | Blocks in the row | Turns 300-399 | 400-599 | 600-800 |
   | --- | --- | --- | --- |
   | 3+3 | 14 / 7% | 19 / 7% | 24 / 11% |
   | 1+2+4 | 30 / 17% | 26 / 18% | 22 / 13% |
   | 2+2+2 | 8 / 4% | 9 / 4% | 7 / 2% |
   | 2+4 | 12 / 17% | 11 / 17% | 8 / 17% |
   | 2+2+3 | 4 / 11% | 5 / 11% | 4 / 9% |
   | 1+2+3 | 5 / 10% | 4 / 10% | 2 / 9% |

2. **Late rows are harder than simulated, from turn 400 already.** Rows with only 3- and 4-wide blocks, real / simulated:
   24 / 26% at 300-399, 35 / 25% at 400-599, 55 / 37% at 600-699, 45 / 37% from 700 on. These are what fill a board.
3. **Rows aren't independent.** At turns 400-599 a row of only 3-4 wide blocks follows another one 28% of the time, and
   any other row 40%. The generator draws each row on its own.

Likely fix: draw whole rows from recorded combinations per stage, with the previous row taken into account, and make
`compare-rows` check combinations and pairs of rows.

## What we observed

| Finding | How sure | Setting |
| --- | --- | --- |
| Rows get harder until about turn 257, then stay level until about 400 | Strong | `schedule` |
| They get harder again from about 400-600, hardest around 600-700 | Good; the shape is unsure | `schedule.lastStage`, one step at 600. No model trained on it yet |
| Always one gap (57%) or two (43%), at every stage | Strong | `emptyLayouts` |
| Gaps favour the edges, and pairs sit side by side half the time | Strong | `emptyLayouts` |
| A run of 2-4 free cells is mostly filled by one block | Strong | `exactFitBonus` |
| A dog comes every 24 rows, first around turn 21 | Strong: 334 of 356 gaps within a row of 24 or a multiple | `bombGaps`, `firstBombTurn` |
| The dog is the leftmost of the row's narrowest blocks, never 4 wide | Strong: 376 of 377 | `bombCell` |
| Trial Mode and real rounds have the same rows | Good: sizes match at every stage from turn 257 | none needed |
| Rows don't depend on the board (height, filled cells, blocks) | Good | none needed |
| A board left with fewer than three rows is topped up to three, except in the first turns | Strong: 90 of 91 | `topsUpAfterPush` |
| Restarting on the board changes only the Next Row; leaving with Back first keeps the row too | Good; 2 of 43 on Recoil gave the same row | `priced-play.ts` |
| A restart takes about 2 minutes, about 13 turns of play | Good | `RESTART_PRICE` |
| Many 3- and 4-wide blocks on the board warn earlier than height | Good, but 6 games | an input of the priced model |
| With 9 rows some boards can't be saved by any row (6 of 80), with 8 rows none (0 of 91) | Fair | `isDeadlock` |
| Points per destroyed block, 1 to 4 wide: 5, 12, 20, 30; about 1.2x for two rows in a turn, 1.3x for three | Points good, bonus weak | not used in training |

## What the simulation assumes (unproven)

- Difficulty depends only on the turn: not on score, rows cleared, account or date.
- Difficulty rises in a straight line to turn 257, and jumps at 600.
- **Rows after turn 960 are like those of 600-960.** We have no rows from there, and only 2 games past 850, while
  56,000 takes about 1,180 turns.
- Gap positions don't change with the turn, and don't influence the block sizes beyond the run they leave.
- A row after a restart is a normal, new row. A dog that was due stays due.
- Dogs keep their rhythm after a restart, a bell or a top-up. The model knows the next dog in 80% of practice games.
- Rows of a top-up are normal rows and count as turns.
- A bell works the same at any time, and its use doesn't change later rows.

## Not simulated

- **Gifts and the bells in them.** About every 30 rows; 6 of the first 16 destroyed gave a bell. So the real game is
  slightly kinder than ours.
- Misreads, lag and turns the bot counts wrongly.
- Points: `evaluate-bells` counts a flat 47.4 per turn, and practice rewards turns.

## Open questions

- Is there a pattern behind the order of rows, such as fixed row types taking turns?
- Do rows ease off after turn 700, or was 600-700 bad luck? What comes after 960? Recoil's round will show some of it.
- Does a restart really leave the dog and gift rhythm alone? Rejected rows don't show whether they had a dog.
- Are bad stretches (many wide rows in a row, as on Recoil from turn 850) as common in the simulation?

## Reading recordings

- `nextRow` is reliable. Extra rows of a top-up aren't in it, only their number (`refillPushes`).
- Rows rejected by a restart are in the `reload` events: count them too, or the rows look easier than they are.
- Skip turns marked `unexplained` or `boardAfterPredicted` when checking rules or dogs.
