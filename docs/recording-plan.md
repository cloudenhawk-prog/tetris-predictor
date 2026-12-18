# Real-game recording plan

**Goal:** record a few real games and use them to make the simulated games match the real game.
The model can't learn from recordings directly; that would take thousands of hours of play.
Instead, the recordings correct the simulation, and the model keeps training on it.

## 1. Record

Use the **Recording** panel (see README, "Recording real games").

- **Target:** 3–4 full games first (round 1 until you lose, or round 300+). That's about
  1,000–1,500 rounds, roughly 3–5 hours of play.
- Tick **Track game score** and keep the Score counter up to date before each push.
- Mark bombs on the Next Row as the game reveals them.
- Don't use **Random** for real games. Rows from it are flagged and left out.
- Reloads are fine: recording resumes in the same session. Re-enter the round, rows destroyed and
  score afterwards.

Long term: 5–10 games, 3,000–5,000 rounds. The bomb rate is the slowest number to pin down.

## 2. Analyze

Write a script that reads `recordings/*.json` and reports the following, with the current
generator settings alongside for comparison.

| Question | Current assumption | Rounds needed |
| --- | --- | --- |
| Block size odds by round (difficulty curve) | Linear ramp, round 30 → 200 | 5–10 games reaching round 250+ |
| 1 vs 2 empty cells, and where gaps fall | 50/50, uniform positions | ~500 |
| Bomb rate, bomb block size | ~1 per 80 rows, never 4-wide | 3,000–4,000 |
| Does the next row depend on the board? (unfair game) | No | ~1,000 |
| Score formula | Unknown | 200–500 rounds with score tracked |

## 3. Apply

**Row generator.** Update `DEFAULT_ROW_GENERATION` in `src/domain/puzzle/row-generator.ts`,
or a new generator shape if the real one doesn't fit it. Then retrain (`npm run train`, about
1 hour).

**Score instead of rounds.** Once the formula is known:

1. Add a function that computes the points for a turn in the engine. A turn's clears are
   already recorded per cascade step.
2. Change the reward in `src/application/puzzle/planning/return-model.ts` from "+1 per row
   survived" to "points scored". Survival still matters, because losing ends all future points.
3. Retrain from scratch (`npm run train -- --fresh`), since the value scale changes.
4. Compare models on average score, not rounds survived. Add score to `npm run evaluate`.

## Also worth checking with the same data

- **Engine rules:** turns flagged `boardEdited` mean the board was corrected by hand. Many
  corrections in similar situations point to a rule the engine gets wrong, e.g. push-up,
  gravity, bomb blast shape, or refill rows.
- **Starting position:** how the real game fills the first rows.
- **Model on real boards:** how often you followed its top move (`analysisRank`), and where it
  misjudged.

## Bot recordings (December 2026)

The BlueStacks bot (`npm run bot`) now records its own games to `recordings/` with the score
read by OCR, so section 1 no longer needs hand play. Its recordings have `source: "bot"`.
Leave out turns flagged `unexplained` (a bomb went off unseen, or a misread) and turns
with `boardAfterPredicted` when fitting rules; `refillPushes` turns have rows not in `nextRow`.

**Decision (2026-12-18):** collect more games before retraining. Then do "Score instead of
rounds" (section 3) with the formula below.

### Score formula (first fit, game 2026-12-18T16-03-46Z, 228 scored turns)

A turn is scored per clear step (gravity, all full rows clear at once, gravity, repeat):

- **Base:** each destroyed block by width: 1 → 5, 2 → 12, 3 → 20, 4 → 30 points. Exact on
  147 of 148 single-row turns.
- **Combo multiplier per step** (fitted; small samples where n < 10):

  | Step | Multiplier | n |
  | --- | --- | --- |
  | 1 row, first step | 1.00 | 195 |
  | 1 row, a later step | 1.21 | 46 |
  | 1 row, 4th step | 1.43 | 1 |
  | 2 rows at once, first step | 1.20 | 29 |
  | 2 rows at once, a later step | 1.27 | 5 |
  | 3 rows at once, first step | 1.29 | 4 |

  Looks like every row after the first in a turn adds to the combo (not only cascades), but
  not linearly (3 at once is 1.29, not 1.4). Pin the curve down with more 3+ row turns.
- 221 of 228 turns are within 3 points. The misses: two in the first turns of the game, one
  with an unseen bomb that scored +34 more (a bomb blast likely scores the blocks it destroys),
  and a few 4-row turns. Bomb blasts: settled. In all 15 turns where a
  bomb that was already on the board went off, blocks destroyed by the blast score the same
  per-width points (each within 1 point of the formula). Unseen bombs (`unexplained`) can't be
  checked this way.
- The game ended at turn 526 with 24139 points (527 recorded turns, Trial Mode).
