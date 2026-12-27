# Tetris Predictor

Interactive rising-row puzzle workbench and move analyzer.

**Working on the model?** Direction and ideas: [docs/model.md](docs/model.md). The current training job: [docs/training-handoff.md](docs/training-handoff.md).

## Stack

- React + TypeScript + Vite
- TanStack Router + React Query
- Tailwind CSS v4
- Vitest

## Architecture

The codebase follows a light clean-architecture split:

- `src/domain`: Pure puzzle rules and core entities (`puzzle/engine.ts`)
- `src/application`: Use-case orchestration (`puzzle/evaluate-moves.ts`)
- `src/infrastructure`: Adapter implementations for runtime concerns and model backends
- `src/features`: UI behavior and view-specific state
- `src/routes`: App routes and shell
- `src/lib`: Cross-cutting helpers and compatibility re-exports

### Move analysis

- Contracts: `src/application/puzzle/contracts/move-analysis.ts` (`PuzzleMoveAnalyzer`, `BoardValueModel`)
- UI analysis: `searchMoves` (`src/application/puzzle/planning/move-search.ts`) running in a Web
  Worker (`src/infrastructure/puzzle/search-worker/`) on the trained value network
  (`src/infrastructure/puzzle/value-network/`, weights in `weights.json`)
- Synchronous one-step analyzer: `LookaheadMoveAnalyzer` (same network, no search)
- Baseline: `HeuristicMoveAnalyzer` + `WeightedLinearScoringModel` (hand-tuned weights)

## Machine learning

### Game model

- **Board**: 8 columns × 10 rows (`COLS`/`ROWS` in `src/domain/puzzle/engine.ts`).
- **Player move**: from one decision point to the next. The player must slide one block
  (staying put is not a move); the slide is played
  against the known incoming row, then forced refill rows keep spawning while the board is too
  empty (until 3 rows are occupied; a round itself starts with two). See `resolvePlayerMove` in
  `src/domain/puzzle/engine.ts`.
- **Loss**: a block is in the top row once everything has settled, i.e. at the start of the
  next turn (or a block is pushed out of the grid).
- **Bombs are hidden**: whether an incoming block is a bomb is only revealed once its row is pushed
  into the grid. The planner strips bombs from the known incoming row (`hideBombs` in the engine),
  so neither the analysis nor training targets can rely on them; the real row, bombs included,
  still decides what actually happens.
- **Turn**: one pushed row. The UI's "Turns survived" counter is passed to the analyzer
  as the game turn. It's editable, so you can join a game in progress at the right difficulty.

### How the model works

The network learns `V(board, turn)`: the expected discounted number of future rows survived
from a decision point, before the next row is known. To pick a move, the analyzer plays every
legal move against the known incoming row (sampling refill rows when needed) and picks the
best `rewards + γ^k · V(next board)` (`src/application/puzzle/planning/move-planner.ts`).

Training is self-play TD learning (value iteration on afterstates). Nothing about strategy is
hard-coded and no hand-made "realistic" boards are needed. The agent generates its own positions
by playing random rows. Half of the episodes start mid-game at a random turn, after a few rows
pushed with random moves, so crowded, messy boards and every difficulty level are covered.
The network input is the raw grid (occupancy, bombs, block starts, block widths) plus a few
generic summaries (column heights, row fill, gaps, difficulty progress). It is a small
dependency-free MLP (`mlp.ts`) that runs in both Node and the browser.

### One overall model + search from the current board

There is one overall model, trained offline and loaded by the app automatically. For a specific
position, "Compute Optimal" first ranks every move with the network (instant) and then refines
the best ones by simulating futures from the current board. For each candidate it samples the
next incoming rows, plays `Lookahead` further moves with the network, and averages the outcomes.
**Apply & advance** on a ranked move slides the block and plays the turn in one click. You
can also slide a block yourself and press Advance Turn. The sliders under Simulation set the
search budget:

