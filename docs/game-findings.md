# The game and our simulated data

A live snapshot: what we observed, what the simulation assumes, and what doesn't match yet. Models learn almost only
from simulated games, so **this decides how good they can get**. When recordings disagree with a line: change the line,
the setting next to it, and train again. Checked 26 December 2026: 22 games, about 10,250 rows.

## How the data is made

- `row-generator.ts` makes the rows, `engine.ts` has the rules, `priced-play.ts` and `self-play.ts` play the games.
- **A row** is a recorded one, with odds that also depend on the last 6 rows: first a combination of block sizes by the odds of that turn (`ROW_STAGES`), then one of its
  recorded arrangements (`ROW_LAYOUTS`). `npm run calibrate-rows` builds both tables (`row-tables.ts`) from the recordings.
- **Dogs** come from a clock per game (`BombClock`), not by chance.
- **Practice games** (priced design) start on: a real recorded board (33%); else late, turn 257-1100 (25%); else half
  at a random turn up to 307, half at turn 0. Late and random starts get their board from random moves, so those
  boards are less natural.
- Check the generator with `npm run compare-rows`. Two long games are held out from the starting boards
  (`real-boards.ts`), not from the tables.

## How rows get harder: in stages, set by the turn alone

Measured by the share of **wide rows** (only 3- and 4-wide blocks), which fill the board. Same in every game, Trial Mode or
real. Time played, points per turn, stack height and the place between two dogs make no difference.

| Turns | Wide rows | How sure |
| --- | --- | --- |
| 0-149 | 2-16%, with a peak of 38% at 70-74 | Good: 20 games |
| 150-399 | 22-29%, about level | Strong |
| 400-589 | 35% | Strong: 14 games |
| **590-679** | **59%** | Strong: 10 games, sharp edges |
| 680-739, then 740-779 | 30%, then 59% | Good: same in 3 games |
| 780-819, then 820-879 | 29%, then 56% | Good: same in 3 games |
| 880-919 | 31% | Fair: 2 games, 80 rows |
| 920-1165 | 42% as one stage | **Weak: 285 rows, nearly all from one game** |

So it doesn't settle at 600: it goes up and down in waves of 40-90 turns. After 920 there may be more waves, but we can't
tell yet, so the generator uses one level there. **No model has trained on these stages yet.**

**Not overfitted, as far as we can test:** tables made without some games predict those games better with these 20 stages
than with fewer, also from turn 680 on. 99.6% of the rows in a game also occur in other games.

## Earlier rows matter too

- **After many wide rows a wide one gets less likely, and the other way round.** More than one above normal in the last 5
  rows: 11%. More than one below: 59%. Each of the last 5 rows counts about equally, and the effect is gone after 8-9.
- This comes on top of the stages: those fall at the same turns in every game, whatever came before.
- The same row almost never comes twice in a row (about 1 in 750).
- In the generator: `RowHistory` and `balance`. It gets most of the way:

  | From turn 150 | Real | Without | With |
  | --- | --- | --- | --- |
  | Variation in wide rows per 10 rows (1 = chance) | 0.42 | 1.08 | 0.53 |
  | Four wide rows in a row, per 1,000 | 4.5 | 18.5 | 7.9 |

- The search uses it. The network doesn't see earlier rows, nor do the bot's checks in `reload.ts`.
- After a restart the effect looks the same but weaker (90 restarts, not certain). We assume it's the same.

## What we observed

| Finding | How sure | Setting |
| --- | --- | --- |
| The game deals from a limited set: about 350 different rows, and half of all late rows come from only 20 | Strong | `ROW_LAYOUTS` |
| 11 combinations of block sizes make up 95%. Most common: 1+2+4, 3+3, 3+4, 2+4, 2+2+2 | Strong | `ROW_STAGES` |
| Some arrangements never come: 2+2+3 uses 6 of its 12 | Strong | `ROW_LAYOUTS` |
| Always one gap (57%) or two (43%) | Strong | in the layouts |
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
- **Rows after turn 1,165 are like those of 920-1,165.** We have none from there.
- How a combination is arranged doesn't change with the turn. From turn 400 on, only the share of wide rows differs per
  stage; the mix within wide and other rows is shared, since late stages have few rows.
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

- What comes after turn 920? Do the waves go on? Every game that gets there helps.
- How exactly does the game balance its rows? No fixed deck size fits, and ours is still a bit too random.
- Does a restart really leave the dog and gift rhythm alone? Rejected rows don't show whether they had a dog.
- Are bad stretches (many wide rows in a row, as on Recoil from turn 850) as common in the simulation?

## Reading recordings

- `nextRow` is reliable. Extra rows of a top-up aren't in it, only their number (`refillPushes`).
- Rows rejected by a restart are in the `reload` events: count them too, or the rows look easier than they are.
- Skip turns marked `unexplained` or `boardAfterPredicted` when checking rules or dogs.
