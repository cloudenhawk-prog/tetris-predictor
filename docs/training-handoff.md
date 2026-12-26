# Handoff between the two computers

Only the current job and its answer: replace it with each new handoff. Background and ideas: [model.md](model.md).
The game and the data: [game-findings.md](game-findings.md).

**Who does what:** the training computer trains and runs long tests, and pushes results here. The main computer writes the
code, plays, and decides which model plays. Never replace `weights.json`.

**Status (26 December 2026, 17:30):** the comparison below is done, thank you. Nothing to do until the next handoff.

**Our reading:** the stuck sessions come from the test: on a hopeless board it keeps restarting, up to 1,000 times, without
checking that a row can still help. The live bot checks. So the price stays 13; see "Latest comparison" in [model.md](model.md).

**After this:** the next handoff is written from these results and from everything in
[model.md](model.md), "Ideas for the next training run": the new row generator, fewer bells in practice, restart and loss
prices, and gifts. Don't start on those yet.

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


**Summary (training computer, 26 December 17:30): all eight runs are done.** Total cost, lower is better:

| Run | Games | Goal | Total cost | Bells | Restarts on lost boards + early |
| --- | --- | --- | --- | --- | --- |
| `priced` (price 13) | 44 | 44/44 | **817 ± 29** | 0.0 | 1.8 + 29.6 |
| `late` | 44 | 42/44 | 1,270 ± 84 | 2.1 | 15.1 + 30.3 |
| `weights.json` | 44 | 41/44 | 1,507 ± 125 | 2.6 | 22.8 + 36.4 |
| `priced`, price 8 | 88 | 88/88 | 935 ± 27 | 0.0 | 3.3 + 37.2 |
| `priced`, price 10 | 88 | 88/88 | **895 ± 27** | 0.0 | 4.4 + 33.1 |
| `priced`, price 13 | 88 | 88/88 | 1,009 ± 153 | 0.0 | 15.0 + 31.1 |
| `priced`, price 16 | 88 | 88/88 | 1,151 ± 211 | 0.0 | 26.7 + 30.1 |
| `priced`, price 20 | 88 | 88/88 | **895 ± 32** | 0.1 | 8.6 + 28.0 |

- **`priced` spends clearly the least** on Recoil's board: about 450 turns less than `late` and 700 less than
  `weights.json`. It never needed a bell and always reached the goal; the other two missed it 2 and 3 times.
- **The restart price gives no clean trend.** 10 and 20 tie at 895, 8 is a bit worse (more early restarts). 13 and 16
  have a large ± from many restarts on lost boards: a few sessions must get stuck restarting a lost board again and
  again. Price 13 on the first 44 seeds alone was 817, so the extra 44 seeds hold those bad sessions. With 10, 8 and 20
  the lost-board restarts stay low and steady. Whether 10 or 20 is better can't be told from this. Lowering 13 to 10
  looks safe: same or lower cost, and far less spread.
- The full output lines are below.

**Results on the training computer (26 December), newest code:**
- `priced`:
  ```
  src/infrastructure/puzzle/value-network/weights-candidate-priced.json: 44 sessions per rule set (seeds 1000-1043), 4 bells, 1 rounds, search 4-20 rounds, told restart price 13, 5.3 min
    three-way choice   goal 44/44 (100%), total cost 817 ± 29 turns, best round 56031 ± 0, 0.0 bells, 1.8 restarts on lost boards + 29.6 early, 1.0 rounds, 2.5 hours of play; first bell at turn 1181
  ```
- `late`:
  ```
  src/infrastructure/puzzle/value-network/weights-candidate-late.json: 44 sessions per rule set (seeds 1000-1043), 4 bells, 1 rounds, search 4-20 rounds, told restart price 13, 19.2 min
    today's bot rules  goal 42/44 (95%), total cost 1270 ± 84 turns, best round 55764 ± 196, 2.1 bells, 15.1 restarts on lost boards + 30.3 early, 1.0 rounds, 3.1 hours of play; first bell at turn 920
  ```
- `weights.json`:
  ```
  src/infrastructure/puzzle/value-network/weights.json: 44 sessions per rule set (seeds 1000-1043), 4 bells, 1 rounds, search 4-20 rounds, told restart price 13, 23.7 min
    today's bot rules  goal 41/44 (93%), total cost 1507 ± 125 turns, best round 55781 ± 163, 2.6 bells, 22.8 restarts on lost boards + 36.4 early, 1.0 rounds, 3.6 hours of play; first bell at turn 898
  ```
- `priced, restart price 8`:
  ```
  src/infrastructure/puzzle/value-network/weights-candidate-priced.json: 88 sessions per rule set (seeds 1000-1087), 4 bells, 1 rounds, search 4-20 rounds, told restart price 8, 6.8 min
    three-way choice   goal 88/88 (100%), total cost 935 ± 27 turns, best round 56031 ± 0, 0.0 bells, 3.3 restarts on lost boards + 37.2 early, 1.0 rounds, 2.9 hours of play; first bell at turn 1181
  ```
- `priced, restart price 10`:
  ```
  src/infrastructure/puzzle/value-network/weights-candidate-priced.json: 88 sessions per rule set (seeds 1000-1087), 4 bells, 1 rounds, search 4-20 rounds, told restart price 10, 8.0 min
    three-way choice   goal 88/88 (100%), total cost 895 ± 27 turns, best round 56031 ± 0, 0.0 bells, 4.4 restarts on lost boards + 33.1 early, 1.0 rounds, 2.8 hours of play; first bell at turn 1181
  ```
- `priced, restart price 13`:
  ```
  src/infrastructure/puzzle/value-network/weights-candidate-priced.json: 88 sessions per rule set (seeds 1000-1087), 4 bells, 1 rounds, search 4-20 rounds, told restart price 13, 10.8 min
    three-way choice   goal 88/88 (100%), total cost 1009 ± 153 turns, best round 56031 ± 0, 0.0 bells, 15.0 restarts on lost boards + 31.1 early, 1.0 rounds, 3.1 hours of play; first bell at turn 1177
  ```
- `priced, restart price 16`:
  ```
  src/infrastructure/puzzle/value-network/weights-candidate-priced.json: 88 sessions per rule set (seeds 1000-1087), 4 bells, 1 rounds, search 4-20 rounds, told restart price 16, 16.3 min
    three-way choice   goal 88/88 (100%), total cost 1151 ± 211 turns, best round 56031 ± 0, 0.0 bells, 26.7 restarts on lost boards + 30.1 early, 1.0 rounds, 3.5 hours of play; first bell at turn 1168
  ```
- `priced, restart price 20`:
  ```
  src/infrastructure/puzzle/value-network/weights-candidate-priced.json: 88 sessions per rule set (seeds 1000-1087), 4 bells, 1 rounds, search 4-20 rounds, told restart price 20, 31.6 min
    three-way choice   goal 88/88 (100%), total cost 895 ± 32 turns, best round 56031 ± 0, 0.1 bells, 8.6 restarts on lost boards + 28.0 early, 1.0 rounds, 2.7 hours of play; first bell at turn 1159
  ```
