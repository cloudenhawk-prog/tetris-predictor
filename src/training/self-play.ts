import { type Block, legalMoves, playTurn, resolvePlayerMove } from "@/domain/puzzle/engine";
import { BombClock, type Rng, generateRow } from "@/domain/puzzle/row-generator";
import { type MovePlannerOptions, planMoves } from "@/application/puzzle/planning/move-planner";
import type { NeuralBoardValueModel } from "@/infrastructure/puzzle/value-network/neural-board-value-model";
import { BOARD_INPUT_SIZE } from "@/infrastructure/puzzle/value-network/board-encoder";
import { pickBest, refillUntilPlayable } from "@/training/game-simulation";

export interface SelfPlayConfig {
  planner: MovePlannerOptions;
  /** Episodes are truncated (not terminated) here; values still bootstrap. */
  maxEpisodeTurns: number;
  /**
   * Share of episodes that start mid-game: a random turn (for difficulty
   * coverage) and a few rows pushed with random moves, so the network sees
   * crowded, messy boards early in training.
   */
  randomStartChance: number;
  maxStartTurn: number;
  maxRandomStartRows: number;
  /**
   * Share of episodes that start in the late game, at a random turn in `lateStartTurns`
   * (full difficulty), where the real game is mostly played. Taken before `randomStartChance`.
   */
  lateStartChance?: number;
  lateStartTurns?: [number, number];
  /**
   * Restarts for a new Next Row (same board), decided at every decision point: when the average
   * best value over `restartRows` random rows, minus `restartCost`, beats the best value with the
   * row coming, the episode restarts (at most `maxRestartsPerBoard` times on one board), and the
   * board is trained towards that better value. Off when undefined. Only boards whose best value
   * is below `restartCheckBelow` (or lost) are checked, to save time.
   */
  restartCost?: number;
  restartRows?: number;
  maxRestartsPerBoard?: number;
  restartCheckBelow?: number;
}

export interface EpisodeStats {
  startTurn: number;
  turns: number;
  cleared: number;
  lost: boolean;
}

export interface GeneratedBatch {
  /** Decision points at full difficulty (from the end of the ramp). */
  lateDecisions: number;
  /** New Next Rows drawn on boards that no move survived. */
  restarts: number;
  /** `count × BOARD_INPUT_SIZE` encoded decision-point boards. */
  inputs: Float32Array;
  /** TD targets, scaled to the network's output range. */
  targets: Float32Array;
  episodes: EpisodeStats[];
}

interface Episode {
  /** When this game's bombs come. */
  bombs: BombClock;
  blocks: Block[];
  turn: number;
  startTurn: number;
  cleared: number;
}

/**
 * Generates TD(0) training targets by self-play. At every decision point the
 * previous decision point's board gets the target
 *   max over moves [ discounted rewards + γ^k · V(next decision point) ],
 * i.e. value iteration on afterstates with sampled incoming rows.
 */
export class SelfPlayGenerator {
  private episode: Episode | null = null;
  private readonly finished: EpisodeStats[] = [];

  constructor(
    private readonly model: NeuralBoardValueModel,
    private readonly config: SelfPlayConfig,
    private readonly rng: Rng,
  ) {}

