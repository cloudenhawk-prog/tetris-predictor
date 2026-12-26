import { type Block, type RowCell, legalMoves, playTurn, resolvePlayerMove } from "@/domain/puzzle/engine";
import { BombClock, GiftClock, RowHistory, type Rng, generateRow } from "@/domain/puzzle/row-generator";
import type { MovePlannerOptions } from "@/application/puzzle/planning/move-planner";
import { type Conditions, NO_CONDITIONS, type Prices } from "@/application/puzzle/planning/prices";
import { chooseThreeWay } from "@/application/puzzle/planning/three-way";
import type { NeuralBoardValueModel } from "@/infrastructure/puzzle/value-network/neural-board-value-model";
import { pickBest, refillUntilPlayable } from "@/training/game-simulation";
import { MAX_RESTARTS_PER_BOARD, randomPrices } from "@/training/priced-play";
import { type RealBoard, toBlocks } from "@/training/real-boards";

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
  /** Share of episodes that start on a board from a real game (`realBoards`). Taken before the others. */
  realStartChance?: number;
  realBoards?: RealBoard[];
  /**
   * Play with restarts and bells at prices that vary per episode (docs/model.md): each board is trained
   * towards the best of playing, restarting and using a bell. The model needs inputs for the prices.
   */
  priced?: boolean;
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
  /** New Next Rows drawn, and Little Bells used. */
  restarts: number;
  bells: number;
  /** `count ×` the network's input size: encoded decision-point boards. */
  inputs: Float32Array;
  /** TD targets, scaled to the network's output range. */
  targets: Float32Array;
  episodes: EpisodeStats[];
}

/** Share of priced episodes in which the model knows when the next dog comes. */
const DOG_KNOWN = 0.8;

interface Episode {
  prices: Prices;
  dogKnown: boolean;
  /** The turn being decided: what the model knows, whether its row has a dog, and the restarts so far. */
  decision: { conditions: Conditions; bombDue: boolean; restarts: number } | null;
  /** When this game's bombs come. */
  bombs: BombClock;
  /** The rows it pushed lately. */
  history: RowHistory;
  gifts: GiftClock;
  blocks: Block[];
  turn: number;
  startTurn: number;
  cleared: number;
}

/**
 * Generates TD(0) training targets by self-play. At every decision point the
 * previous decision point's board gets the target
 *   max over moves [ discounted rewards + γ^k · V(next decision point) ]
 * (with prices also over a restart and a bell, see `chooseThreeWay`),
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
    const inputSize = this.model.network.inputSize;
    const inputs = new Float32Array(count * inputSize);
    const targets = new Float32Array(count);
    const rows = this.config.planner.rowGeneration;
    const lateTurn = rows.schedule.rampEndTurn;
    let lateDecisions = 0;
    let restarts = 0;
    let bells = 0;

    for (let n = 0; n < count; ) {
      const episode = (this.episode ??= this.startEpisode());
      const decision = (episode.decision ??= this.startDecision(episode));
      this.model.conditions = decision.conditions;
      this.model.history = episode.history;
      const incoming: RowCell[] = generateRow(this.rng, episode.turn, rows, decision.bombDue, episode.history);
      const seed = Math.floor(this.rng() * 2 ** 32);
      // Planning (and so the target) can't see bombs in the incoming row.
      const choice = chooseThreeWay(episode.blocks, incoming, episode.turn, this.model, episode.prices, seed, this.config.planner, (moves) => pickBest(moves, this.rng));
      if (!choice) {
        this.endEpisode(episode, false);
        continue;
      }

      this.model.encode(episode.blocks, episode.turn, inputs.subarray(n * inputSize, (n + 1) * inputSize));
      targets[n] = choice.value / this.model.scale;
      n++;
      if (episode.turn >= lateTurn) lateDecisions++;

      // The same board again with another row, which is another sample of what it's worth.
      if (choice.kind === "restart" && decision.restarts < MAX_RESTARTS_PER_BOARD) {
        decision.restarts++;
        restarts++;
        continue;
      }
      episode.decision = null;
      const explore = choice.kind === "play" && this.rng() < epsilon;
      const chosen = (explore ? choice.planned[Math.floor(this.rng() * choice.planned.length)] : undefined) ?? choice.best;
      if (choice.kind === "bell") {
        bells++;
        episode.blocks = choice.board;
      }
      // The real row reveals its bombs once pushed, and real refill rows follow this game's bombs.
      const firstRefill = episode.turn + 1;
      const pushed = episode.gifts.mark(episode.turn, incoming);
      episode.history.push(episode.turn, pushed);
      const result =
        chosen.result.steps.length > 1 || pushed.some((cell) => cell.bomb || cell.gift)
          ? resolvePlayerMove(episode.blocks, chosen.move, pushed, (i) =>
              episode.gifts.mark(firstRefill + i, episode.history.push(firstRefill + i, generateRow(this.rng, firstRefill + i, rows, episode.bombs.isDue(firstRefill + i), episode.history))),
            )
          : chosen.result;
      episode.blocks = result.blocks;
      episode.turn += result.steps.length;
      episode.cleared += result.cleared;
      if (result.lost) this.endEpisode(episode, true);
      else if (episode.turn - episode.startTurn >= this.config.maxEpisodeTurns) this.endEpisode(episode, false);
    }

    return { inputs, targets, episodes: this.finished.splice(0), lateDecisions, restarts, bells };
  }

  private startDecision(episode: Episode): NonNullable<Episode["decision"]> {
    const conditions = this.config.priced
      ? { ...episode.prices, nextDog: episode.dogKnown ? episode.bombs.nextTurn : null }
      : NO_CONDITIONS;
    // Asked once a turn: asking moves the clock on, and a restart must not lose the dog.
    return { conditions, bombDue: episode.bombs.isDue(episode.turn), restarts: 0 };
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
    const player = {
      prices: this.config.priced ? randomPrices(this.rng) : { restart: null, bell: null },
      dogKnown: this.rng() < DOG_KNOWN,
      decision: null,
      cleared: 0,
    };
    const { realBoards = [], realStartChance = 0 } = this.config;
    if (realBoards.length && this.rng() < realStartChance) {
      const board = realBoards[Math.floor(this.rng() * realBoards.length)]!;
      const gifts = new GiftClock(this.rng, board.turn);
      return { ...player, bombs: new BombClock(this.rng, rows, board.turn), history: new RowHistory(rows), gifts, blocks: gifts.markBoard(toBlocks(board)), turn: board.turn, startTurn: board.turn };
    }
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
      const history = new RowHistory(rows);
      let { blocks, turn, lost } = refillUntilPlayable([], startTurn, this.rng, rows, bombs, history);
      if (randomStart) {
        const extraRows = Math.floor(this.rng() * (this.config.maxRandomStartRows + 1));
        for (let i = 0; i < extraRows && !lost; i++) {
          const moves = legalMoves(blocks);
          const move = moves[Math.floor(this.rng() * moves.length)];
          if (!move) break;
          const result = playTurn(blocks, move, history.push(turn, generateRow(this.rng, turn, rows, bombs.isDue(turn), history)));
          blocks = result.blocks;
          lost = result.lost;
          turn++;
          if (!lost) ({ blocks, turn, lost } = refillUntilPlayable(blocks, turn, this.rng, rows, bombs, history));
        }
      }
      const gifts = new GiftClock(this.rng, turn);
      if (!lost) return { ...player, bombs, history, gifts, blocks: turn > 50 ? gifts.markBoard(blocks) : blocks, turn, startTurn: turn };
    }
  }
}
