import { describe, expect, test } from "vitest";
import { DRAG_TRIES, dragPatiently } from "@/bot/drag";

/** A game that shows the move after the `answersAt`-th look. */
const game = (answersAt: number, interrupted = false) => {
  const seen = { drags: 0, looks: 0 };
  const run = dragPatiently(
    {
      drag: async () => void seen.drags++,
      hasChanged: async () => {
        await new Promise((done) => setTimeout(done, 10));
        return ++seen.looks >= answersAt;
      },
      interrupted: () => interrupted,
      log: () => {},
    },
    100,
  );
  return { seen, run };
};

describe("dragging with lag", () => {
  test("waits for a late answer without dragging again", async () => {
    const { seen, run } = game(3);
    expect(await run).toBe("moved");
    expect(seen.drags).toBe(1);
  });

  test("repeats the same move, then says it's stuck", async () => {
    const { seen, run } = game(Infinity);
    expect(await run).toBe("stuck");
    expect(seen.drags).toBe(DRAG_TRIES);
  });

  test("doesn't drag again once asked to pause", async () => {
    const { seen, run } = game(Infinity, true);
    expect(await run).toBe("interrupted");
    expect(seen.drags).toBe(1);
  });
});
