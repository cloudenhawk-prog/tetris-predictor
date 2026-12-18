import { describe, expect, it } from "vitest";
import { DEFAULT_THRESHOLDS, thresholdsFor } from "@/bot/safety";
import { dangerLevel } from "@/bot/strength";

const DIR = "src/infrastructure/puzzle/value-network/";

describe("safety thresholds", () => {
  it("are calibrated per model, the first model keeping the defaults", () => {
    expect(thresholdsFor(`${DIR}weights-before-real-rows.json`)).toEqual({ thresholds: DEFAULT_THRESHOLDS, calibrated: true });
    const newer = thresholdsFor(`${DIR}weights-after-real-rows.json`);
    expect(newer.calibrated).toBe(true);
    expect(newer.thresholds.watch).toBeLessThan(DEFAULT_THRESHOLDS.watch);
  });

  it("fall back to the defaults for an unknown model", () => {
    expect(thresholdsFor("package.json")).toEqual({ thresholds: DEFAULT_THRESHOLDS, calibrated: false });
  });

  it("scale the danger level to the model", () => {
    const t = { verySafe: 26.9, watch: 21.5, danger: 14.2 };
    expect(dangerLevel(30, 0, t)).toBe(0);
    expect(dangerLevel(20, 0, t)).toBe(1);
    expect(dangerLevel(24.2, 0, t)).toBeCloseTo(0.5, 1);
  });
});
