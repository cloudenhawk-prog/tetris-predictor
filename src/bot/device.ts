import { execFile, spawn } from "node:child_process";
import { closeSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzipSync } from "node:zlib";
import { type Frame, decodeRawScreencap } from "@/bot/frame";

const run = promisify(execFile);

/**
 * BlueStacks through its own ADB, like bluestacks-manager's `bsm/device.py`:
 * one-shot screenshot / tap / drag, no waiting or game logic here.
 */
export class Device {
  constructor(
    readonly adb: string,
    readonly serial: string,
  ) {}

  /** Runs one ADB command. A call that hangs is killed after 10 s and tried once more. */
  private async exec(args: string[]): Promise<Buffer> {
    for (let attempt = 1; ; attempt++) {
      try {
        const { stdout } = await run(this.adb, args, {
          encoding: "buffer",
          maxBuffer: 64 * 1024 * 1024,
          windowsHide: true,
          timeout: 10_000,
        });
        return stdout;
      } catch (error) {
        if (attempt >= 2) throw error;
      }
    }
  }

  async connect(): Promise<void> {
    await this.exec(["connect", this.serial]);
    const state = (await this.exec(["-s", this.serial, "get-state"])).toString().trim();
    if (state !== "device") throw new Error(`ADB device ${this.serial} is not ready (state: ${state || "none"})`);
  }

  async screenshot(): Promise<Frame> {
    // Copying the raw RGBA (8 MB) is the slow part: compressed it takes about a third less time.
    // A busy PC sometimes gives an empty or cut-off screenshot: try again before giving up.
    for (let tries = 1; ; tries++) {
      try {
        return decodeRawScreencap(gunzipSync(await this.exec(["-s", this.serial, "exec-out", "screencap | gzip -1"])));
      } catch (error) {
        if (tries >= 5) throw error;
        await new Promise((done) => setTimeout(done, 500 * tries));
        // The connection to the instance may have dropped.
        await this.connect().catch(() => {});
      }
    }
  }

  private shots = 0;
  /**
   * A screenshot that is taken and copied while this process is busy (the search blocks it):
   * ADB writes straight to a file. Falls back to a plain screenshot when that fails.
   */
  async screenshotMeanwhile(): Promise<Frame> {
    const path = join(tmpdir(), `ranch-bot-${process.pid}-${++this.shots}.gz`);
    try {
      const fd = openSync(path, "w");
      const child = spawn(this.adb, ["-s", this.serial, "exec-out", "screencap | gzip -1"], {
        stdio: ["ignore", fd, "ignore"],
        windowsHide: true,
        timeout: 30_000,
      });
      closeSync(fd);
      await new Promise<void>((done, fail) => {
        child.on("error", fail);
        child.on("close", (code) => (code === 0 ? done() : fail(new Error(`screencap failed (${code})`))));
      });
      return decodeRawScreencap(gunzipSync(readFileSync(path)));
    } catch {
      return this.screenshot();
    } finally {
      rmSync(path, { force: true });
    }
  }

  async stopApp(name: string): Promise<void> {
    await this.exec(["-s", this.serial, "shell", "am", "force-stop", name]);
  }

  async startApp(name: string): Promise<void> {
    await this.exec(["-s", this.serial, "shell", "monkey", "-p", name, "1"]);
  }

  async tap(x: number, y: number): Promise<void> {
    await this.exec(["-s", this.serial, "shell", "input", "tap", `${Math.round(x)}`, `${Math.round(y)}`]);
  }

  /** Press at (x1, y1), move to (x2, y2) over `ms`, release: a click-hold drag. */
  async drag(x1: number, y1: number, x2: number, y2: number, ms: number): Promise<void> {
    await this.exec([
      "-s",
      this.serial,
      "shell",
      "input",
      "swipe",
      ...[x1, y1, x2, y2].map((v) => `${Math.round(v)}`),
      `${ms}`,
    ]);
  }
}

export const BLUESTACKS_CONF = "C:\\ProgramData\\BlueStacks_nxt\\bluestacks.conf";

export interface BlueStacksInstance {
  /** Internal name, e.g. Pie64_3. */
  id: string;
  /** The name shown in the Multi-Instance Manager, e.g. "Wuwa". */
  name: string;
  adbPort: number;
}

/** The instances listed in BlueStacks' own config file (bluestacks.conf). */
export function parseBlueStacksConf(text: string): BlueStacksInstance[] {
  const byId = new Map<string, Partial<BlueStacksInstance>>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^bst\.instance\.([^.]+)\.(display_name|status\.adb_port)="(.*)"$/.exec(line.trim());
    if (!m) continue;
    const entry = byId.get(m[1]!) ?? { id: m[1]! };
    if (m[2] === "display_name") entry.name = m[3]!;
    else entry.adbPort = Number(m[3]);
    byId.set(m[1]!, entry);
  }
  return [...byId.values()]
    .filter((i): i is BlueStacksInstance => Boolean(i.id && i.adbPort))
    .map((i) => ({ ...i, name: i.name ?? i.id }));
}

/**
 * The ADB serial of an instance, by its display name or internal id (case-insensitive).
 * Throws with the list of instances when there is no such instance or the name is ambiguous.
 */
export function serialForInstance(instances: BlueStacksInstance[], wanted: string): string {
  const key = wanted.toLowerCase();
  const matches = instances.filter((i) => i.name.toLowerCase() === key || i.id.toLowerCase() === key);
  const list = instances.map((i) => `${i.name} (${i.id}, port ${i.adbPort})`).join(", ");
  if (matches.length !== 1) {
    throw new Error(`${matches.length ? "More than one" : "No"} BlueStacks instance named "${wanted}". Instances: ${list}`);
  }
  return `127.0.0.1:${matches[0]!.adbPort}`;
}
