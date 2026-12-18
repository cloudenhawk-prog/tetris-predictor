import { Scissors } from "lucide-react";
import { netValue, troubleRisk, type SplitOption } from "@/application/puzzle/planning/split-search";
import { Button } from "@/components/ui/button";
import type { PuzzleWorkbench } from "../use-puzzle-workbench";

const pct = (value: number) => `${Math.round(value * 100)}%`;

export function SplitAnalysisResults({ workbench }: { workbench: PuzzleWorkbench }) {
  const { splitCheck, splitAt, canSplit } = workbench;
  const analysis = splitCheck?.analysis;
  if (!analysis) return null;

  const options: SplitOption[] = [analysis.baseline, ...analysis.splits]
    .sort((a, b) => netValue(b) - netValue(a));
  const bestValue = options[0] ? netValue(options[0]) : 0;

  return (
    <section className="mt-4" aria-label="Box Splitter analysis">
      <div className="mb-2 flex items-center justify-between text-[10px] text-muted-foreground">
        <span>BOX SPLITTER OPTIONS</span>
        <span className="font-mono">{options.length} paths</span>
      </div>
      <div className="space-y-2">
        {options.map((option, index) => {
          const block = option.block;
          const value = netValue(option);
          const gap = Math.round((bestValue - value) * 10) / 10;
          const label = block
            ? `Split ${block.w}-wide block · row ${block.row + 1}, column ${block.col + 1}`
            : "Keep current blocks";

          return (
            <div key={block?.id ?? "baseline"} className="move-entry">
              <div className="flex items-start gap-3 p-3">
                <span className="move-rank">{String(index + 1).padStart(2, "0")}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold leading-5">{label}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {option.samples > 0 ? `${option.samples} futures simulated` : "Network estimate"}
                    {option.samples > 0 ? ` · ${pct(troubleRisk(option))} trouble risk` : ""}
                    {option.cleared > 0 ? ` · clears ${option.cleared}` : ""}
                    {option.doomed ? " · no move survives next row" : ""}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-between px-3 pb-3">
                <span className={`font-mono text-[10px] ${option.doomed ? "text-destructive" : "text-primary"}`}>
                  {gap <= 0 ? "best value" : `−${gap} vs best`}
                </span>
                {block ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void splitAt(block.id, "manual")}
                    disabled={!canSplit || option.doomed}
                    className="h-7 text-[10px]"
                  >
                    <Scissors />Split this block
                  </Button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
