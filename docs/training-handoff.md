# Model training: status and next run

**Status (25 December 2026): ready, start with step 0.** The event ends 27 December at 22:00, so a model is most
useful before then: if time is short, do steps 0, 2, 3 and 5-7, and leave step 1 for later.
**After the runs that end around 20:05:** write down and push their results, then wait. The next model gets a new design,
[next-model.md](next-model.md), which replaces steps 1 and 3.
The game's rules as we know them are in [game-findings.md](game-findings.md); how the model works is in the README.

## Answer to the return note (25 December, 20:25)

- **Bug fixed, pull first:** a simulated restart on a dog's turn deleted the dog, in `self-play.ts` and `evaluate-bells`
  (`BombClock.isDue` moves on when asked, so ask once a turn).
- **`late` looks like the best model so far**, network alone on the same 64 seeds and today's rows:

  | Mean turns | Current | late | restarts |
  | --- | --- | --- | --- |
  | Full games | 273 ± 14 | **311 ± 15** | 241 ± 14 |
  | More turns from turn 300 | 81 ± 9 | **110 ± 14** | 102 ± 13 |

- **Do now:** `calibrate-safety` for `late`, then `evaluate-bells` for `weights.json` and `late` on the same seeds with
  `--restarts 5:-1`. Its restart rules are older than the bot's, but the same for both, so the comparison is fair.
  Write the results under this list and push them. Leave `restarts` out. Don't replace `weights.json`.
- **Then wait, and don't change code:** the main computer is building the new design (encoder, self-play, training,
  `evaluate-bells`) and will hand over the training run here. All training happens on the training computer.
- **Don't run the old plan's restart-decision training** (point 3 under Next). A lost game costs it at most 50 turns, so
  with a restart cost of 10 it would rather lose than restart five times. The new design,
  [next-model.md](next-model.md), adds a price for losing.

## Return note from the training computer (25 December, evening)

Paused here on purpose, to hear the other computer's new insight before going on. `weights.json` is **unchanged**.

**Done**
- **Step 2, rows refit** on all 10 recordings (3,503 rows). Empty-cell layouts now match exactly. The fitted ramp
  ended at turn 212, but 257 fits the widths in turns 30-299 better, so the ramp still runs 0-257. Still about
  4 points too many 3-wide blocks in turns 100-299: a linear ramp can't fix that.
- **Step 0, `evaluate-bells` rewritten** (after the 18:00 correction). It now plays whole sessions as the bot does:
  3 rounds sharing 10 bells. The search counts on a bell only while one may be used (`rescueSplits`) and on the
  restarts the settings allow (`redraws`). It restarts on lost boards (`shouldRestart`), then uses a bell, then
  restarts more, and restarts early on risky boards (`newRowSafety`). Nothing is spent from 56,000 on. `--restarts
  0:0,0:5,5:5,5:-1` compares settings and reports bells and restarts used. The search runs 4-20 rounds per move
  (`--min-rounds`, `--rounds`): the old 0-6 was far weaker than the bot, which always thinks at least 1.5 s.
  **Not run yet under these rules.** Every earlier `evaluate-bells` number is void. **Out of date already:** it follows
  the bot's restart rules as of 18:20 (kept in the file itself). The bot has since moved to a per-board choice between a
  restart and a bell (`restartNow`, `bellRow` in `reload.ts`). Bring it in line with that before trusting its numbers.
- **Steps 3-4 in `train.ts`:**
  - `--late-start 0.6 --random-start 0.3` puts about half the practised turns past turn 257.
  - The best network is now picked on full games **plus** games from turn 300 (`playGame` takes a start turn).
  - `--restart-cost` adds the new restart decision: at a board whose best value is below
    `--restart-check-below` (or lost), compare the average best value over 4 random rows, minus the cost, with
    the row coming. Restart when that's higher (at most 8 times per board), and train the board towards the
    better value.
  - Cost 10 with check-below 21.5 (the current model's Watch) gives about 3 restarts per 1,000 moves. Cost 6
    gives 14, cost 1 gives 170.
  - Self-play has no bells: the network has no input for bells left.

**Trained (under the old plan, 150 min each, from `weights.json`, ended before the restart decision existed)**
- `weights-candidate-late.json`: late practice, no restarts. This is the comparison without early restarts.
- `weights-candidate-restarts.json`: late practice, up to 8 restarts per episode, but only once a board is lost.
- Training's own check (network alone, no search or bells; 110 full games plus 110 from turn 300, the same seeds for
  both): **late** got 283 mean turns and 104 more from turn 300; **restarts** got 266 and 98. The current model wasn't run
  on these seeds and today's rows. On the old seeds it gave about 253 and 83, so both candidates look somewhat better,
  `late` the most.
- Neither has safety thresholds or an `evaluate-bells` result yet.

**Next, when we go on**
1. `calibrate-safety` for both candidates.
2. `evaluate-bells` for `weights.json` and both candidates, on the same seeds.
3. Train with the restart decision:
   `npm run train -- --minutes 150 --late-start 0.6 --random-start 0.3 --restart-cost 10 --restart-check-below 21.5 --from src/infrastructure/puzzle/value-network/weights.json --out src/infrastructure/puzzle/value-network/weights-candidate-restart-decision.json`
4. Compare all of them, and switch only if the best round is clearly higher.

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
