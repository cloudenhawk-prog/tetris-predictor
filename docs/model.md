# The model: where we are and where we're going

A live snapshot. **Read this before writing a training handoff.** Replace what's outdated instead of adding history;
details are in the code and git. The game itself: [game-findings.md](game-findings.md). The last job:
[training-handoff.md](training-handoff.md).

## Next event: start here

State on 27 December 2026, after the event closed.

- **Play with `weights-candidate-priced.json`.** It reached 56,000 live, and the newer `weights-candidate-aware.json` is no better.
- **Start Fluffy Ranch, then:** `npm run bot -- --instance Recoil --target-score 56000 --keep-bells 25 --weights src/infrastructure/puzzle/value-network/weights-candidate-priced.json`.
  The user starts every round (it costs a ticket) and sets bells in the panel; *Never* for rounds without bells.
- **Never tried live yet:** waiting out lag (`drag.ts`) and the price rule for lost boards (`lost-board.ts`). Do a Trial Mode round first (`--trial`).
- **First thing to look at:** did the event or its rows change? Record a few rounds and run `npm run compare-rows`.
- **Get more rounds to a high turn** (past 1,400): they test the [pile hypotheses](late-round-hypotheses.md), whose late part rests on one game.
  Start early in the event. On the last evening 31 restarts of about 2.5 minutes used up a round's time (turn 771, 35,946 points).
- **When time is short:** a restart costs about 30 turns of play, not 13. `--restart-price 26` is the highest price practised with.
- **To fix first:** after a restart the bot can miss the Fluffy Ranch icon and stay on Home until it reopens the game.
- **Then the model:** "Why the last training didn't help" and "Next training" below. Before a long run, fix the cause, not only the rows.

## Goal

1. 56,000 points in a single round (about 1,180 turns), within 3 rounds and 10 Little Bells.
2. After that: more rounds without any bells, for total score and to save bells for the next event.

**First live 56,000 on 26 December 2026**, by the priced model on Recoil: turn 1,171, 4 bells, about 65 restarts, 6.5 hours of
play. One round, so not yet a sign of how often it works. It then played on without bells, or restarts
for a better row, to **265,927 points, turn 5,807**. We stopped it there; it hadn't lost, but easier rows after turn 1,175 helped.

## Models

In `src/infrastructure/puzzle/value-network/`.

| File | What it is |
| --- | --- |
| `weights-candidate-priced.json` | **The one to play with.** Decides itself when to play on, restart or use a bell |
| `weights-candidate-aware.json` | The same, plus about 35 minutes on the real rows, with inputs for the stretch ahead, last rows and gifts. No better |
| `weights-candidate-late.json` | Older design with more late practice; the bot's rules decide on restarts and bells |
| `weights.json` | The app's default, older design. Never overwrite it in training |

## How the priced design works

