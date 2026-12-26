# Model training: status and next run

**Status (26 December 2026, afternoon): one more comparison to run, "Now" below. No training.** Last night's
results are under "Tonight". This
replaces the older steps 0, 1 and 3 further down. What it is and why: [next-model.md](next-model.md). The game's rules
as we know them: [game-findings.md](game-findings.md). The event ends 27 December at 22:00.

The training computer does all training and long tests; the main computer writes the code and plays. Never replace
`weights.json`: the main computer switches models after testing. `W` below is `src/infrastructure/puzzle/value-network`.

## Now: which model spends the least on Recoil's board (an hour or two)

All three models reach 56,000 in every simulated session, so compare what they **spend**: the turns played, plus 13 for
each restart and 130 for each bell ("total cost" in the output, lower is better). These games continue Recoil's real
round from its last board (turn 773, 36,692 points) with the 4 bells it may still use.

```
git pull
npm run evaluate-bells -- --from recordings/2026-12-25T14-02-16Z-xlhn.json --bells 4 --attempts 1 --games 44 --weights src/infrastructure/puzzle/value-network/weights-candidate-priced.json
npm run evaluate-bells -- --from recordings/2026-12-25T14-02-16Z-xlhn.json --bells 4 --attempts 1 --games 44 --weights src/infrastructure/puzzle/value-network/weights-candidate-late.json
npm run evaluate-bells -- --from recordings/2026-12-25T14-02-16Z-xlhn.json --bells 4 --attempts 1 --games 44 --weights src/infrastructure/puzzle/value-network/weights.json
```

Then the restart price. It's an input of the priced model, so telling it a lower price makes it restart sooner, without
training. The total cost still counts every restart as 13, so the lowest total shows whether it restarts too rarely
(8 or 10 wins) or too often (16 or 20 wins):

```
npm run evaluate-bells -- --from recordings/2026-12-25T14-02-16Z-xlhn.json --bells 4 --attempts 1 --games 88 --weights src/infrastructure/puzzle/value-network/weights-candidate-priced.json --restart-price 8
```

The same with 10, 13, 16 and 20. Same seeds each time, so the differences count more than the ± suggests.

Run everything one after another, in this order; the priced runs are the quickest. Put the output lines here and push after each one.
The simulator changed since last night (rows get harder from turn 600, as in the real game, and a nearly empty board is
topped up to three rows), so older results don't compare. If you already ran some of this, pull and run it again.
Last night's sessions by the same measure, whole rounds: `late` about 1,307, `priced` 1,325, `weights.json` 1,343.
That's too close to call.

**Results on the training computer (26 December), newest code:**
- `priced`:
  ```
  src/infrastructure/puzzle/value-network/weights-candidate-priced.json: 44 sessions per rule set (seeds 1000-1043), 4 bells, 1 rounds, search 4-20 rounds, told restart price 13, 5.3 min
    three-way choice   goal 44/44 (100%), total cost 817 ± 29 turns, best round 56031 ± 0, 0.0 bells, 1.8 restarts on lost boards + 29.6 early, 1.0 rounds, 2.5 hours of play; first bell at turn 1181
  ```

## Tonight

1. **Pull, then `npm test`.** All 110 tests should pass.
2. **Try both starting points, 20 minutes each**, one after the other:
   - `npm run train -- --priced --minutes 20 --lr 0.0003 --from W/weights-candidate-late.json --out training-output/priced-late.json --checkpoint training-output/priced-late-latest.json`
   - `npm run train -- --priced --minutes 20 --fresh --hidden 256,128 --out training-output/priced-fresh.json --checkpoint training-output/priced-fresh-latest.json`
3. **Check before the long run.** Each evaluation prints three lines: rounds to 56,000, 300 turns from real boards,
   and rounds with nothing to spend. Healthy means:
   - the scores rise from one evaluation to the next
   - "expected … too much" moves towards 0 and stays there (above +30 and rising means the values run away)
   - "nothing to spend" doesn't get clearly fewer turns: else it became careless

   If neither is healthy, don't start the long run. Write down the numbers here and push.
4. **The long run, about 7 hours**, from the one with the higher score. If they're close, take `priced-late`.
   `npm run train -- --priced --minutes 420 --lr 0.0003 --eval-games 220 --eval-late-games 220 --eval-every 50 --from training-output/priced-late.json --out W/weights-candidate-priced.json`
5. **Compare** (first `npm run calibrate-safety -- --weights …` for `late` and `priced`), on the same seeds:
   `npm run evaluate-bells -- --games 44 --weights …` for `weights.json`, `weights-candidate-late.json` and
   `weights-candidate-priced.json`. It picks the right rules itself: today's bot rules for the older two, the three-way
   choice for the new one. If it takes over 2 hours, use fewer games, but the same for all.
