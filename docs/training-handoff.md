# Handoff between the two computers

Only the current job and its answer: replace it with each new handoff. Background and ideas: [model.md](model.md).
The game and the data: [game-findings.md](game-findings.md).

**Who does what:** the training computer trains and runs long tests, and pushes results here. The main computer writes the
code, plays, and decides which model plays. Never replace `weights.json`.

**Status (26 December 2026, afternoon):** waiting for the rest of the comparison below. No training yet.

**After this:** once the results are in, the next handoff is written from them and from everything in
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

**Results on the training computer (26 December), newest code:**
- `priced`:
  ```
  src/infrastructure/puzzle/value-network/weights-candidate-priced.json: 44 sessions per rule set (seeds 1000-1043), 4 bells, 1 rounds, search 4-20 rounds, told restart price 13, 5.3 min
    three-way choice   goal 44/44 (100%), total cost 817 ± 29 turns, best round 56031 ± 0, 0.0 bells, 1.8 restarts on lost boards + 29.6 early, 1.0 rounds, 2.5 hours of play; first bell at turn 1181
  ```
