# Handoff between the two computers

Only the current job and its answer: replace it with each new handoff. Background and ideas: [model.md](model.md).
The game and the data: [game-findings.md](game-findings.md).

**Who does what:** the training computer trains and runs long tests, and pushes results here. The main computer writes the
code, plays, and decides which model plays. Never replace `weights.json`, and leave `weights-candidate-priced.json` as it
is: it plays on Recoil.

**Status (27 December 2026):** done, nothing running and no new job. The new model is no better, so `priced` stays. What we make of it: [model.md](model.md).

## The last job: train the priced model on the real rows (7 to 9 hours in all)

**What's new since the last training** (why: see model.md):
- Rows follow the real game: real rows, stages by turn, and a balance with the last 6 rows. They are harder from turn 590.
- 7 new inputs: the share of big rows now, 20 and 50 turns ahead; big rows lately; and the gifts on the board. A model
  without them gets them by itself, and starts out playing the same.
- Gift boxes come in practice, and each one left on a lost board costs 40.
- Bells are unavailable in 80% of practice games (was 50%): coming rounds use none.
- On a lost board, the comparison and the bot restart only while that's cheaper than a bell, or without one than a new
  round. That ends the sessions that got stuck on 1,000 restarts.

Below, `W` is `src/infrastructure/puzzle/value-network`. Push after each step.

**1. Get ready.** `git pull`, `npm run typecheck`, `npm test`.

**2. The current model on the new rows,** to compare with later. Whole rounds, without bells and with 4:

```
npm run evaluate-bells -- --attempts 1 --games 88 --bells 0 --weights W/weights-candidate-priced.json
npm run evaluate-bells -- --attempts 1 --games 88 --bells 4 --weights W/weights-candidate-priced.json
```

If one takes over an hour, use 44 games, but the same for both models.

**3. Trial, 20 minutes:**

```
npm run train -- --priced --minutes 20 --lr 0.0003 --from W/weights-candidate-priced.json --out training-output/aware-trial.json --checkpoint training-output/aware-trial-latest.json
```

Healthy means: the loss doesn't grow, "expected ... too much" comes down (it starts high: the rows are new to it), and restarts per 1,000 moves
don't keep climbing. If it isn't, stop and write down what you saw.

**4. The long run, 5 hours,** from the trial:

```
npm run train -- --priced --minutes 300 --lr 0.0003 --eval-games 220 --eval-late-games 220 --eval-every 50 --from training-output/aware-trial.json --out W/weights-candidate-aware.json --checkpoint training-output/aware-latest.json
```

**5. Compare.** First `npm run calibrate-safety -- --weights W/weights-candidate-aware.json`, then the two commands of
step 2 with the new model.

**6. The new model with cheaper restarts,** to see if restarting sooner avoids bad situations. No training needed, the price
is an input. Same number of games as in step 2:

```
npm run evaluate-bells -- --attempts 1 --games 88 --bells 0 --restart-price 10 --weights W/weights-candidate-aware.json
```

If it has clearly fewer bad stretches than at 13 for about the same total cost, we use 10 in the bot.

**What decides,** in this order:
1. How often it reaches the goal without bells.
2. Total cost (lower is better), also of the middle session and the worst tenth.
3. The bad stretches: most restarts on one board, and the share of turns with 9 rows or more.

Put the output lines below, for both models, with a line on how the training went. **Don't start another run after it:** we look at
the results together first.

## Results

<!-- training-computer results -->
**Training computer, 26 December.** Step 1: typecheck clean, 135 tests passed.
- `step 2: priced, 0 bells`:
  ```
  src/infrastructure/puzzle/value-network/weights-candidate-priced.json: 88 sessions per rule set (seeds 1000-1087), 0 bells, 1 rounds, search 4-20 rounds, told restart price 13, 25.5 min
    three-way choice   goal 87/88 (99%), total cost 1678 ± 25 turns, best round 55725 ± 302, 0.0 bells, 1.8 restarts on lost boards + 36.8 early, 1.0 rounds, 5.4 hours of play; first bell at turn 1176
      bad stretches: middle session cost 1676, worst tenth 2027 or more; most restarts on one board: 6 in the middle session, 10 at worst; stack at 9 rows or more in 4.2% of turns
  ```