6. **Write the results under this list and push them** with the new weights and thresholds, even if they're bad.

If `evaluate-bells` with `--restarts 5:-1` from the last handoff is already done, add its results too. If not, skip it.

**Progress on the training computer (25 December, 21:30): the long run has started.**
- Steps 1-3 are done. All 110 tests passed.
- Of the two 20-minute trials, `priced-late` was healthy and `priced-fresh` wasn't:

  | Last evaluation | `priced-late` | `priced-fresh` |
  | --- | --- | --- |
  | Score | **+126 ± 37** | −756 ± 55 |
  | Turns, rounds to 56,000 | 1,155 | 1,108 |
  | Rounds lost | 5% | 15% |
  | Restarts per round | 78 | 139 |
  | "Expected … too much" | **+28** | +74 |
  | 300 turns from real boards | +30 (299 turns) | −253 |
  | "Nothing to spend" turns | **249** | 213 |

  `priced-late`'s score rose at every evaluation, from −1053. "Too much" fell from +116 and stayed below +30.
  "Nothing to spend" ended above its start (226), though it peaked at 262.
- Step 4, the 420-minute run from `priced-late`, started at 21:29 with the command above. It ends around 04:30
  and writes `weights-candidate-priced.json`.
- Step 5 is queued behind it: `calibrate-safety` for `late` and `priced`, then `evaluate-bells --games 44` for all
  three models. Results and push expected around 07:00 on 26 December.
- The `--restarts 5:-1` evaluation was never run, so it's skipped.
That option is gone: `--rules bot` now follows the bot's current rules.

**Results (26 December, 05:10): all steps are done.** `weights-candidate-priced.json` and the thresholds for `late`
and `priced` are pushed. `weights.json` is unchanged.
- **The long run** ran 6,289 iterations, with 126 evaluations of 220 games each. It stayed healthy: the score went
  from about +390 to 415-466, and "expected … too much" stayed between +4 and +10. The saved best model:
  - rounds to 56,000: score **+466 ± 22**, 1,162 turns, 3% lost, 52.6 restarts, +4.0 too much
  - 300 turns from real boards: +84 ± 12, 297 turns, 2% lost
  - nothing to spend: 255 turns (249 after the trial), but +42 too much. It still overrates boards when it can't
    restart or use a bell.
- **Safety thresholds** (`calibrate-safety`, matched to `weights-before-real-rows.json`):

  | Model | id | verySafe | watch | danger |
  | --- | --- | --- | --- | --- |
  | `late` | d5f42870c6fb | 29 | 22.7 | 14.9 |
  | `priced` | 18569153ca4e | 5.3 | −10.8 | −37.4 |

  The priced model's values include the price of losing, so they run lower and go below 0.
- **`evaluate-bells --games 44`**, same seeds (1000-1043):

  | Model | Rules | Goal | Bells | Restarts on lost boards + early | Hours of play | First bell |
  | --- | --- | --- | --- | --- | --- | --- |
  | `weights.json` | today's bot rules | 44/44 | 0.3 | 2.3 + 7.1 | 4.3 | turn 1076 |
  | `late` | today's bot rules | 44/44 | 0.3 | 2.0 + 4.6 | 4.2 | turn 1086 |
  | `priced` | three-way choice | 44/44 | **0.0** | 2.3 + 8.7 | 4.4 | none |

  **This test can no longer tell the models apart:** all three reach the goal in every session, in the first round.
  The only differences are in how they get there. `priced` never uses a bell but restarts most. `late` restarts
  least and plays the shortest. A harder test, or real games, will have to decide.

## What changed in the code

- **`--priced`** trains the new design: 10 more inputs (mix of block sizes, next dog, prices of a restart and a bell),
  and each board's target is the best of playing, restarting and using a bell. Losing costs 400 (`--loss-price`).
  Prices vary per practice game, and are sometimes "not available".
- A third of the practice starts on real boards, from all recordings except two long games kept for testing.
- The network that plays and is saved follows the trained one slowly (`--average`), against values running away.
- The best model is chosen by score: turns, minus 13 per restart, 130 per bell and 400 for losing.
- Fixed: a simulated restart on a dog's turn deleted the dog. `--restart-cost` is gone, replaced by `--priced`.

## Results so far

Rows are refit on 10 recordings (3,503 rows). Two models were trained for 150 minutes under the old plan. Network
alone, on the same 64 seeds:

| Mean turns | Current | late | restarts |
| --- | --- | --- | --- |
| Full games | 273 ± 14 | **311 ± 15** | 241 ± 14 |
| More turns from turn 300 | 81 ± 9 | **110 ± 14** | 102 ± 13 |

