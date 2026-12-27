# Rows come in piles: hypotheses

**Not part of the generator's rules.** The piles before turn 560 rest on 19 games. Everything after turn 1,166 comes from one:
Recoil's round of 25-27 December 2026, still running when this was written. Don't build it into the generator or
[game-findings.md](game-findings.md) until another round shows the same.

## The pile of 9

From turn 1,386 (66,900 points) the rows seem to be dealt from a shuffled pile of 9, always with the same kinds. A kind is set by the
widths of the boxes in the row, whatever their order and place:

| Kind | In each pile | Widths |
| --- | --- | --- |
| A, big | 3 | 33, 34, 44 |
| B | 2 | 24, 124, 222, 223 |
| C | 2 | 114, 123, 1114, 1123, 1222 |
| D | 1 | 1122, 11122 |
| E, small | 1 | 11112, 111112, 111111, 1111111 |

- Undisturbed, it has no exceptions so far: all 437 full piles up to turn 5,473 have exactly this make-up. By pure luck 2%
  would. The longest stretch had 90 in a row.
- A new count is needed after a top-up (rows we never saw), a restart, or a turn where the board wasn't what the bot
  expected (lag; 8 turns of 4,047). Piles cut by one of those can't be checked in full, but their parts fit too, except one:
  the 8 rows from turn 4,242, right after a top-up of 3 rows and lag, have three of kind B. Not explained.
- One row is missing between turns 1,440 and 1,447, where the game stood still for 11 minutes at turn 1,441.
- Checked on unseen data: kinds searched for on the first half of the piles only held in 213 of 213 of the second half.
- The order within a pile looks random, and which row of a kind comes is open: A has 12 different rows, the others 50-150.
- So the kind of the pile's 9th row is known once 8 are, that is while the 8th is still the Next Row. Earlier rows are only
  more or less likely: the best guess is right 32% of the time for the 1st, 45% for the 7th and 55% for the 8th.

## Earlier piles

The same kinds, other make-ups. The schedule is tied to the turn, not the score: it is the same to the turn in all games, while
their scores differ by 5%.

| Turns | What we saw |
| --- | --- |
| 37-88 | Small piles at fixed turns, such as 45-46 BC (18 of 18 games), 53-54 BD (19 of 19), 71-72 AB (18 of 19), 75-78 BBCC, 79-82 ABDD, 83-88 AABBCC (16 of 18) |
| 106-304 | A period of 10: a pile of 9 from each turn ending in 6, then one row of any kind. 106, 116 and 126: ABBBCCCDD. 156: AABBBBBCD (12 of 13 games). 166: AAABBBBBC. From 176 mostly AABBBBBCC, one row more or less. 136 and 146 fit badly |
| 305-395 | The same period, weaker |
| 396-1,185 | Not worked out. The period of 10 isn't visible, before or after a restart, and no single make-up fits |
| 1,186-1,385 | Piles of 10 from each turn ending in 6, AAABBBBBCC: all 18 full ones in Recoil's round (56,979 points at 1,186) |

- **A restart only spoils the running pile here.** The next one starts on schedule, at the turn ending in 6: in turns 96-295
  groups from there differ from other games by 0.9 rows of 9, both before any restart and after one. Other starts: up to 1.8.
  So these piles belong to the turn; only the last stage, from 1,386, counts on from the restart.
- The number of big rows per pile varies 0.06 times as much as by luck in turns 106-150, 0.10 in 150-200 and 0.22 in 200-310.
  With piles started 5 turns off it is 0.4-0.6. Kinds learned on half of the games hold on the other half.
- What it gives when a row's kind is guessed from the other games: right 43% instead of 35% of the time in turns 100-149, 58%
  instead of 54% in 150-299, hardly better after 400.

## Other things we saw

| What we saw | What it may mean | What would test it |
| --- | --- | --- |
| From turn 1,400 to 5,234 the mix stayed the same: 33% big rows, 40% 1-wide boxes, 19% of rows with three or more of them. The generator gives 42%, 17% and 1% there | It gets no harder after 1,400, and is easier than what we practise on | A second round past turn 1,400 |
| Restarting BlueStacks (turn 5,342) and only the game (5,364) kept the board and score, but changed the Next Row. The rows from there on fit a new pile, and not the old one | From 1,386 on, a restart throws the rest of the pile away and starts a new one | More restarts partway through a pile |
| At turns 1,968 (BlueStacks had been closed) and 3,041 (bot cut off mid-move) a pile starts exactly there | The game was restarted at 3,041 too, or the bot missed rows | `pause` events with `cut-off` |
| Other pauses came without a shift. Without a restart, a pause only means we left the event for something else in the game, and the Next Row stays (seen by the player) | Only a restart touches the Next Row and the pile | `pause` events with `restarted: nothing` |

**Caution:** where the piles start is fitted again in each stretch between disturbances. In short stretches that proves little,
in the long ones (up to 820 rows) every other start gives many misfits.

**If it holds:** the bot could count what is left in the pile and look ahead better, without a new model. After a restart
the count starts over, at once from 1,386 on and at the next scheduled pile before that.

**Next:** get more rounds to a high turn, on any account, without bells if possible.