| Slider | Default | Effect |
| --- | --- | --- |
| Think time | 2 s | Longer means more simulated futures per move and less noise (0 = network only) |
| Lookahead | 3 moves | Deeper catches slower dangers but costs more per future |
| Moves searched | top 6 | How many of the network's best moves get refined |

We don't train a separate model per board in the browser: a few seconds of single-threaded
training would be far weaker than the overall model, and the search uses that time on exactly
this board instead.

### Split power-up

The game's split power-up turns one block into 1-wide blocks (a 4-wide block into four, and so on;
a bomb's pieces stay bombs). It is not a turn: the board settles at once (gravity and clears until
stable), the round doesn't advance, and a move is still required. It can be used any number of
times, but it's costly, so the tool only advises it when it clearly pays off.

- **Use it:** pick the **Split** tool in the Board editor and click a block, or press **Split this
  block** on the alert above the board (the analysis then reruns on the new board). Splitting is
  blocked once a block has been slid this turn. Recordings log each split as a `block-split` event.
- **When you're told to:** a danger check runs on its own once a crowded board (fewer than 5 free
  rows) and a valid Next Row are entered, and again after Compute Optimal. Nothing is shown unless it
  advises a split:
  - *Rescue*: no move survives the Next Row, and a split does.
  - *Split now*: the board is crowded, the best plain move loses or needs a last-resort split in at
    least 30% of simulated futures, and splitting now beats **waiting** by at least 3 value after
    split costs (`DEFAULT_SPLIT_POLICY`, 5 value per split).
- **How it compares:** `searchSplits` (`src/application/puzzle/planning/split-search.ts`) values every
  splittable block like a decision point: the split board settled, then the best move against the
  known Next Row. The baseline (no split) and the top 4 splits get simulated futures in which the
  player may still split once as a last resort (`rescueSplits` in `searchMoves`). So "don't split
  now" means "wait, and split only if it comes to that": a split that would be needed next turn
  anyway isn't advised early, since waiting keeps the chance of never needing it.

### Difficulty schedule

Incoming rows come from `src/domain/puzzle/row-generator.ts`: recorded rows of the real game, dealt with the odds of the
turn and of the rows before. `npm run calibrate-rows` rebuilds its tables from the recordings, and `npm run compare-rows`
checks them. What we know and assume: [docs/game-findings.md](docs/game-findings.md). After changing it, retrain.

### When to retrain

Retrain whenever the rules, the board size or the row generator change.

- **Board size or encoder changed:** the old weights can't load. `npm run train` detects this and
  starts fresh automatically. Until then the app falls back to a basic heuristic and shows a
  warning under the search progress.
- **Only rules or row odds changed:** the old weights still load, but they learned the old game.
  `npm run train -- --fresh` gives a clean model; plain `npm run train` adapts the old one.

### Commands

```bash
npm run train                       # continue improving weights.json (60 min by default)
npm run train -- --minutes 15       # shorter session
npm run train -- --fresh            # start over from random weights
npm run evaluate                    # network vs heuristic vs random on seeded games
npm run evaluate -- --policies network,search --search-depth 2 --search-rounds 4
```

`npm run train` first evaluates the current `weights.json` as a baseline. It only overwrites
the file when the new model scores better on the same seeded games, so training never makes
the app worse. The dev server reloads the new weights automatically. Each session is
self-contained: Ctrl+C keeps the best model saved so far, and the next run continues from it.

Episodes run up to 2000 turns and evaluation games up to 3000 turns (`--eval-max-turns`).
Other useful flags: `--workers`, `--decisions` (self-play decisions per iteration),
`--hidden 128,64` (with `--fresh`), `--lr`, `--epsilon-start/--epsilon-end`, `--eval-every`,
`--eval-games`, `--out`, `--seed`.

## Recording real games

The **Recording** panel records games played with the tool, so the real game's rows and bombs can
later be compared with the generator. Press **Record real game**, then play as usual; mark bombs
on the Next Row when the game reveals them (they are recorded, but the model never sees them in
advance). Each pushed row stores:

