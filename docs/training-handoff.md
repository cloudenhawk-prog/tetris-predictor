# Training handoff: retrain on the calibrated rows

**Status (2026-12-18):** trained and switched in: `weights.json` is now the new model (the old one
is in `weights-before-real-rows.json`). Its safety thresholds were calibrated with
`npm run calibrate-safety` (see the README). Branch `feat/bluestacks-bot`.

## What changed

The row generator (`DEFAULT_ROW_GENERATION` in `src/domain/puzzle/row-generator.ts`) was fitted
to a real game recorded by the BlueStacks bot (`recordings/2026-12-18T16-03-46Z-8861.json`,
527 rows). The real game has gaps at the edges and side by side, fills short free runs with one
block, gets wider blocks over time (ramp turn 17 to 257), and has bombs in about 4% of rows,
mostly 1-wide. Details: `docs/recording-plan.md`; check the fit with `npm run compare-rows`.

The current model was trained on the old generator. The difficulty ramp is one of its inputs,
so it needs retraining. Its old weights are backed up in
`src/infrastructure/puzzle/value-network/weights-before-real-rows.json`.

**Baseline:** the old model survives **212 turns** on average on the new rows
(`npm run evaluate -- --games 60 --policies network --weights src/infrastructure/puzzle/value-network/weights-before-real-rows.json`).

## Steps

1. `npm install` (if needed), then `npx vitest run`: all tests should pass.
2. Train, continuing from the current model (writes the best network by evaluation score
   to `src/infrastructure/puzzle/value-network/weights.json`):

   ```
   npm run train -- --minutes 120
   ```

   Longer is fine. Don't use `--fresh`: the reward is still survival (score training comes
   later, see `docs/recording-plan.md`).
3. Compare old and new on the same games:

   ```
   npm run evaluate -- --games 220 --policies network --weights src/infrastructure/puzzle/value-network/weights-before-real-rows.json
   npm run evaluate -- --games 220 --policies network
   ```

4. If the new model is better (higher mean turns), commit `weights.json` with both results in
   the message, update the Status line above to "trained", and push to `feat/bluestacks-bot`.
   If it's worse, restore the backup (`cp ...weights-before-real-rows.json ...weights.json`),
   note the results here, and push the note.

Only commit `weights.json` and this note; `training-output/` is ignored.

## Results

Trained with `npm run train -- --minutes 120` (2645 iterations, continuing from the old model).
The best in-training eval (110 games) was at iteration 2250: mean 276.1 turns, median 266.
That network is saved as `src/infrastructure/puzzle/value-network/weights-after-real-rows.json`.

Comparison on the same 220 games (step 3):

| Model | Mean turns | Median | Cleared |
|---|---|---|---|
| Old (`weights-before-real-rows.json`, active `weights.json`) | 200.2 | 201 | 153.5 |
| New (`weights-after-real-rows.json`) | **253.3** | **256** | **196.1** |

The new model survives about 26% longer. To switch it in:

```
cp src/infrastructure/puzzle/value-network/weights-after-real-rows.json src/infrastructure/puzzle/value-network/weights.json
```

To re-check either model: `npm run evaluate -- --games 220 --policies network --weights <file>`.
