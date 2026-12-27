import { describe, expect, test } from "vitest";
import { type Block, ROWS, reserveIds } from "@/domain/puzzle/engine";
import { DEFAULT_RETURN_CONFIG } from "@/application/puzzle/planning/return-model";
import { PRICED_INPUT_SIZE } from "@/infrastructure/puzzle/value-network/board-encoder";
import { NeuralBoardValueModel } from "@/infrastructure/puzzle/value-network/neural-board-value-model";
import { DEFAULT_PLANNER_OPTIONS } from "@/application/puzzle/planning/move-planner";
import { chanceAfter, decideLostBoard } from "@/bot/lost-board";
import { decideThreeWay, nextDogTurn, pricesNow } from "@/bot/three-way";

reserveIds(1000);
const B = ROWS - 1;
/** A model with prices that finds every board worth `value`. */
const always = (value: number) => {
  const model = NeuralBoardValueModel.create([2], () => 0.5, { ...DEFAULT_RETURN_CONFIG, lossPrice: 400 }, undefined, PRICED_INPUT_SIZE);
  model.evaluate = () => value;
  return model;
};
const options = { thinkMs: 0, seed: 1 };
const low: Block[] = [{ id: 1, row: B, col: 0, w: 2 }, { id: 2, row: B, col: 4, w: 3 }];
/** From decide.test.ts: every move tops out with `row`, a split saves it, and so do some other rows. */
const doomed: Block[] = [
  [9, 0, 3], [9, 4, 1], [9, 5, 3], [8, 0, 4], [8, 5, 1], [8, 7, 1], [7, 3, 1], [7, 0, 2], [7, 2, 1],
  [7, 4, 3], [6, 0, 3], [6, 5, 3], [6, 4, 1], [5, 1, 3], [5, 6, 1], [5, 7, 1], [4, 2, 3], [4, 5, 3],
  [3, 0, 3], [3, 3, 1], [3, 5, 2], [2, 1, 3], [2, 4, 4], [1, 0, 4], [1, 4, 2], [1, 6, 1],
].map(([row, col, w], i) => ({ id: 200 + i, row: row!, col: col!, w: w! }));
const row = [{ id: 300, col: 1, w: 2 }, { id: 301, col: 4, w: 3 }, { id: 302, col: 7, w: 1 }];
const decide = (value: number, restart: number | null, bell: number | null, tried = 0) =>
  decideThreeWay(doomed, [row], 300, always(value), { restart, bell, nextDog: null }, tried, options);

describe("playing with a model that knows the prices", () => {
  test("plays an ordinary board, whatever may be spent", () => {
    const decision = decideThreeWay(low, [[{ id: 10, col: 2, w: 2 }]], 0, always(30), { restart: 13, bell: 130, nextDog: 21 }, 0, options);
    expect(decision.kind).toBe("move");
  });

  test("on a lost board restarts when it may, else uses a bell, else it's lost", () => {
    expect(decide(30, 13, 130).kind).toBe("restart");
    const split = decide(30, null, 130);
    expect(split).toMatchObject({ kind: "split", block: { w: expect.any(Number) } });
    expect(decide(30, null, null).kind).toBe("lost");
  });

  test("never gives up while a new row or a bell can help, even if the model would", () => {
    expect(decide(-395, 13, 130)).toMatchObject({ kind: "restart", why: expect.stringContaining("a new row helps") });
    expect(decide(-395, null, 130)).toMatchObject({ kind: "split", why: expect.stringContaining("no restarts") });
  });

  test("on a lost board weighs the restarts it should take against a bell, without a fixed cap", () => {
    const lost = (restart: number | null, bell: number | null, tried = 0) =>
      decideLostBoard(doomed, row, 300, always(30), { restart, bell }, tried, 1, { ...DEFAULT_PLANNER_OPTIONS, returnConfig: { ...DEFAULT_RETURN_CONFIG, lossPrice: 400 } });
    expect(lost(13, 130).kind).toBe("restart");
    // Dearer restarts, or many that didn't help: now the bell is cheaper.
    expect(lost(600, 130).kind).toBe("bell");
    expect(lost(13, 130, 2000).kind).toBe("bell");
    // Without a bell it goes on much longer, but not forever.
    expect(lost(13, null, 200).kind).toBe("restart");
    expect(lost(13, null, 100_000).kind).toBe("lost");
    expect(chanceAfter(0.1, 0)).toBeCloseTo(0.1);
    expect(chanceAfter(0.1, 50)).toBeCloseTo(0.05);
  });

  test("never restarts a board that no row can save", () => {
    // Ten full rows with one gap each that nothing falls into.
    const hopeless: Block[] = Array.from({ length: ROWS }, (_, r) => [{ id: 500 + 2 * r, row: r, col: 0, w: 4 }, { id: 501 + 2 * r, row: r, col: 4, w: 3 }]).flat();
    expect(decideThreeWay(hopeless, [row], 300, always(30), { restart: 13, bell: null, nextDog: null }, 0, options).kind).toBe("lost");
  });

  test("takes its prices from the settings", () => {
    expect(pricesNow({ restarts: true, bells: true, bellWorth: 10 })).toEqual({ restart: 13, bell: 130 });
    expect(pricesNow({ restarts: true, bells: true, bellWorth: 10, restartPrice: 26 })).toEqual({ restart: 26, bell: 130 });
    expect(pricesNow({ restarts: false, bells: false, bellWorth: 10 })).toEqual({ restart: null, bell: null });
    expect(pricesNow({ restarts: true, bells: true, bellWorth: 0 })).toEqual({ restart: null, bell: 130 });
  });

  test("counts to the next dog from the last one seen", () => {
    const turns = [{ turn: 21, nextRow: [[0, 2, 1]] as [number, number, number][] }, { turn: 22, nextRow: [[0, 2, 0]] as [number, number, number][] }];
    expect(nextDogTurn(turns, 30)).toBe(21);
    expect(nextDogTurn(turns, 300)).toBeNull();
    expect(nextDogTurn([], 5)).toBe(21);
    expect(nextDogTurn([], 100)).toBeNull();
  });
});
