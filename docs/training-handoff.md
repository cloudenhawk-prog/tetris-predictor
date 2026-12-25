# Model training: status and next run

**Status (25 December 2026): ready, start with step 0.** The event ends 27 December at 22:00, so a model is most
useful before then: if time is short, do steps 0, 2, 3 and 5-7, and leave step 1 for later.
The game's rules as we know them are in [game-findings.md](game-findings.md); how the model works is in the README.

## The goal

**Get the highest possible score in a single round, with at most 3 rounds and 10 Little Bells in total.**
The target is 56,000 (about 1,180 turns), but falling short still counts by how high the best round is.
The Total doesn't matter. A Little Bell splits a block and can save a lost board.

**So judge a model by `npm run evaluate-bells`** (its best round and chance of 56,000), not by mean turns.

**We have no reliable number for the current model yet.** Older simulations said 8% for 56,000 and about
11,000 points without bells, but real games last longer: 5 of 6 passed turn 375 without a bell, against 2 of
54 simulated ones. Those simulations had dogs at random times. With today's generator 11 of 30 passed it, so
part of the gap remains. Step 0 looks for the rest. Free bells aren't counted.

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
drives. The generator matches them closely, not perfectly. Read it before changing the generator, and update it when
new recordings disagree.

## What to improve

**Dogs can be planned for.** Self-play now has them at realistic times, but the model and the search
can't see them coming: they treat the next dog as a 1-in-24 chance.

**Too little late-game practice.** Only about **14%** of the turns practised in training are at full difficulty (turn 257+), because
most simulated games end around there. In the longest real game it was **73%**. The model gets
the least practice where the real game is mostly played, and the evaluation that picks the best
model has the same bias. Both changes should help; neither is tested yet.

## Steps

0. **Check the simulation against the real games first.** *Corrected 25 December, 18:00:* an earlier version of this
   note said the bot doesn't plan with `rescueSplits: true`. It did, and still counted on a bell when none could be
   used, so doomed moves looked safe (it lost Beta's game at 29,211). The bot now plans with `rescueSplits` only while
   a bell may be used, and with `redraws` (new option in `move-search.ts`) for its restarts. Do the same in
   `evaluate-bells`: `rescueSplits` only while bells are left. Then measure the current model again.
   **Add restarts too:** the bot can now reopen the game to replace a Next Row that no move survives (same board,
   new random row, about 2 minutes). Use its own rules in `src/bot/reload.ts`
   (`chanceNewRowHelps`, `shouldRestart`, `targetReached`): some restarts, then a bell, then more restarts once no
   bell is left, also early (`chanceNewRowIsSafer`) while a row can still save the board, and nothing more from 56,000 on. There is no limit per game, so show what 0, 5 and unlimited
   restarts each give. Report bells and restarts used.
1. **Let the model see dogs coming.** Give the network one new input, rows until the next dog, with its
   weights starting at zero so the current model can be kept. In planning and search, mark the dog in
   the incoming row when one is due (`BombClock` and `bombCell` in `row-generator.ts`). In real games
   the timing can be off by a row and dogs can go unseen, so train with some error in that input. The
   bot should count from the last dog it saw.
2. **Refit the rows on all recordings:** `npm run calibrate-rows`, paste the result into
   `DEFAULT_ROW_GENERATION`, update [game-findings.md](game-findings.md) if something changed, check with `npm run compare-rows`. In turns 100-300 the generator has too
   few 1-wide and too many 3-wide blocks (24% 3-wide against 19%), which makes it a little too hard.
3. **Practise the late game more:** in `src/training/train.ts`, start more episodes past turn 257
   until about half of the practised turns are there. Raising `maxStartTurn` alone isn't enough
   (600 gives 21%); raise `randomStartChance` too. Keep full games from turn 0 in the mix.
   **Practise with restarts, in a limited way:** when a board is lost, let it draw a new row a few times per game
   (5-10 in all, not until one fits), so the model learns which boards a new row can still save. Also train once
   without this and keep the better model: it could just as well make the model careless.
4. **Evaluate the late game too:** add a start turn to `playGame` and `npm run evaluate`, and
   pick the best network on both full games and games starting at turn 300.
5. **Train into a separate file,** continuing from the current model:

   ```
   npm run train -- --minutes 120 --from src/infrastructure/puzzle/value-network/weights.json --out src/infrastructure/puzzle/value-network/weights-candidate.json
   ```

6. **Compare** `weights.json` and the candidate with `npm run evaluate-bells`, same seeds, 28+ games (run
   `calibrate-safety` for the candidate first). Switch only if its best round is clearly higher.
7. **If it wins:** back up `weights.json`, replace it, and run `npm run calibrate-safety` (the
   bot's danger levels depend on it). Either way, update the numbers here, commit and push.

If time allows, also run the same training without step 3, to see whether the extra late practice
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
