# Model training: status and next run

**Next task (25 December 2026):** one training run with more late-game practice (steps below).
This is the only training note; how the model works is in the README.

## Where we are

- `weights.json` is the model in use, trained 18 December 2026: 2 hours of self-play, on rows
  fitted to the first real game. The model before it is `weights-before-real-rows.json`.
- The model learns in simulation only. Recordings are used to make the simulated rows match the
  real game, not as training examples: two games are far too few for that.

| Network alone, no search or splits | Previous model | Current model |
| --- | --- | --- |
| Full games (220), mean turns | 200 | **253** |
| Starting at turn 300 (400 games), mean further turns | 49 ± 3 | **83 ± 7** |

## What the real games show

Two games, 1,480 rows: `recordings/`, turns 0-526 and 0-959.

| | Turns 0-99 | Turns 300+ |
| --- | --- | --- |
| 1-wide blocks | about 42% | about 19% |
| 3- and 4-wide blocks | about 22% | about 47% |
| Blocks per row | about 3.5 | about 2.6 |

- **Rows get harder, then level off** around turn 200-260. There's no clear further change up to
  turn 959, but only one game goes past 526.
- **Gaps don't change over time:** one gap in about 58% of rows, otherwise two.
- **Dogs (bombs) show no clear trend:** seen in about 3% of rows, too few to say more.
- **Rows don't seem to depend on how full the board is.**

The generator already does all of this, and it was fitted on the first game only, so the second
game is a fair test that it passed. Don't add rules for turn ranges, dogs or gaps.

## What to improve

Only about **14%** of the turns practised in training are at full difficulty (turn 257+), because
most simulated games end around there. In the longest real game it was **73%**. The model gets
the least practice where the real game is mostly played, and the evaluation that picks the best
model has the same bias. That is the change most likely to help; it's untested.

## Steps

1. **Refit the rows on both games:** `npm run calibrate-rows`, paste the result into
   `DEFAULT_ROW_GENERATION`, check with `npm run compare-rows`. Expect small changes.
2. **Practise the late game more:** in `src/training/train.ts`, start more episodes past turn 257
   until about half of the practised turns are there. Raising `maxStartTurn` alone isn't enough
   (600 gives 21%); raise `randomStartChance` too. Keep full games from turn 0 in the mix.
3. **Evaluate the late game too:** add a start turn to `playGame` and `npm run evaluate`, and
   pick the best network on both full games and games starting at turn 300.
4. **Train into a separate file,** continuing from the current model:

   ```
   npm run train -- --minutes 120 --from src/infrastructure/puzzle/value-network/weights.json --out src/infrastructure/puzzle/value-network/weights-candidate.json
   ```

5. **Compare** `weights.json` and the candidate on the same new rows and seeds, 220+ games, for
   both starts. Switch only if the candidate is better late and no worse on full games.
6. **If it wins:** back up `weights.json`, replace it, and run `npm run calibrate-safety` (the
   bot's danger levels depend on it). Either way, update the numbers here, commit and push.

If time allows, also run the same training without step 2, to see whether the extra late practice
is what helped.

## Later: train for score

The model is rewarded for surviving, not for points. Survival comes first, since a longer game
also scores more. For a score version, change the reward in `return-model.ts` and train with `--fresh`.

Points per destroyed block, by width 1/2/3/4: **5 / 12 / 20 / 30**, dog blasts included. Clearing
more than one row in a turn adds a bonus: about 1.2x for two at once or for a follow-up clear,
1.3x for three. The bonuses come from few examples, so refit them on both games first.

## Reading the recordings

- `nextRow` is reliable for row statistics. Extra rows pushed on a near-empty board aren't in it,
  only their number (`refillPushes`).
- When checking game rules, skip turns marked `unexplained` or `boardAfterPredicted`, and turn 927
  of the second game (corrected by hand).
