# The next model: design

**Status (25 December 2026, evening): built, not trained yet.** Training follows
[training-handoff.md](training-handoff.md). The bot can play with such a model
(`src/bot/three-way.ts`): it recognises one by its inputs, and older models keep today's rules.
The evidence is in [game-findings.md](game-findings.md).

**Aim:** settle what the model sees, what it is rewarded for and how the bot uses it, so that later training only
adds data and time. It should know by itself when a board is going bad, when to restart and when a bell is worth it.

## The main idea: one value, two prices

The network already values a board *before its Next Row is known*. A restart gives back exactly that: the same
board with an unknown row. So one comparison can replace most of the bot's separate rules. All in turns of work:

- **play:** the best move's value with the row on screen
- **restart:** the board's own value, minus the price of a restart
- **bell:** the best move's value after the best split, minus the price of a bell

The bot takes the highest. This covers what we now do with separate rules: restarting early, leaving a poor row
before using a bell, and keeping bells for last.

**In training** the target of a board becomes the highest of those three, instead of only the best move. In
`self-play.ts` that is `max(best.value, V(board) - restart, bestSplit - bell)`. The model then learns boards *as
they are worth with restarts*: one that a good row can still save is worth more than one that no row can save.

| Price, in turns | Start with | Why |
| --- | --- | --- |
| Restart | 13 | Measured: 136 s against about 12 s a turn |
| Bell | 130 | Our choice: worth 10 restarts |
| Losing the round | 400 | A guess, to be tuned. It must be far above a bell |

The price of losing is new and necessary. Now losing only costs the future turns, at most 50 with the discount of
0.98, so the model would rather lose than restart four times.

**Make the prices inputs and vary them per game in training** (also "not available"). Then one model fits Trial Mode
(no restarts), games without bells to spare, and faster or slower play, without retraining.

## What the model learns, and what stays outside

| The model learns | Outside the model |
| --- | --- |
| How good a board is, including too many 3-4 wide blocks and boards near a deadlock | The exact rules: what each move does with the row on screen |
| When a new row is worth a restart | Search: looking further ahead on this board, with the same three choices |
| When a bell is worth its price, and with which row | The bell budget (10 over 3 rounds, bells to keep): it sets the bell's price or makes it unavailable |
| Preparing for a dog that is due | Counting rows since the last dog |
| | Safety: never start or give up a real round, nothing used from 56,000 on, crash recovery |

Keep these checks as a safety net, and log when they disagree with the model. Often disagreeing means it hasn't learned it:

- Never move into a board that no row can save while another choice exists (`isDeadlock`).
- When a board is lost and no bell may be used, keep restarting while any row helps, whatever the model says.

**Compare equally:** value the row on screen and the unknown row with the same search effort. The bot once restarted
far too often because it didn't. For now the network alone makes the three-way choice, and the search only picks the
move. Letting the search weigh all three is worth trying once a model is trained.

## New inputs

1. Share of blocks that are 1, 2, 3 and 4 wide.
2. Rows until the next dog, and whether that is known (known in 80% of practice games).
3. Price of a restart and of a bell, with a clear value for "not available".

Add them all at once, since every change of inputs means new training. Also try a larger network (256, 128): the
current one (128, 64) has more to learn now. Keep it only if it wins with the same think time.

## Training

- **Rows:** refit the generator on all recordings first (step 2 of the handoff).
- **Start boards:** a third from turn 0, a third random mid-game as now, a third **real recorded boards**, mostly late.
  We have about 4,900 (2,450 from turn 257 on) from 13 games. Rows after them stay simulated. This is also how new
  recordings improve later versions. Hold out two long games for testing.
- **At least half the practice past turn 257.** Restarts make games longer, so measure it before forcing it.
- **Watch for values drifting upwards:** the restart choice uses the model's own value. Use a slowly updated copy
  of the network for it, and check that values match what games really give.
- **Save the best model by work, not mean turns:** with restarts nearly every game gets long.

## Proving it is better

Same seeds and think time for every model, from turn 0 and from held-out real boards:

1. Chance of 56,000 and average best round, with 3 rounds and 10 bells.
2. Work to get there (turns + 13 per restart), with failed rounds included, and bells used.
3. The same without restarts and bells, so we see that it didn't become careless.
4. On real boards: the share of small blocks no longer improves on the model's own prediction.
5. Its restart choices agree with playing both options out many times.

Run `calibrate-safety` for a new model: its values mean something else than now. Then a Trial game and a real game on
Beta, before Recoil.

## Order of work

1. Evaluation with restarts, bells and work, for the current model and those from the finished runs. This is the bar.
2. New inputs, prices and the training target, with tests. Check on a small case that the restart choice is right.
3. A 15-minute run to see that it learns and values don't drift, then the long run.
4. Compare. If it loses, train once more without the restart choice, to see which part hurt.
5. The bot uses the three-way choice, with today's rules kept as a fallback setting.

The event ends 27 December at 22:00. If the new design isn't clearly better by the morning of the 27th, use the best
older model with today's rules.

## To decide from the finished runs

- Continue from the best of them (new inputs at zero weight) or start fresh? The meaning of the values changes, so
  try both for 15 minutes.
- Did the late practice help? **Yes, it seems:** 311 ± 15 mean turns against 273 ± 14, and 110 against 81 from turn 300
  (64 games each, network alone). Keep about half of the practice late. Restarts only on lost boards didn't help (241).
- How good is the simulation now, against real games? If it's still too hard, fix that before anything else.
- Giving up a bad round: only as advice, once the evaluation can compare it.