  generate(count: number, epsilon: number): GeneratedBatch {
    const inputs = new Float32Array(count * BOARD_INPUT_SIZE);
    const targets = new Float32Array(count);
    const rows = this.config.planner.rowGeneration;
    const lateTurn = rows.schedule.rampEndTurn;
    let lateDecisions = 0;
    let restarts = 0;

    for (let n = 0; n < count; ) {
      const episode = (this.episode ??= this.startEpisode());
      // Asked once a turn: asking moves the clock on, and a restart must not lose the dog.
      const bombDue = episode.bombs.isDue(episode.turn);
      let incoming = generateRow(this.rng, episode.turn, rows, bombDue);
      let seed = Math.floor(this.rng() * 2 ** 32);
      // Planning (and so the target) can't see bombs in the incoming row.
      let planned = planMoves(episode.blocks, incoming, episode.turn, this.model, seed, this.config.planner);
      let best = pickBest(planned, this.rng);
      // The board's value counts on the restart rule: a new row on the same board, when that's better.
      let target = best?.value ?? 0;
      const cost = this.config.restartCost;
      for (let tried = 0; best && cost !== undefined && tried < (this.config.maxRestartsPerBoard ?? 8); tried++) {
        if (!best.result.lost && best.value >= (this.config.restartCheckBelow ?? Infinity)) break;
        const others = Array.from({ length: this.config.restartRows ?? 4 }, () => {
          const row = generateRow(this.rng, episode.turn, rows, bombDue);
          const rowSeed = Math.floor(this.rng() * 2 ** 32);
          const options = planMoves(episode.blocks, row, episode.turn, this.model, rowSeed, this.config.planner);
          return { row, options, best: pickBest(options, this.rng) };
        });
        const restartValue = others.reduce((a, o) => a + (o.best?.value ?? 0), 0) / others.length - cost;
        if (restartValue <= best.value) break;
        if (tried === 0) target = restartValue;
        restarts++;
        const [next] = others;
        incoming = next!.row;
        planned = next!.options;
        best = next!.best;
      }
      if (!best) {
        this.endEpisode(episode, false);
        continue;
      }

      this.model.encode(episode.blocks, episode.turn, inputs.subarray(n * BOARD_INPUT_SIZE, (n + 1) * BOARD_INPUT_SIZE));
      targets[n] = target / this.model.scale;
      n++;
      if (episode.turn >= lateTurn) lateDecisions++;

      const chosen = this.rng() < epsilon ? planned[Math.floor(this.rng() * planned.length)] ?? best : best;
      // The real row reveals its bombs once pushed, and real refill rows follow this game's bombs.
      const firstRefill = episode.turn + 1;
      const result =
        chosen.result.steps.length > 1 || incoming.some((cell) => cell.bomb)
          ? resolvePlayerMove(episode.blocks, chosen.move, incoming, (i) =>
              generateRow(this.rng, firstRefill + i, rows, episode.bombs.isDue(firstRefill + i)),
            )
          : chosen.result;
      episode.blocks = result.blocks;
      episode.turn += result.steps.length;
      episode.cleared += result.cleared;
      if (result.lost) this.endEpisode(episode, true);
      else if (episode.turn - episode.startTurn >= this.config.maxEpisodeTurns) this.endEpisode(episode, false);
    }

    return { inputs, targets, episodes: this.finished.splice(0), lateDecisions, restarts };
  }

  private endEpisode(episode: Episode, lost: boolean): void {
    this.finished.push({
      startTurn: episode.startTurn,
      turns: episode.turn - episode.startTurn,
      cleared: episode.cleared,
      lost,
    });
    this.episode = null;
  }

  private startEpisode(): Episode {
    const rows = this.config.planner.rowGeneration;
    for (;;) {
      const [lateFrom, lateTo] = this.config.lateStartTurns ?? [0, 0];
      const lateStart = this.rng() < (this.config.lateStartChance ?? 0);
      const randomStart = lateStart || this.rng() < this.config.randomStartChance;
      const startTurn = lateStart
        ? lateFrom + Math.floor(this.rng() * (lateTo - lateFrom))
        : randomStart
          ? Math.floor(this.rng() * this.config.maxStartTurn)
          : 0;
      const bombs = new BombClock(this.rng, rows, startTurn);
      let { blocks, turn, lost } = refillUntilPlayable([], startTurn, this.rng, rows, bombs);
      if (randomStart) {
        const extraRows = Math.floor(this.rng() * (this.config.maxRandomStartRows + 1));
        for (let i = 0; i < extraRows && !lost; i++) {
          const moves = legalMoves(blocks);
          const move = moves[Math.floor(this.rng() * moves.length)];
          if (!move) break;
          const result = playTurn(blocks, move, generateRow(this.rng, turn, rows, bombs.isDue(turn)));
          blocks = result.blocks;
          lost = result.lost;
          turn++;
          if (!lost) ({ blocks, turn, lost } = refillUntilPlayable(blocks, turn, this.rng, rows, bombs));
        }
      }
      if (!lost) return { bombs, blocks, turn, startTurn: turn, cleared: 0 };
    }
  }
}
