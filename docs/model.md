# The model: where we are and where we're going

A live snapshot. **Read this before writing a training handoff.** Replace what's outdated instead of adding history;
details are in the code and git. The game itself: [game-findings.md](game-findings.md). The job in progress:
[training-handoff.md](training-handoff.md).

## Goal

1. 56,000 points in a single round (about 1,180 turns), within 3 rounds and 10 Little Bells.
2. After that: more rounds without any bells, for total score and to save bells for the next event.

**First live 56,000 on 26 December 2026**, by the priced model on Recoil: turn 1,171, 4 bells, about 65 restarts, 6.5 hours of
play. One round, so not yet a sign of how often it works. The current event ends 27 December 2026 at 22:00.

## Models

In `src/infrastructure/puzzle/value-network/`. All three reach 56,000 in every simulated session.

| File | What it is |
| --- | --- |
| `weights-candidate-priced.json` | **Plays on Recoil.** Decides itself when to play on, restart or use a bell |
| `weights-candidate-late.json` | Older design with more late practice; the bot's rules decide on restarts and bells |
| `weights.json` | The app's default, older design. Never overwrite it in training |

## How the priced design works

- The network values a board before its Next Row is known. A restart gives back just that, so the bot compares:
  **play** (best move), **restart** (the board's value minus its price) and **bell** (best split minus its price).
- Prices in turns: restart 13 (measured time), bell 130 (our choice), losing 400 (a guess). See `prices.ts`.
- Restart and bell prices are inputs, varied in practice between half and double, or "not available" (restarts 25%,
  bells 50% of games). So **other prices can be tried without training** (`evaluate-bells --restart-price`).
- It learns from self-play only. A third of the games start on real recorded boards; two long games are held out.
- Safety net in the bot (`three-way.ts`): restart rather than lose, and stay out of boards no row can save.
- **Gifts** (`gifts.ts`, for every model). On a lost board the bot always takes the move that breaks a gift. Before that the
  panel decides, separately before and from the target score: *never*; *if equally safe* (no more lost futures, at most 2
  turns less value, 20 futures searched; default before the target); *if close to losing* (the best move loses in 10% of its futures); *always*
  (as soon as a move can; default from the target on). Never into a board no row can save. Losing early also costs gifts:
  a round brings one every 30 rows. We haven't measured what *always* costs in turns.

**Judge by total cost to 56,000**: turns + 13 per restart + 130 per bell, same seeds (`evaluate-bells`). Reaching the
goal no longer separates the models.

## Latest comparison

26 December, from Recoil's board at turn 773 to 56,000, on the **old rows**. Same 44 games, lower cost is better:
`priced` **817** (44 of 44 got there, no bells), `late` 1,270 (42 of 44), `weights.json` 1,507 (41 of 44).

Restart prices for `priced`, 88 games. The averages of 13 and 16 are spoiled by a few games with about 1,000 restarts on one
hopeless board: the test restarts there without checking that a row can still help, which the live bot does. Without those
games, estimated from the averages and their spread:

| Price | 8 | 10 | 13 | 16 | 20 |
| --- | --- | --- | --- | --- | --- |
| Cost | 935 ± 27 | 895 ± 27 | about 855 | about 850 | 895 ± 32 |

So 13 is fine, and restarting sooner (8 or 10) doesn't seem to pay. The cause comes from reading the code and the spread;
the stuck games haven't been replayed.

**The test matches reality:** Recoil's real cost over the same stretch was 786 (396 turns, 30 restarts, no bells).

## Concerns

- **A nearly hopeless board can cost very many restarts.** The bot restarts as long as 1% of rows help, even when a bell
  would be cheaper: about 100 restarts against a bell worth 10. To fix in the bot and in the test (`evaluate-bells`).
- **It may restart too late.** On Recoil, turns 850-857 brought eight big rows (only 3- and 4-wide boxes) and the stack went from 6 to 9 rows,
  followed by 5 restarts on one board. Turn 854 looked like the moment to restart: about 40% of other rows were
  clearly better, but playing on won, -13.8 against -20.3. One case, not proof.
- **Likely cause: practice had the wrong rows late in a round.** Real rows get bigger from turn 400, most at
  590-680 (10 games). From 680 it seems to go up and down, but that is a hypothesis from 3 games. The generator now
  follows this loosely and balances rows ([game-findings.md](game-findings.md)), but no model has trained on it. Comparisons made before that change (26 December, evening) used the old rows.
- **The network can't see the stages.** Past turn 257 its only input for the turn stays the same, so it can't know that a
  hard stretch is coming.
- **Bells don't seem to be the cause.** Replaying Recoil's 258 turns from turn 600 with other prices: 15 restarts now,
  15 without bells, 20 without bells at restart price 8. None of them restarted at turn 854. (The replay only has the
  rows that were finally played.)
- **It overrates boards when it can use neither restarts nor bells** (+42 turns).
- Least total cost can hide risky play: the bad stretches are what we worry about, so measure them too.

## Ideas for the next training run

In order of expected gain:

1. **Train on the new row generator**, from the priced model. The most important step. Before it,
   if time allows: let the network see the share of big rows in this stage and the next, and in the last 6 rows.
2. **Bells unavailable in more practice games** (80% instead of 50%), so it doesn't lean on them. Keep some with bells.
3. **A higher price for losing** (`--loss-price`, now 400). Short trial first: too high may mean endless restarts.
4. **Report bad stretches in `evaluate-bells`**: how often the stack reaches 9 rows, and the most restarts on one board.
5. **Gifts count for something.** The gain is small, so include it when we train anyway, not as a reason to train.
   - *Value:* about 20% chance of a bell, counted as 30% for the small rewards: 0.3 x 130 = about 40 turns.
   - *How:* take that off for **each gift left when the round is lost**, rather than rewarding each one broken. Gifts come on a
     clock, so both add up to the same, but this gives no reason to hurry mid-round. It must stay far below the price of losing.
   - *Needs:* gifts in the simulation (one every 30-31 rows), a mark on their box in the engine, and an input for the network.

Further away:

- Let the search weigh play, restart and bell, instead of the network alone.
- Reward points instead of survival, once there are more recordings (points per block in game-findings).
- Suggest giving up a hopeless round. Only ever a suggestion.
- A larger network: a fresh 256,128 did worse in a 20-minute trial; it may need much longer.
