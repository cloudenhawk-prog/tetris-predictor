import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { freemem, totalmem } from "node:os";
import { join } from "node:path";
import type { Device } from "@/bot/device";
import { type Frame, encodePng } from "@/bot/frame";

/** One folder per problem, and `index.md` with a line for each, newest last. */
export const PROBLEMS_DIR = join("bot-logs", "problems");

export interface Problem {
  /** Short and fixed, to find the same problem again: "left-board", "restart-failed". */
  kind: string;
  reason: string;
  instance: string;
  /** Screenshot the problem was seen on. */
  frame?: Frame;
  /** Boards, settings, score and so on: a heading and its text. */
  context: Record<string, string>;
  logLines: string[];
  error?: unknown;
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

/**
 * Writes down everything needed to find out later what went wrong: the screen, the
 * screenshots before it, what was tapped, the game's state and the log. Never throws: a
 * report that fails must not stop the game. Returns the folder.
 */
export async function reportProblem(problem: Problem, device: Device, root = PROBLEMS_DIR): Promise<string | null> {
  try {
    const at = new Date();
    let folder = join(root, `${stamp()}-${problem.instance}-${problem.kind}`);
    for (let n = 2; existsSync(folder); n++) folder = join(root, `${stamp()}-${problem.instance}-${problem.kind}-${n}`);
    mkdirSync(folder, { recursive: true });
    const before = device.recentShots().filter((s) => s.frame !== problem.frame);
    const actions = [...device.actions];
    const seconds = (time: number) => `${((at.getTime() - time) / 1000).toFixed(1)} s before`;
    const shots: string[] = [];
    if (problem.frame) {
      writeFileSync(join(folder, "screen.png"), encodePng(problem.frame));
      shots.push("- screen.png: when it was noticed");
    }
    before.forEach(({ frame, at: time }, i) => {
      writeFileSync(join(folder, `before-${i + 1}.png`), encodePng(frame));
      shots.push(`- before-${i + 1}.png: ${seconds(time)}`);
    });
    const { error } = problem;
    const write = (phone: string) =>
      writeFileSync(
        join(folder, "report.md"),
        [
          `# ${problem.kind}: ${problem.reason}`,
          "",
          `${at.toLocaleString()}, ${problem.instance} (${device.serial}). Free memory on the PC: ${(freemem() / 2 ** 30).toFixed(1)} of ${(totalmem() / 2 ** 30).toFixed(1)} GB.`,
          "",
          "## Screenshots",
          "",
          ...(shots.length ? shots : ["none"]),
          ...Object.entries(problem.context).flatMap(([title, text]) => ["", `## ${title}`, "", "```", text, "```"]),
          ...(error ? ["", "## Error", "", "```", error instanceof Error ? (error.stack ?? error.message) : String(error), "```"] : []),
          "",
          "## Last taps, drags and restarts",
          "",
          ...(actions.length ? actions.map((a) => `- ${seconds(a.at)}: ${a.what}`) : ["none"]),
          "",
          "## Android",
          "",
          "```",
          phone,
          "```",
          "",
          "## Log",
          "",
          "```",
          ...problem.logLines.slice(-80),
          "```",
          "",
        ].join("\n"),
      );
    // First without the phone's answer: asking can take long or fail when the instance hangs.
    write("(no answer)");
    const index = join(root, "index.md");
    if (!existsSync(index)) writeFileSync(index, "# Problems\n\nWritten by the bot (`src/bot/problems.ts`), newest last.\n\n");
    appendFileSync(index, `- ${at.toLocaleString()} ${problem.instance} **${problem.kind}**: ${problem.reason.split("\n")[0]} (${folder})\n`);
    write(await device.diagnostics());
    return folder;
  } catch {
    return null;
  }
}

/** Adds how it ended to a report and to the index. */
export function noteOutcome(folder: string | null, outcome: string, root = PROBLEMS_DIR): void {
  if (!folder) return;
  try {
    appendFileSync(join(folder, "report.md"), `\n## Outcome\n\n${new Date().toLocaleTimeString()}: ${outcome}\n`);
    appendFileSync(join(root, "index.md"), `  - ${outcome}\n`);
  } catch {
    // The log has it too.
  }
}
