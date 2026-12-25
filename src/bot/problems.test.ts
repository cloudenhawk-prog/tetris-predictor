import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Device } from "@/bot/device";
import type { Frame } from "@/bot/frame";
import { noteOutcome, reportProblem } from "@/bot/problems";

const frame = (): Frame => ({ width: 2, height: 2, data: new Uint8Array(16).fill(200) });
let root: string;
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), "problems-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("reportProblem", () => {
  const screen = frame();
  const device = {
    serial: "test",
    actions: [{ at: Date.now(), what: "tap 1,2" }],
    recentShots: () => [{ at: Date.now() - 3000, frame: frame() }, { at: Date.now(), frame: screen }],
    diagnostics: async () => "In front: launcher",
  } as unknown as Device;

  it("saves the screens, the context and the log, and how it ended", async () => {
    const problem = { kind: "game-crashed", reason: "It closed", instance: "Beta", frame: screen, context: { Game: "turn 5" }, logLines: ["a line"], error: new Error("boom") };
    const folder = (await reportProblem(problem, device, root))!;
    expect(existsSync(join(folder, "screen.png"))).toBe(true);
    expect(existsSync(join(folder, "before-1.png"))).toBe(true);
    expect(existsSync(join(folder, "before-2.png"))).toBe(false);
    noteOutcome(folder, "recovered", root);
    const text = readFileSync(join(folder, "report.md"), "utf8");
    for (const part of ["turn 5", "tap 1,2", "In front: launcher", "a line", "boom", "recovered"]) expect(text).toContain(part);
    const index = readFileSync(join(root, "index.md"), "utf8");
    expect(index).toContain("game-crashed");
    expect(index).toContain("  - recovered");
  });

  it("never throws", async () => {
    const problem = { kind: "x", reason: "y", instance: "Beta", context: {}, logLines: [] };
    expect(await reportProblem(problem, {} as Device, root)).toBeNull();
  });
});