`late` (more late-game practice) is probably better than the current model. `restarts` (restarts only on lost boards)
isn't worth continuing. Neither has had a full test yet.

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
   (`shouldRestart`, `restartsNeeded`, `restartNow`, `newRowSafety`, `targetReached`). *Changed 25 December, 19:20:* there
   are no fixed steps any more, and `shouldRestart` takes other arguments. Restarts come first, also early; a bell is
   the last resort, when no move survives and restarts would cost more than `BELL_WORTH` (10). Plan without counting
   on bells. Acting two rows from the top is early enough: 0 of 91 real boards 8 rows high were beyond saving, against
   6 of 80 boards 9 rows high. Nothing more is used from 56,000 on.
   There is no limit per game, so show what 0, 5 and unlimited
   restarts each give. Report bells and restarts used.
1. **Let the model see dogs coming.** Give the network one new input, rows until the next dog, with its
   weights starting at zero so the current model can be kept. In planning and search, mark the dog in
   the incoming row when one is due (`BombClock` and `bombCell` in `row-generator.ts`). In real games
   the timing can be off by a row and dogs can go unseen, so train with some error in that input. The
   bot should count from the last dog it saw.
   **Let it see the mix of block sizes too** (*new, 25 December, 19:45*): add the share of blocks that are 1, 2, 3 and 4
   wide to `board-encoder.ts`, also with weights starting at zero. Now it only sees widths per cell, and undervalues
   small blocks. On 1,064 real boards from turn 260 on (6 games), with height 5-6: the third with the fewest 1-2 wide
   blocks got to 9 rows or more within 20 turns 50% of the time, the third with the most 7%. The share of small blocks
   improves the prediction from the model's value (held-out loss 0.514 instead of 0.538). Check the new model the same
   way: once it has learned this, the share should add nothing. Few games, so don't hard-code a rule or a reward for it.
2. **Refit the rows on all recordings:** `npm run calibrate-rows`, paste the result into
   `DEFAULT_ROW_GENERATION`, update [game-findings.md](game-findings.md) if something changed, check with `npm run compare-rows`. In turns 100-300 the generator has too
   few 1-wide and too many 3-wide blocks (24% 3-wide against 19%), which makes it a little too hard.
3. **Practise the late game more:** in `src/training/train.ts`, start more episodes past turn 257
   until about half of the practised turns are there. Raising `maxStartTurn` alone isn't enough
   (600 gives 21%); raise `randomStartChance` too. Keep full games from turn 0 in the mix.
   **Let the model decide when to restart for a new row** (*new, 25 December, 18:20*). A restart changes the Next Row,
   never the board, so waiting until a board is lost is often too late: Beta's last game had no row left that could
   save it. In self-play, at every decision:
   - Compare the best move's value with the current row to the average best value over some random rows, minus the
     cost of a restart (see the work units below). Restart when that is higher.
   - Let it restart on calm boards too, for a better row, not only near a loss. The bot's own rule starts at 20% risk,
     which was too late for Recoil: at turn 646 its board was 9 rows high with 17 of 18 blocks 3 or 4 wide, and only
     6-8% of new rows could be survived. Simulated from there without bells (3 games, one cut short), 25 turns took
     56 and 108 restarts. Measure restarts per turn as well as score, and compare a few restart costs.
   - **Count work, not only points.** With enough restarts and 5-10 bells most games might reach 56,000, so the
     better model is the one that gets there with the least work. 1 unit = 1 turn (about 12 s on Recoil).
     A restart = 13 units: measured 136 s (median of 30; 150 s on average with one hang). A full game to 56,000 is
     about 1,180 units without restarts. Make the restart cost a setting: at Beta's 6 s a turn it is about 25.
   - Bells aren't work, they are a budget: at most 10 over 3 rounds. Report for each model the chance of 56,000 within
     3 rounds and 10 bells, then the average work, including the rounds that failed.
   - **Giving up a bad round** may be worth it: compare the expected work and bells to finish from this board with
     those of a new round, which also uses up one of the 3. Try it in the simulation, together with saving bells for
     better rounds. The bot must never give up a real round by itself: it may only suggest it.
   - Learn board values from games played this way, so a board that a good row can still save is worth more than
     one that no row can save. That teaches the model to stay out of the second kind. No extra output is needed.
   - Cap it at 5-10 restarts per lost or dangerous board, and count on bells only in games that have some left.
   - Count a board that no row can save as lost already (`isDeadlock` in `src/bot/reload.ts`): the decision to avoid it
     has to come a turn earlier.
   - Don't hard-code which blocks make a board recoverable. A 1- or 2-wide block in the bottom row was tested as a
     rule on 112 real boards near the top, and it didn't predict it: 85-89% of random rows were survivable with
     one, 95% without. Test with `chanceNewRowHelps`, which tries every move, clears of older rows included.

   Also train once without restarts and keep the better model: they could just as well make it careless.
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
