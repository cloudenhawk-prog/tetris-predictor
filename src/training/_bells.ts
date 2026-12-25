import { appendFileSync, readFileSync } from "node:fs"; import os from "node:os";
import { HOLD, type Block, isRefillRequired, resolvePlayerMove, settle, splitBlock } from "@/domain/puzzle/engine";
import { DEFAULT_ROW_GENERATION as rows, generateRow } from "@/domain/puzzle/row-generator";
import { bestRescueSplit, searchMoves } from "@/application/puzzle/planning/move-search";
import { DEFAULT_SPLIT_POLICY, adviseSplit, searchSplits } from "@/application/puzzle/planning/split-search";
import { worthCheckingSplits } from "@/bot/decide"; import { refillUntilPlayable } from "@/training/game-simulation";
import { NeuralBoardValueModel } from "@/infrastructure/puzzle/value-network/neural-board-value-model";
os.setPriority(os.constants.priority.PRIORITY_LOW);
const [mode, seed0, count, rounds, secs, out, cost] = process.argv.slice(2) as string[]; const R = Number(rounds), CAP = 1300, VS = 26.9, W = 21.5;
const model = NeuralBoardValueModel.fromFile(JSON.parse(readFileSync("src/infrastructure/puzzle/value-network/weights.json", "utf8")));
const mul = (a: number) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const end = Date.now() + Number(secs) * 1000; const policy = { ...DEFAULT_SPLIT_POLICY, lowValue: W, splitCost: Number(cost ?? 5) };
for (let g = 0; g < Number(count); g++) {
  const seed = Number(seed0) + g, rng = mul(seed), pick = mul(seed ^ 0x5bd1e995); const t0 = Date.now();
  let { blocks, turn, lost } = refillUntilPlayable([], 0, rng, rows); const bells: number[] = [], early: number[] = []; let cut = false;
  while (!lost && turn < CAP) {
    if (Date.now() > end) { cut = true; break; }
    const inc = generateRow(rng, turn, rows); let splits = 0, done = false;
    while (!done) {
      if (isRefillRequired(blocks, false)) { const r = resolvePlayerMove(blocks, HOLD, inc, (i) => generateRow(rng, turn + 1 + i, rows)); blocks = r.blocks; lost = r.lost; turn += r.steps.length; break; }
      const s = Math.floor(pick() * 2 ** 32); let n = 0, ranking: any[] = [];
      for (const latest of searchMoves(blocks, inc, turn, model, s, { candidates: 6, depth: 3, rescueSplits: true })) { ranking = latest; if (n++ >= R || (ranking[0] && !ranking[0].result.lost && n === 1 && ranking[0].value >= VS)) break; }
      const best = ranking[0]; let split: Block | null = null;
      if (!best || best.result.lost) { split = splits < 3 && mode !== "none" ? bestRescueSplit(blocks, inc, turn, model, s)?.block ?? null : null; if (!split) { lost = true; turn++; break; } }
      else if (mode === "always" && splits < 3 && worthCheckingSplits(blocks, best, W)) { let k = 0, a: any = null; for (const l of searchSplits(blocks, inc, turn, model, s, { candidates: 6, depth: 3, splits: 4 })) { a = l; if (k++ >= R) break; } const adv = adviseSplit(a, policy); if (adv.kind === "preempt" && adv.option.block) { split = adv.option.block; early.push(turn); } }
      if (split) { bells.push(turn); splits++; blocks = settle(splitBlock(blocks, split.id)).blocks; continue; }
      const first = turn + 1; const r = resolvePlayerMove(blocks, best.move, inc, (i) => generateRow(rng, first + i, rows)); blocks = r.blocks; lost = r.lost; turn += r.steps.length; done = true;
    }
  }
  appendFileSync(out!, JSON.stringify({ mode, seed, turn, lost, cut, bells, early: early.length, ms: Date.now() - t0 }) + "\n"); if (cut) break;
}