- the round number, the board before the move and after the turn, and the move (by hand or applied
  from the ranking, with its rank and the analysis' top move when one was computed)
- the Next Row as pushed, bombs included, and whether it came from **Random** (not real data)
- every clear in order (rows, blocks destroyed by width, blast victims, bombs detonated), plus
  rows destroyed for the turn (the combo) and the "Rows destroyed" counter
- optionally the game's score (`scoreAfter`), see below

A session lasts from Record to Stop and **survives page reloads**: after a reload it keeps recording
into the same session and logs a `page-loaded` event, so a game isn't split in two. Re-entering
"Turns survived" or "Rows destroyed" (both editable) is logged too, and a turn whose board differs
from the previous turn's result is flagged `boardEdited` (the board was corrected by hand).

**Score tracking** (temporary, to work out the scoring formula): tick **Track game score** in the
Recording panel and a Score counter appears next to the other counters. Keep it at the game's score
after each round, updated before pushing the row; each turn stores it as `scoreAfter` (`null` while
tracking is off, so "not tracked" never looks like 0). Edits are logged as `score-set` events.
Because points only come from destroyed rows, and destroying rows always scores, `scoreGains` in
`game-recording.ts` derives each turn's points and flags the ones not to trust: a score that didn't
change after destroyed rows was not updated (`missing`, including a score left at 0), the next change
lumps several turns (`catch-up`), and changes without destroyed rows are `inconsistent`.

Sessions are kept in browser storage and, under `npm run dev`, also written to
`recordings/<session id>.json`. **Export** downloads every session in this browser as one JSON file.
The format is documented in `src/features/puzzle/recording/game-recording.ts`. Recordings
aren't training examples; they're used to fit the row generator (`npm run calibrate-rows`).

## Playing in BlueStacks (bot)

`npm run bot` plays the real mini game (Fluffy Ranch) in BlueStacks with the trained model.
It uses BlueStacks' own ADB (`HD-Adb.exe`), the same way as the bluestacks-manager project. The
default device is the Wuwa instance (`127.0.0.1:5585`). Open the mini game, then run it from
the start page, the Herd page or a game in progress:

```bash
npm run bot                    # press Start (and OK, Herd) if needed, then play until a stop
npm run bot -- --trial         # tick Trial Mode first: uses no tickets, saves nothing
npm run bot -- --dry-run       # read the board and print the chosen move, touch nothing
npm run bot -- --turn 40       # joining a running game: rows pushed so far (difficulty)
npm run bot -- --think 3000    # search time per move in ms (default 1500)
npm run bot -- --save-frames   # keep a screenshot of every board in bot-logs/
```

**Control panel.** While the bot runs it serves a page at http://localhost:4747 (opened in your
browser at start; `--no-open` to skip, `--no-panel` to turn it off, `--panel-port` for another
port). It shows the board as read (each predicted move is animated, sped up, until the real
board is read), turn, score, the chosen move and the alternatives, a history chart and the log.
Moves are labelled by safety, from their value and lost futures: Very safe (no future
lost), Safe (under 5% lost), Watch (under 30%), Danger, Loses; the value limits depend on the model. "Rows to
go" turns the value back into rows: value is the expected rows still to survive, each counting 2%
less than the one before, so 50 means "forever", 45 about 115 rows, 35 about 60. The warning at
the top follows the chosen move's level. Pause / Resume / Stop, the think time, lookahead and
candidates, and what may be done with bells, restarts and gift boxes before and from the target score can be changed while it
plays; they apply from the next move. A split question appears there, with a chime and a blinking tab title (`--popup` also
opens a Windows box; without the panel the box is used). An open tab reloads itself when a
restarted bot serves a newer page. Start values: `--think`, `--depth`, `--candidates`, `--on-split`.

