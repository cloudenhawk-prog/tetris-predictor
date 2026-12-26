import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { type Block, ROWS } from "@/domain/puzzle/engine";
import { GiftClock, RowHistory, createRng, generateRow, rowsUntilDog } from "@/domain/puzzle/row-generator";
import { DEFAULT_PLANNER_OPTIONS, type MovePlannerOptions } from "@/application/puzzle/planning/move-planner";
import { searchMovesFor } from "@/application/puzzle/planning/move-search";
import { chooseThreeWay } from "@/application/puzzle/planning/three-way";
import { AWARE_INPUT_SIZE, BOARD_INPUT_SIZE, PRICED_INPUT_SIZE, encodeBoard } from "@/infrastructure/puzzle/value-network/board-encoder";
import { NeuralBoardValueModel, type ValueNetworkFile } from "@/infrastructure/puzzle/value-network/neural-board-value-model";
import { playPriced } from "@/training/priced-play";
import { loadRealBoards } from "@/training/real-boards";
import { SelfPlayGenerator } from "@/training/self-play";

const file = JSON.parse(readFileSync("src/infrastructure/puzzle/value-network/weights.json", "utf8")) as ValueNetworkFile;
const planner: MovePlannerOptions = { ...DEFAULT_PLANNER_OPTIONS, returnConfig: { ...DEFAULT_PLANNER_OPTIONS.returnConfig, lossPrice: 400, giftPrice: 40 } };
const older = NeuralBoardValueModel.fromFile(file);
const priced = () => new NeuralBoardValueModel(older.network.widenInput(AWARE_INPUT_SIZE), planner.returnConfig, older.schedule);

const block = (id: number, row: number, col: number, w: number): Block => ({ id, row, col, w });
/** Full to the top row, every row with one gap: any row that comes in loses unless something clears. */
const full: Block[] = Array.from({ length: ROWS }, (_, row) => [block(row * 2 + 1, row, row % 2, 3), block(row * 2 + 2, row, (row % 2) + 3, 4)]).flat();
const low: Block[] = [block(1, ROWS - 1, 0, 3), block(2, ROWS - 1, 4, 4), block(3, ROWS - 2, 0, 2)];
const row = [{ id: 900, col: 0, w: 3 }, { id: 901, col: 4, w: 4 }];
/** A model with one opinion about every board. */
const always = (value: number) => ({ evaluate: () => value });

describe("the three-way choice", () => {
  const choose = (blocks: Block[], value: number, restart: number | null, bell: number | null) =>
    chooseThreeWay(blocks, row, 300, always(value), { restart, bell }, 1, planner)!;

  test("plays when the row is fine, whatever the prices", () => {
    expect(choose(low, 30, 13, 130).kind).toBe("play");
  });

  test("on a lost board restarts when a new row is worth it, else accepts what's left", () => {
    expect(choose(full, 30, 13, 130)).toMatchObject({ kind: "restart", value: 17 });
    expect(choose(full, 30, null, null)).toMatchObject({ kind: "play", value: -400 });
    expect(choose(full, -390, 13, null)).toMatchObject({ kind: "play", value: -400 });
  });
});

