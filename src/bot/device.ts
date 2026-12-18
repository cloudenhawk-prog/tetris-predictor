import { execFile } from "node:child_process";
import { promisify } from "node:util";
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
    // Raw RGBA is about as fast to transfer as PNG and needs no decoding.
    return decodeRawScreencap(await this.exec(["-s", this.serial, "exec-out", "screencap"]));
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