**Safety levels per model.** Each value network has its own value scale (one trained on harder
rows expects fewer rows to go on the same board), so the levels Very safe / Safe / Watch / Danger,
the search strength and the early-split check use thresholds calibrated for the model in use, saved
by a hash of its weights in `src/infrastructure/puzzle/value-network/safety-thresholds.json`. After
training a new model, run `npm run calibrate-safety -- --weights <file>`: on the real boards in
`recordings/` it sets each threshold so it flags the same share of boards as the first model's does
(value 49.5 / 43.4 / 27.7). Without a calibration the bot says so and uses those. Recordings note
which model played from which turn (a `model` event).

**Search strength by danger.** Think time, lookahead and candidates are ranges, "calm-danger"
(defaults `--think 1500-5000`, `--depth 3-4`, `--candidates 6-8`; a single number is fixed). Before
each move the bot places the board on the panel's safety scale, from the network's quick value of
the best move (a few ms) and the last move's lost futures: Very safe uses the low ends,
Watch or worse (or 5%+ futures lost) the high ends, Safe
in between. The panel sets each range with two handles and marks what the current move uses.

**Bells.** `--max-bells N` limits the Little Bells per game (Trial Mode: its 5 free ones). The bot taps
a block only after the game asks for one. It plays on without splitting only when the game's counter
shows no bells it may use; if the prompt doesn't come, it stops with the board untouched. `--keep-bells N`
(or the panel) keeps automatic splits from going below N; with "Ask me" you can still choose to.

**Restarts.** Restarting the game brings the same board back with a new Next Row, in about 2 minutes. The bot decides
per board: it restarts when no move survives, and earlier when that is expected to save restarts next turn or another
row is likely to halve the risk. A Little Bell is the last resort: only when no move survives and restarts would take
more than `--bell-worth N` (or the panel; 0 = never restart), counting those of the last 10 turns. On a bad board it first restarts up to 3 times if most rows would suit the bell
better. When no bell may
be used, restarts have no limit. It stops if the board isn't the same afterwards, and never
starts a new round. `--reload-now` restarts once at the start. From `--target-score N` on (0 = none), it uses no more bells
and at most `--restarts-after-target N` restarts per board (2 unless set; also in the panel), and plays until the game is lost.

