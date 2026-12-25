import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Device } from "@/bot/device";

/**
 * Closing and starting one BlueStacks instance, for when it hangs or its game keeps crashing.
 * The way to do it comes from bluestacks-manager (`bsm/device.py`).
 */
const run = promisify(execFile);
export const PLAYER = "C:\\Program Files\\BlueStacks_nxt\\HD-Player.exe";
const quote = (text: string) => `'${text.replace(/'/g, "''")}'`;

const powershell = async (command: string) =>
  (await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true, timeout: 30_000 })).stdout.trim();

/** Closes only the window with exactly this instance's name: other instances keep running. */
export const closeCommand = (name: string) =>
  `Get-Process HD-Player -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq ${quote(name)} } | Stop-Process -Force`;

/** Started through Windows itself (WMI), so that BlueStacks isn't closed along with the bot. */
export const startCommand = (id: string) =>
  `(Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=${quote(`"${PLAYER}" --instance ${id}`)}}).ReturnValue`;

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Restarts the instance and returns once Android answers. Throws when it doesn't in time. */
export async function restartInstance(instance: { id: string; name: string }, device: Device, log: (msg: string) => void, timeoutMs = 240_000): Promise<void> {
  log(`Restarting the BlueStacks instance ${instance.name}`);
  await powershell(closeCommand(instance.name));
  // Started again too soon, BlueStacks fails to launch.
  await sleep(10_000);
  const result = await powershell(startCommand(instance.id));
  if (result !== "0") throw new Error(`Windows couldn't start BlueStacks (${result || "no answer"}).`);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(3000);
    if (await device.isBooted()) {
      // The home screen takes a moment after Android says it's ready.
      await sleep(10_000);
      log(`${instance.name} is running again`);
      return;
    }
  }
  throw new Error(`${instance.name} didn't start within ${timeoutMs / 1000} s.`);
}
