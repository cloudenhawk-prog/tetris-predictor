import { writeFileSync } from "node:fs";

const TRIES = 6;
const WAIT_MS = 100;

/**
 * Writes a file without ever stopping the game over it: Windows refuses while another program (Git, a
 * virus scanner) has the file open, usually for a moment. Tries for half a second, then gives up and
 * returns false; the files saved this way are written whole again soon after.
 */
export function saveFile(path: string, data: string | Uint8Array, write: typeof writeFileSync = writeFileSync): boolean {
  for (let tries = 1; ; tries++) {
    try {
      write(path, data);
      return true;
    } catch (error) {
      if (tries >= TRIES) {
        console.warn(`Couldn't save ${path}, going on without it (${error instanceof Error ? error.message : String(error)})`);
        return false;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, WAIT_MS);
    }
  }
}