describe("a model with prices", () => {
  test("starts out valuing boards exactly as the model it continues from", () => {
    const model = priced();
    model.conditions = { restart: 13, bell: 130, nextDog: 310 };
    expect(model.evaluate(low, 300)).toBeCloseTo(older.evaluate(low, 300), 4);
  });

  test("sees the mix of widths, the next dog and the prices", () => {
    const out = encodeBoard(low, 300, older.schedule, new Float32Array(PRICED_INPUT_SIZE), { restart: 13, bell: null, nextDog: 306 });
    const seen = Array.from(out.subarray(BOARD_INPUT_SIZE)).map((v) => Math.round(v * 100) / 100);
    expect(seen).toEqual([0, 0.33, 0.33, 0.33, 1, 0.25, 1, 1, 0, 0]);
    expect([rowsUntilDog(306, 306), rowsUntilDog(306, 307), rowsUntilDog(306, 330)]).toEqual([0, 23, 0]);
  });

  test("sees the stretch ahead, the balance of the last rows and the gifts", () => {
    const history = new RowHistory();
    for (let i = 0; i < 4; i++) history.push(560 + i, row);
    const withGift = low.map((b) => (b.id === 3 ? { ...b, gift: true } : b));
    const seen = Array.from(encodeBoard(withGift, 575, older.schedule, new Float32Array(AWARE_INPUT_SIZE), undefined, history).subarray(PRICED_INPUT_SIZE));
    expect(seen[0]).toBeLessThan(0.4); // now
    expect(seen[1]).toBeGreaterThan(0.5); // the hard stretch from 590
    expect(seen[3]).toBeGreaterThan(0.7); // far more big rows than normal
    expect(seen.slice(4)).toEqual([0.5, expect.closeTo(0.9, 5), 0.75]);
  });

  test("planning values boards with the coming row in the history, and leaves the model's as it was", () => {
    const model = priced();
    const history = new RowHistory();
    model.history = history;
    const seen: number[] = [];
    model.evaluate = () => (seen.push(model.history!.extraBig), 0);
    chooseThreeWay(low, row, 500, model, { restart: null, bell: null }, 1, planner);
    expect(new Set(seen).size).toBe(1);
    expect(seen[0]).toBeGreaterThan(0.5);
    searchMovesFor(3, low, row, 500, model, 1, { candidates: 3, depth: 3 }, planner);
    expect(model.history).toBe(history);
    expect(history.extraBig).toBe(0);
  });

  test("a gift left on a lost board costs its price, one broken before the row doesn't", () => {
    const lost = (blocks: Block[]) => chooseThreeWay(blocks, row, 300, always(0), { restart: null, bell: null }, 1, planner)!.value;
    expect(lost(full)).toBe(-400);
    expect(lost(full.map((b) => (b.id === 7 ? { ...b, gift: true } : b)))).toBe(-440);
  });

  test("gifts come about every 30 rows, on 1-wide blocks", () => {
    const rng = createRng(2);
    const clock = new GiftClock(rng);
    const turns: number[] = [];
    for (let t = 0; t < 1000; t++) {
      const gifts = clock.mark(t, generateRow(rng, t)).filter((c) => c.gift);
      if (gifts.length) turns.push(t);
      expect(gifts.every((c) => c.w === 1)).toBe(true);
    }
    expect(turns[0]).toBeGreaterThanOrEqual(28);
    expect(turns.length).toBeGreaterThanOrEqual(31);
    expect(turns.length).toBeLessThanOrEqual(32);
  });

  test("plays a round, with work that adds up", () => {
    const model = priced();
    const result = playPriced(model, planner, { seed: 3, board: loadRealBoards(true).find((b) => b.turn > 400)! }, { restart: 13, bell: 130 }, 30);
    expect(result.score).toBeCloseTo(result.turns - 13 * result.restarts - 130 * result.bells - (result.lost ? 400 : 0), 5);
  });

  test("looks ahead with the same three choices", () => {
    const model = priced();
    const conditions = { restart: 13, bell: 130, nextDog: 320 };
    model.conditions = conditions;
    const [best] = searchMovesFor(5, low, row, 300, model, 1, { candidates: 4, depth: 3, conditions }, planner);
    expect(best!.samples).toBeGreaterThan(0);
    expect(best!.losses).toBe(0);
  });
});

describe("self-play with prices", () => {
  test("restarts on lost boards, from real boards too, and targets stay between losing and forever", () => {
    const model = priced();
    const boards = loadRealBoards(false).filter((b) => b.turn > 300);
    expect(boards.length).toBeGreaterThan(1000);
    const generator = new SelfPlayGenerator(
      model,
      { planner, maxEpisodeTurns: 500, randomStartChance: 0.5, maxStartTurn: 300, maxRandomStartRows: 4, realStartChance: 1, realBoards: boards, priced: true },
      createRng(5),
    );
    const batch = generator.generate(1500, 0.05);
    expect(batch.restarts).toBeGreaterThan(0);
    expect(batch.inputs.length).toBe(1500 * AWARE_INPUT_SIZE);
    // Losing, with at most a gift or two left.
    expect(Math.min(...batch.targets) * model.scale).toBeGreaterThanOrEqual(-480.01);
    const giftsSeen = Array.from({ length: 1500 }, (_, i) => batch.inputs[(i + 1) * AWARE_INPUT_SIZE - 3]!).filter((v) => v > 0).length;
    expect(giftsSeen).toBeGreaterThan(75);
    expect(Math.max(...batch.targets)).toBeLessThan(1.2);
    expect(batch.lateDecisions).toBe(1500);
  });
});