- The network values a board before its Next Row is known. A restart gives back just that, so the bot compares:
  **play** (best move), **restart** (the board's value minus its price) and **bell** (best split minus its price).
- Prices in turns: restart 13 (measured time), bell 130 (our choice), losing 400 (a guess). See `prices.ts`.
- Restart and bell prices are inputs, varied in practice between half and double, or "not available" (restarts 25%,
  bells 80% of games; the playing model learned with 50%). So **other prices can be tried without training** (`evaluate-bells --restart-price`).
- It learns from self-play only. A third of the games start on real recorded boards; two long games are held out.
- **On a lost board** (`lost-board.ts`, for the bot and `evaluate-bells`) the same prices decide, with a measured chance:
  another row costs on average `restart / chance that a row helps`. That is weighed against a bell, or without one against
  a new round (about 100 restarts, so it stops when under 1% of rows help). Restarts that didn't help lower the chance. No
  fixed cap: a board most rows save is worth many tries, a hopeless one isn't worth ten.
- On a board that isn't lost yet: at most 10 early restarts, and never into a board no row can save.
- **New inputs, only in `aware`:** the share of big rows now and 20 and 50 turns ahead, big rows in the last 6, and gifts.
- **Gifts** (`gifts.ts`, for every model). On a lost board the bot always takes the move that breaks a gift. Before that the
  panel decides, separately before and from the target score: *never*; *if equally safe* (no more lost futures, at most 2
  turns less value, 20 futures searched; default before the target); *if close to losing* (the best move loses in 10% of its futures); *always*
  (as soon as a move can; default from the target on). Never into a board no row can save. Losing early also costs gifts:
  a round brings one every 30 rows. We haven't measured what *always* costs in turns.

**Judge by total cost to 56,000**: turns + 13 per restart + 130 per bell, same seeds (`evaluate-bells`). Reaching the
goal no longer separates the models.

## Latest comparison

27 December, whole rounds on the **new rows**, the same 88 games:

| Model | 56,000 without bells | Cost without bells | Cost with 4 bells | Most restarts on a board | Turns at 9+ rows |
| --- | --- | --- | --- | --- | --- |
| `priced` | 87 of 88 | 1,678 ± 25 | 1,719 ± 34 | 10 | 4.2% |
| `aware` | 85 of 88 | 1,699 ± 26 | 1,710 ± 25 | 23 | 5.6% |
| `aware`, restart price 10 | 88 of 88 | 1,733 ± 20 | - | 22 | 5.3% |

- **No real difference between the models**, and nothing speaks for `aware`. **Keep the restart price at 13.**
- **Bells add little:** allowed 4, the models used 0.2-0.3 a round, for the same cost.
- The older models are clearly worse: from turn 773 on the old rows `late` cost 1,270 and `weights.json` 1,507, against 817.
- The real game is harder than the test: Recoil needed about 65 restarts and 4 bells, the test about 39 and none.

## Why the last training didn't help

**What we saw:** the best model came after about 15 minutes of the 5-hour run. After that restarts per practice round rose from 126
to 223 and the score fell from -542 to -1,880; it ended at 159 and -1,000. More time is not the answer.

**Probably (a guess, not proven):** practice plays without looking ahead, and on the harder rows it then needs about 13 restarts per
100 turns. Those cost about 160 turns for 100 turns gained, so surviving costs more than it earns, and the model learns from a losing
game. The bot and the test look ahead, and need about 3 per 100. On the old, easier rows practice needed about 5.

**Checked:** it isn't a few stuck boards. Boards with 10 or more restarts took only 15-20 of the 150 per game (8 games per model), so using the
lost-board rule in practice wouldn't fix it. Without early restarts it lost every game, so they aren't wasted either.

## Concerns

- **It may restart too late.** On Recoil, turns 850-857 brought eight big rows (only 3- and 4-wide boxes) and the stack went from 6 to 9 rows,
  followed by 5 restarts on one board. Turn 854 looked like the moment to restart: about 40% of other rows were
  clearly better, but playing on won, -13.8 against -20.3. One case, not proof.
- **The playing model learned from easier rows** and can't see the stages: past turn 257 its input for the turn stays the same.
  `aware` can, but that gave nothing measurable yet.
- **Rows after turn 1,165** are easier in the one real game we have. Not in the generator yet ([game-findings.md](game-findings.md)).
- **Bells don't seem to be the cause.** Replaying Recoil's 258 turns from turn 600 with other prices: 15 restarts now,
  15 without bells, 20 without bells at restart price 8. None of them restarted at turn 854. (The replay only has the
  rows that were finally played.)
- **It overrates boards when it can use neither restarts nor bells** (+42 turns).
- Least total cost can hide risky play: the bad stretches are what we worry about, so measure them too.

## Next training

Not planned yet. Try each idea in a 20-minute trial, and start a long run only if the score still rises at the end. Save models along the way.

- **Practice with some look-ahead** (a few candidates, 2-3 turns), so it learns from games like the bot's. Slower per game.
  The best guess at the real cause.
- **A higher price for losing** (`--loss-price`, now 400; a new round really costs about 1,300), so surviving stays worth its restarts.
  May make training unstable.
- **More of the future:** practice looks about 50 turns ahead (`discount` 0.98), so seeing a hard stretch 50 turns away can hardly pay.
- Put the easier late rows in the generator first.
- Gifts: one left on a lost board costs 40 (a 20% chance of a bell, counted as 30% for the small rewards, times 130).
- **A model that never uses bells, with a separate way out** (a thought, not decided). Well-timed restarts should cover nearly
  everything; a bell is only needed on a board that no row, or hardly any, can save. So: train without bells, and only when
  the round is really stuck let a rescue step find the fewest bells that bring back a board the normal model can play from.
  - For it: without bells the playing model reached 56,000 in 87 of 88 games, for the same cost as with 4 bells.
  - Against it: the live round to 56,000 took 4 bells. Were those boards beyond restarts, or restarted too late?
  - Partly there: `lost-board.ts` already keeps bells for lost boards, but looks at one split, not at the way back.
  - So bells are worth little in training. The rescue step only matters for the rare board that restarts can't save.

Further away:

- Let the search weigh play, restart and bell, instead of the network alone.
- Reward points instead of survival, once there are more recordings (points per block in game-findings).
- Suggest giving up a hopeless round. Only ever a suggestion.
- A larger network: a fresh 256,128 did worse in a 20-minute trial; it may need much longer.