**Problems.** When the game crashes or something covers the board, the bot reopens the game and plays on (at most
6 times an hour). If that fails twice in a row, or BlueStacks no longer answers, it restarts that BlueStacks
instance, at most 3 times an hour. So pause the bot before closing the game or BlueStacks yourself. It never starts a new round for that, and leaves a real game over alone. Every problem gets a
folder in `bot-logs/problems/` with `report.md` (what happened, board, settings, last taps, Android's crash log,
the bot's log) and the last screenshots; `index.md` lists them all with how they ended.

**Early splits.** Besides splitting when nothing else survives, the bot weighs splitting early
when the stack is high (under 5 free rows) and the chosen move looks weak: rated Watch or
worse, or 30% of its futures lose or need a last-resort split. It then compares
splitting each block now with waiting (`searchSplits`, given another think time) and advises a
split only if that beats waiting by 3 value after the bell's cost (5 value per split). "Ask me"
shows both outlooks in rows to go; "Always split" splits; "Only to survive" (`--on-split rescue`)
splits without asking but only when nothing else survives, never early; "Never split" (and `stop`)
skip it.

Before any split is asked about or made, the bot checks it again with a longer, stronger search
(at least 8 s or twice the think-time maximum, up to 15 s; the high ends of lookahead and
candidates; every splittable block compared). That can change the block, or for an early split
conclude it isn't worth it after all, and then it plays on. After a split the board is decided afresh, which may be another split
(at most 3 a turn). The panel's settings are saved per instance (`bot-logs/settings-<instance>.json`)
and restored at the next start; a flag on the command line wins over the saved value.

**Pausing:** `npm run bot:pause` (or Ctrl+C in the terminal running the bot) lets the bot finish
and record its current move, then exit. The game waits (rows only come after a move). Continue
with `npm run bot -- --resume` (plus the same `--instance`): it picks up the newest unfinished
recording from that instance. A second Ctrl+C quits at once.

**Another BlueStacks instance:** `npm run bot -- --instance "<name>"`, with the name shown in
the Multi-Instance Manager (or its id, like `Pie64_5`). The ADB port is looked up in BlueStacks'
own `bluestacks.conf`, so a cloned instance needs no config. Its display must be 1080x1920
portrait, like the original. Without `--instance` the bot uses Wuwa (127.0.0.1:5585).

Other flags: `--serial` (an ADB serial directly), `--adb`, `--moves N` (stop after N moves), `--drag-ms`.

**The hint hand.** After a few idle seconds the game shows a moving hand that suggests a move.
It only hides what it covers, so readings pool several screenshots (darkest pixel for the board,
hand pixels ignored in the Next Row) and never guess a hidden part. If the hand keeps hiding part
of the Next Row for 3 s, the bot opens the Information popup ("i", top left) and closes it by
tapping outside, which clears the hand for a while. If that fails twice, it picks the move that's
best on average over every Next Row that fits, among moves that survive all of them. The board
frame turning pink (stack near the top) is still the game, not a popup.

**Recording.** Every game the bot plays is written to `recordings/<id>.json` after each move, in
the workbench's recording format (`source: "bot"`, `trialMode`, `moveSource: "bot"`): board,
move, Next Row (bombs taken from the board after the push), clears, and the "This Round" score
read with the OCR built into Windows (each score label is also saved in `bot-logs/`). A game
started by the bot begins at turn 0; one it joined is marked `trialMode: null`. The stop reason
(game over, split needed, ...) is the last event. `--no-record` turns it off.

**Pauses.** Each time the bot didn't play for a while (paused in the panel, stopped, cut off, or a problem), a `pause`
event says for how long, whether the game or the whole instance restarted meanwhile, and whether the board or Next Row
changed. What you did in the game can't be seen. After `cut-off` a turn may be missing from the recording.

**Failsafe.** The fallout of a move is over within 20 s. If two readings never agreed by then,
the latest sensible reading is used. ADB calls that hang are killed after 10 s and retried once.

Every move is a fresh prediction: wait until nothing moves, read the board and the Next Row
(the yellow segments under the board), search, drag the block (press, hold, slide, release),
and wait for the fallout. Bombs in the Next Row can't be seen, so the board after a push can
differ from the prediction. That's logged, and the next reading of the board is what counts.

**Lag.** A drag that doesn't show within 20 s is repeated, always the same move, as the game can still make it late.
When the board hasn't moved after three drags (a minute), the bot reopens the game.

It **stops** (exit code 2), with the reason and a screenshot in `bot-logs/<session>/`, when:

- the screen is no longer the mini game board for a few screenshots in a row: game over,
  a popup, another page. Page checks are loose (mean colours of fixed UI), so animations don't trip it.
  When a round is lost, `last-board-<turn>.png` (before the last move) and `last-look.png` (the final score) are saved too;
- no move survives the Next Row, **but splitting a block would**, with `--on-split stop` (or
  "Stop the bot" in a split question): it names the block (row from the bottom, columns from the
  left). Split it yourself, then continue with `--resume`;
- nothing survives even with a split, or the board can't be read (e.g. floating blocks).

Code: `src/bot/` (`vision.ts` reads pages, board and Next Row at fixed screen positions on the
1080x1920 screen; `decide.ts` picks the move; `device.ts` is the ADB layer; `main.ts` is the loop).
`npm test` checks the vision against real screenshots in `src/bot/fixtures/`.

**Bombs (dogs)** are recognised by their floor: sheep pens stand on green grass, a shepherd dog
lies on wooden planks (with a glowing outline). A block with (almost) no grass on its floor is a
bomb (`src/bot/bombs.ts`).

## Run

```bash
npm install
npm run dev
```

pnpm works too (`pnpm install && pnpm dev`). `pnpm-workspace.yaml` allows esbuild's install
script, which pnpm 10+ blocks by default and which vite and tsx need.

## Verify

```bash
npm run typecheck
npm test
npm run build
```
