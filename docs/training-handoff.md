# Model training: status and next run

**Status (25 December 2026): don't train yet.** More real games are being recorded first. This line changes when it's time.
The game's rules as we know them are in [game-findings.md](game-findings.md); how the model works is in the README.

## The goal

**Reach 56,000 points in one round (about 1,180 turns), using at most 10 Little Bells and 3 rounds in
total.** Otherwise the best single round counts, not the total. A Little Bell splits a block and can save
a lost board.

With the current model the chance is **roughly 8%**: a simulated 56k game needs about 16 bells (14 games,
8 to 35). Rules for when to give up a round hardly help. Needing bells half as often would give about 80%.
**So judge a model by `npm run evaluate-bells`, not by mean turns.** These numbers predate the dog
timing below, so measure the current model again before comparing. Real rounds also give a few free
bells; when is not known yet, so they aren't counted.

## Where we are

- `weights.json` is the model in use, trained 18 December 2026: 2 hours of self-play, on rows
  fitted to the first real game. The model before it is `weights-before-real-rows.json`.
- The model learns in simulation only. Recordings are used to make the simulated rows match the
  real game, not as training examples: a handful of games is far too few for that.

| Network alone, no search or splits | Previous model | Current model |
| --- | --- | --- |
| Full games (220), mean turns | 200 | **253** |
| Starting at turn 300 (400 games), mean further turns | 49 ± 3 | **83 ± 7** |

## What the real games show

See [game-findings.md](game-findings.md): each finding, how sure we are, and the generator setting it
drives. The generator matches all of them. Read it before changing the generator, and update it when
new recordings disagree.

## What to improve

**Dogs can be planned for.** Self-play now has them at realistic times, but the model and the search
can't see them coming: they treat the next dog as a 1-in-24 chance.

**Too little late-game practice.** Only about **14%** of the turns practised in training are at full difficulty (turn 257+), because
most simulated games end around there. In the longest real game it was **73%**. The model gets
the least practice where the real game is mostly played, and the evaluation that picks the best
model has the same bias. Both changes should help; neither is tested yet.

## Steps

0. **Let the model see dogs coming.** Give the network one new input, rows until the next dog, with its
   weights starting at zero so the current model can be kept. In planning and search, mark the dog in
   the incoming row when one is due (`BombClock` and `bombCell` in `row-generator.ts`). In real games
   the timing can be off by a row and dogs can go unseen, so train with some error in that input. The
   bot should count from the last dog it saw.
1. **Refit the rows on all recordings:** `npm run calibrate-rows`, paste the result into
   `DEFAULT_ROW_GENERATION`, update [game-findings.md](game-findings.md) if something changed, check with `npm run compare-rows`. Expect small changes.
2. **Practise the late game more:** in `src/training/train.ts`, start more episodes past turn 257
   until about half of the practised turns are there. Raising `maxStartTurn` alone isn't enough
   (600 gives 21%); raise `randomStartChance` too. Keep full games from turn 0 in the mix.
3. **Evaluate the late game too:** add a start turn to `playGame` and `npm run evaluate`, and
   pick the best network on both full games and games starting at turn 300.
4. **Train into a separate file,** continuing from the current model:

   ```
   npm run train -- --minutes 120 --from src/infrastructure/puzzle/value-network/weights.json --out src/infrastructure/puzzle/value-network/weights-candidate.json
   ```

5. **Compare** `weights.json` and the candidate with `npm run evaluate-bells`, same seeds, 28+ games (run
   `calibrate-safety` for the candidate first). Switch only if it clearly needs fewer bells.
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
