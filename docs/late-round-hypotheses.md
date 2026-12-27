# Late rounds: hypotheses

**Not part of the generator's rules.** All of this comes from one game: Recoil's round of 25-27 December 2026, read up to
about turn 5,270 while it was still running. No other game got past turn 1,166. Don't build it into the generator
or [game-findings.md](game-findings.md) until other rounds show the same.

"Big rows" have only 3- and 4-wide boxes.

| What we saw | What it may mean | What would test it |
| --- | --- | --- |
| From turn 1,380, 423 of 428 groups of 9 rows had exactly 3 big ones, when the groups may shift at a few places. The longest unbroken stretch had 84 in a row | Late rows are dealt from a shuffled pile of 9, 3 of them big | A second round past turn 1,400 |
| Before turn 680, in all games, big rows are also more even than luck. Groups of 10 fit best in some stages, but not exactly | Earlier stages may have piles too, of another size | More rounds, without missed turns |
| From turn 1,400 to 5,234 the mix stayed the same: 33% big rows, 40% 1-wide boxes, 19% of rows with three or more of them. The generator gives 42%, 17% and 1% there | It gets no harder after 1,400, and is easier than what we practise on | A second round past turn 1,400 |
| The groups shifted by two rows around turns 1,676 (lag) and 3,041 (bot cut off mid-move) | The bot missed rows there, so our turn count slipped; the game dealt on as normal | `pause` events with `cut-off` |
| Of 8 times the bot continued after turn 1,968, only the one at 3,041 came with a shift. BlueStacks had been closed before the one at 1,968 | The pile survives a pause, and a restart | `pause` events: compare `restarted` nothing, game and instance |
| Only a restart seems to change the Next Row, not a pause or leaving the board | The Next Row isn't saved with the round | `nextRowChanged` in `pause` events |

**Caution:** we looked for the pile size and the places of the shifts in the same data, which flatters the numbers.

**If it holds:** the bot could count the big rows left in the pile and look ahead better, without a new model.

**Next:** get more rounds to a high turn, on any account, without bells if possible.