- `step 2: priced, 4 bells`:
  ```
  src/infrastructure/puzzle/value-network/weights-candidate-priced.json: 88 sessions per rule set (seeds 1000-1087), 4 bells, 1 rounds, search 4-20 rounds, told restart price 13, 31.4 min
    three-way choice   goal 88/88 (100%), total cost 1719 ± 34 turns, best round 56027 ± 0, 0.2 bells, 2.5 restarts on lost boards + 36.9 early, 1.0 rounds, 5.4 hours of play; first bell at turn 1119
      bad stretches: middle session cost 1663, worst tenth 2170 or more; most restarts on one board: 5 in the middle session, 11 at worst; stack at 9 rows or more in 4.0% of turns
  ```
- **Step 3, trial (19:06-19:27), healthy enough to go on:** loss flat at about 0.042 (0.024 at the very start, then
  0.04-0.045). "Expected … too much" came down from +62 to +45 (real boards from +93 to +78). Score from −796 to about
  −600, 6-27% lost. Restarts per 1,000 moves in training rose from 100 to 120 in the first half, then levelled off;
  in the evaluations they stayed at 125-139 per round. Last evaluation:
  ```
  eval: score -604 ± 44, 1125 turns, 12% lost, 129.4 restarts, 0.0 bells, 0.23 gifts left per loss, expected +45.1 too much
    300 turns from real boards: score -426 ± 40, 293 turns, 5% lost, 53.6 restarts, 0.0 bells, 0.00 gifts left per loss, expected +78.2 too much
    nothing to spend: score -99 ± 12, 301 turns, 100% lost, 0.0 restarts, 0.0 bells, 0.35 gifts left per loss, expected +31.3 too much
  ```
- **Step 4, the 5-hour run, started at about 19:30.** Ends around 00:30, then steps 5 and 6 (about 1.5 hours).
- **Step 4 done:** 40 evaluations; the saved best model's evaluation:
  ```
    eval: score -542 ± 33, 1139 turns, 10% lost, 126.1 restarts, 0.0 bells, 0.41 gifts left per loss, expected +43.7 too much
      300 turns from real boards: score -390 ± 25, 289 turns, 6% lost, 50.3 restarts, 0.0 bells, 0.14 gifts left per loss, expected +80.2 too much
      nothing to spend: score -106 ± 8, 294 turns, 100% lost, 0.0 restarts, 0.0 bells, 0.25 gifts left per loss, expected +36.4 too much
  ```
  Last evaluation:
  ```
    eval: score -1000 ± 39, 1125 turns, 13% lost, 159.4 restarts, 0.0 bells, 0.34 gifts left per loss, expected +17.2 too much
      300 turns from real boards: score -671 ± 27, 295 turns, 5% lost, 72.8 restarts, 0.0 bells, 0.10 gifts left per loss, expected +55.5 too much
      nothing to spend: score -76 ± 8, 324 turns, 100% lost, 0.0 restarts, 0.0 bells, 0.24 gifts left per loss, expected +27.2 too much
  ```
- `step 5: calibrate-safety, aware`:
  ```
  weights-candidate-aware.json (fe90857da04a), matched to weights-before-real-rows.json: 9895 boards (median value 26.6), 191 within 3 turns before a split
    verySafe    -2  below it: 8% of boards, 81% of those just before a split
    watch    -22.4  below it: 4% of boards, 63% of those just before a split
    danger   -55.9  below it: 1% of boards, 35% of those just before a split
  Saved to src/infrastructure/puzzle/value-network/safety-thresholds.json
  ```
