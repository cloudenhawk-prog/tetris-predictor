# The game and our simulated data

A live snapshot: how much we know, what we observed, what we assume. Models learn almost only from simulated games, so
**this decides how good they can get**. Checked 26 December 2026: 22 games, about 11,360 rows.

**Rules for this file**

1. Any change to an observation, an assumption or the generator means **a new model has to be trained, eventually**. Note it
   under "Changed since the last training".
2. We have few games. Treat a finding by its status, and don't fit the generator closer than that:
   - **Rule:** seen hundreds of times without real exceptions. Built in as is.
   - **Likely:** same in 9 or more games. Built in, but nothing else is made impossible.
   - **Hypothesis:** few games or rows. Only a loose fit, or just noted until more games come in.
3. Write down what we saw, with counts, apart from how we read it. New data may change the reading.
4. What we saw often becomes more likely, never the only thing possible.

## Changed since the last training

The playing model (`priced`, 25 December) learned from easier, simpler rows. It hasn't seen: the topped-up boards, the
stages from turn 400, real combinations of boxes, the balance with earlier rows, or gifts.

Found after the training of 26 December (`aware`, which did see the above but isn't better), so **not in the generator yet**: rows get easier from turn 1,175 and again from
1,370 (below). It matters little for reaching 56,000 (about turn 1,180), more for playing on after it.

## How much data we have

| Reached turn | Games | Rows in the next 100 turns |
| --- | --- | --- |
| 0 | 22 | 2,023 |
| 100 | 20 | 1,774 |
| 200 | 15 | 1,442 |
| 300 | 14 | 1,395 |
| 400 | 14 | 1,304 |
| 500 | 13 | 1,160 |
| 600 | 9 | 578 |
| 700 | 3 | 304 |
| 800 | 3 | 246 |
| 900 | 2 | 157 |
| 1,000 | 1 | 98 |
| 1,100-1,967 | 1 | 865, all from Recoil's long round |

Good up to about turn 600, thin to 700, and **from 700 on only hypotheses**. 56,000 points takes about 1,180 turns.

## How the data is made

- `row-generator.ts` makes the rows, `engine.ts` has the rules, `priced-play.ts` and `self-play.ts` play the games.
- **A row:** first a combination of box sizes, by the odds of that turn (`ROW_STAGES`) and of the last 6 rows (`balance`).
  Then an arrangement of it with its gaps (`ROW_LAYOUTS`). `npm run calibrate-rows` builds both tables from the recordings.
- **Kept loose:** every possible row can come (0.5% of ours were never seen in a real game), and stages from turn 400 are
  pulled towards their average, as if we had 100 average rows more (`LATE_PRIOR`, `UNSEEN`).
- **Dogs** come from a clock per game (`BombClock`), not by chance.
- **Practice games** (priced design) start on: a real recorded board (33%); else late, turn 257-1100 (25%); else half
  at a random turn up to 307, half at turn 0. Late and random starts get their board from random moves, so those
  boards are less natural.
- Check with `npm run compare-rows`. Two long games are held out from the starting boards (`real-boards.ts`), not from
  the tables.

## Box sizes by turn

"Big rows" have only 3- and 4-wide boxes. They fill the board, so they show best how hard a stretch is.

| Turns | Games | 1 wide | 2 | 3 | 4 | Big rows | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0-49 | 21 | 45% | 35% | 10% | 10% | 9% | Rule |
| 50-149 | 20 | 39% | 37% | 13% | 11% | 15% | Rule |
| 150-399 | 18 | 24% | 36% | 19% | 21% | 24% | Rule |
| 400-589 | 14 | 19% | 34% | 26% | 21% | 35% | Rule |
| 590-679 | 10 | 12% | 25% | 40% | 24% | 59% | Likely |
| 680-919 | 3 | 19% | 30% | 28% | 24% | 42% | Hypothesis, see below |
| 920-1165 | 2 | 14% | 33% | 29% | 24% | 43% | Hypothesis: nearly all from one game |
| 1166-1399 | 1 | 23% | 34% | 23% | 20% | 31% | Hypothesis: one game. Not in the generator |
| 1400-1967 | 1 | 39% | 28% | 21% | 12% | 33% | Hypothesis: one game. Not in the generator |

**Hypothesis: after 680 it goes up and down.** Big rows: 30% at 680-739, 59% at 740-779, 29% at 780-819, 56% at
820-879, 31% at 880-919. For it: the 3 games agree on the turns, and 2,000 simulated tries with only luck and balancing
never gave swings as large. Against it: 3 games, and we chose the edges after seeing them. Built in at a bit more
than half of the swing.

## What we saw, and how we read it now

The left column is what the recordings show and stays true. The reading is ours, and may change with more data.

### Which rows come

| What we saw | How we read it now | Status | In the generator |
| --- | --- | --- | --- |
| About 350 different rows of 593 possible. 99.6% of a game's rows also occur in other games. Half of the late rows come from 20 rows | The game picks from a fixed list, some much more often. Which 20 lead may partly be chance | Likely | Seen rows come more often, unseen ones stay possible |
| 11 combinations make up 95%. Most common: 1+2+4, 3+3, 3+4, 2+4, 2+2+2 | Some combinations are favoured | Rule | `ROW_STAGES` |
| 2+2+3 came in 6 of its 12 arrangements, each 67-78 times, never in the other 6 | Some arrangements aren't in the game's list | Rule | `ROW_LAYOUTS`: the others are very rare |
| One gap in 57% of rows, two in 43% | A row always has one or two gaps | Rule | Only such rows exist |
| Same row twice in a row: 1 in 750. By chance it would be about 1 in 80 | The game avoids repeats | Rule | `RowHistory` |
| After more than one extra big row in the last 5, the next was big 11% of the time; after more than one too few, 59%. Gone after 8-9 rows | The game balances its rows, perhaps by dealing from a shuffled pile. No fixed pile size fits | Likely | `balance`. Still a bit too random: 4 big rows in a row 7.9 times per 1,000, real 4.5 (measured before the late stages were loosened) |

### What makes rows harder

| What we saw | How we read it now | Status | In the generator |
| --- | --- | --- | --- |
| Box sizes change with the turn (table above), at the same turns in different games | The turn sets the difficulty, in steps | Likely to 680, then a hypothesis | `ROW_STAGES` |
| After 680, big rows go 30%, 59%, 29%, 56%, 31% in 3 games | Real steps, more than balancing or luck. Three games can still mislead | Hypothesis | A bit more than half of the swing |
| In one game, 1-wide boxes went from about 12% to 20% around turn 1,175, and to 39% around 1,370, then stayed. Rows with three to five 1-wide boxes became common. Big rows stayed at a third in every 40 turns, without the earlier swings | It gets easier again late, in two steps. Many small boxes leave more ways to move | Hypothesis: one game, but 800 rows and clear steps | Not yet: it still uses the rows of 920-1165 |
| At turns 400-680, time played, points per turn, stack height and the place between two dogs made no difference | Only the turn and the last rows matter | Likely | None of them is used |
| Trial Mode and real rounds had the same box sizes, turns 257-700 | Trial games count as real data | Likely | Both are used |
| Of 90 rows around a restart, big ones were rarer after many big ones, but less clearly | A restart follows the same balance | Hypothesis | Treated as normal rows |

### Dogs, boards and restarts

| What we saw | How we read it now | Status | In the generator |
| --- | --- | --- | --- |
| 346 of 373 gaps between dogs were within a row of 24 or a multiple; the first came around turn 21 | A dog every 24 rows. Multiples are dogs we missed; the other 27 are unexplained | Rule | `bombGaps`, `firstBombTurn` |
| 390 of 394 dogs were in the leftmost of the row's narrowest boxes, none in a 4-wide one | That is how the game places them; the 4 others are probably misreads | Rule | `bombCell` |
| In 5 real rounds a gift first showed around turn 28, then every 30-31 rows. A few weren't seen, mostly ones that were gone at once | A gift comes on a clock, like the dogs | Likely | `GiftClock` |
| All 82 gifts first seen in the bottom row were on a 1-wide box | Only 1-wide boxes carry gifts. A row without one probably passes the gift on | Rule; passing on is a hypothesis | `GiftClock`, on a random 1-wide box |
| 95 gifts were due by that clock, and 19 bells were gained, nearly all as a gift disappeared. Per round: 6 of 28, 5 of 20, 1 of 20, 5 of 21, 2 of 6 | About 20% of gifts hold a bell (13-29%); a round to 56,000 gives about 8 bells. The rest give small rewards. Recoil's turns after 1,171 fit: 5 bells, about 26 gifts due | Hypothesis: 5 rounds, and readings can miss a bell | Only as a price: 40 turns for each gift left at a loss |
| Of 673 moves with a gift on the board, the engine was right about whether it broke in 672 | A gift goes when its box is destroyed | Rule | `src/bot/gifts.ts` (bot only) |
| A gift was on the board in 24% of turns, mostly for under 15. Two rounds were seen to the loss, neither with a gift left | Gifts get broken in normal play; at most one or two are left at the end | Hypothesis | Boards joined mid-game have one in 24% of cases |
| Boards left with fewer than three rows got more rows at once, 90 of 91 times, but not in the first turns | The game tops up to three rows | Rule | `topsUpAfterPush` |
| Restarting on the board gave a new Next Row, except 2 of 43 times. Leaving with Back first kept the row | A restart draws a new row, which can be the same by chance | Likely | `priced-play.ts` |
| A restart took about 2 minutes, sometimes over 4 | Costs about 13 turns of play | Likely | `RESTART_PRICE` |
| With 9 rows, no row could save 6 of 80 boards; with 8 rows, 0 of 91 | At 9 rows it can be too late to restart | Hypothesis | `isDeadlock` |
| In 6 games, many 3- and 4-wide boxes on the board came before trouble, earlier than height did | They are a better warning than height | Hypothesis | An input of the priced model |
| Destroyed boxes gave 5, 12, 20, 30 points for 1 to 4 wide; about 1.2x for two rows in a turn, 1.3x for three | Points are fixed per width; the bonus is unsure | Likely, bonus a hypothesis | Not used in training |

## What the simulation assumes (unproven)

Nothing we saw contradicts these, but nothing proves them either.

- Difficulty depends only on the turn: not on score, rows cleared, account or date.
- **Rows after turn 1,165 are like those of 920-1,165.** Probably wrong: in the one game we have, they are easier.
- How a combination is arranged doesn't change with the turn. From turn 400 on, only the share of big rows differs per
  stage; the mix within big and other rows is shared, since late stages have few rows.
- A row after a restart is a normal, new row. A dog that was due stays due.
- Dogs keep their rhythm after a restart, a bell or a top-up. The model knows the next dog in 80% of practice games.
- Rows of a top-up are normal rows and count as turns.
- A bell works the same at any time, and its use doesn't change later rows.

## Not simulated

- **The bells that gifts give.** So the real game is slightly kinder than ours.
- Misreads, lag and turns the bot counts wrongly.
- Points: `evaluate-bells` counts a flat 47.4 per turn, and practice rewards turns.

## Open questions

- Does a gift still count when it's broken in the turn that loses the round? The bot takes it to be safe.
- Are the ups and downs of 680-919 real, and the easier rows after 1,175 and 1,370? A second game that gets there would tell.
- How exactly does the game balance its rows? No fixed deck size fits, and ours is still a bit too random.
- Does a restart really leave the dog and gift rhythm alone? Rejected rows don't show whether they had a dog.
- Are bad stretches (many big rows in a row, as on Recoil from turn 850) as common in the simulation?

## Reading recordings

- `nextRow` is reliable. Extra rows of a top-up aren't in it, only their number (`refillPushes`).
- Rows rejected by a restart are in the `reload` events: count them too, or the rows look easier than they are.
- With lag the game could make an earlier drag than the recorded one. Four such moves were corrected in Recoil's long round
  (turns 1676, 1787, 1863, 1926); they have no `search`. The bot's lag fix should prevent new ones.
- Skip turns marked `unexplained` or `boardAfterPredicted` when checking rules or dogs.