- `step 5: aware, 0 bells`:
  ```
  src/infrastructure/puzzle/value-network/weights-candidate-aware.json: 88 sessions per rule set (seeds 1000-1087), 0 bells, 1 rounds, search 4-20 rounds, told restart price 13, 27.0 min
    three-way choice   goal 85/88 (97%), total cost 1699 ± 26 turns, best round 55473 ± 361, 0.0 bells, 4.3 restarts on lost boards + 36.4 early, 1.0 rounds, 5.4 hours of play; first bell at turn 1170
      bad stretches: middle session cost 1650, worst tenth 2014 or more; most restarts on one board: 5 in the middle session, 23 at worst; stack at 9 rows or more in 5.6% of turns
  ```
- `step 5: aware, 4 bells`:
  ```
  src/infrastructure/puzzle/value-network/weights-candidate-aware.json: 88 sessions per rule set (seeds 1000-1087), 4 bells, 1 rounds, search 4-20 rounds, told restart price 13, 34.8 min
    three-way choice   goal 88/88 (100%), total cost 1710 ± 25 turns, best round 56027 ± 0, 0.3 bells, 1.9 restarts on lost boards + 35.9 early, 1.0 rounds, 5.4 hours of play; first bell at turn 1085
      bad stretches: middle session cost 1676, worst tenth 2118 or more; most restarts on one board: 6 in the middle session, 12 at worst; stack at 9 rows or more in 5.2% of turns
  ```
- `step 6: aware, 0 bells, restart price 10`:
  ```
  src/infrastructure/puzzle/value-network/weights-candidate-aware.json: 88 sessions per rule set (seeds 1000-1087), 0 bells, 1 rounds, search 4-20 rounds, told restart price 10, 24.1 min
    three-way choice   goal 88/88 (100%), total cost 1733 ± 20 turns, best round 56027 ± 0, 0.0 bells, 1.8 restarts on lost boards + 40.6 early, 1.0 rounds, 5.5 hours of play; first bell at turn 1182
      bad stretches: middle session cost 1728, worst tenth 2001 or more; most restarts on one board: 5 in the middle session, 22 at worst; stack at 9 rows or more in 5.3% of turns
  ```

**Summary (27 December, 02:10): all steps done, nothing else started.**

| 88 whole rounds | Goal, 0 bells | Total cost, 0 bells | Middle / worst tenth | Most restarts on one board (worst) | 9+ rows | Total cost, 4 bells |
| --- | --- | --- | --- | --- | --- | --- |
| `priced` | **87/88** | **1,678 ± 25** | 1,676 / 2,027 | **10** | **4.2%** | 1,719 ± 34 |
| `aware` | 85/88 | 1,699 ± 26 | **1,650** / 2,014 | 23 | 5.6% | **1,710 ± 25** |
| `aware`, price 10 | 88/88 | 1,733 ± 20 | 1,728 / **2,001** | 22 | 5.3% | – |

- **How the training went: the 5-hour run didn't improve on the trial.** The best model was saved at the second
  evaluation (about 15 minutes in, score −542). After that the score fell to −1,880 while restarts per round rose from
  about 130 to 223, then partly recovered to −1,000 and 159 restarts by the end. "Expected … too much" did fall, from
  +44 to +17. So `weights-candidate-aware.json` is the trial plus about 15 minutes, and the restart drift seen in the
  trial came back in the long run.
- **`aware` is no better than `priced`** by the deciding measures: fewer goals without bells (85 against 87), about
  the same total cost, and worse bad stretches (23 restarts on one board at worst against 10, more turns at 9+ rows).
- **Price 10 doesn't pass the test from step 6:** the bad stretches aren't clearly fewer (22 at worst, 5.3% at 9+ rows)
  and the total cost is 34 higher. It did reach the goal in all 88. Keep 13.
<!-- end of training-computer results -->
