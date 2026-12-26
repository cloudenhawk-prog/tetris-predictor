/**
 * Makes a move, patiently. With lag the game can take over half a minute to answer a drag and then still
 * make it, so the same move is kept: thinking again could choose another one while the first is on its way.
 */

/** How long a drag may take to show before it's tried again. */
export const DRAG_PATIENCE_MS = 20_000;
/** Drags of the same move before the game counts as stuck. */
export const DRAG_TRIES = 3;

export interface DragSteps {
  /** Makes the drag. */
  drag: () => Promise<void>;
  /** Whether the board looks different from before the drag (takes a screenshot). */
  hasChanged: () => Promise<boolean>;
  /** Whether the user asked to pause or stop. */
  interrupted: () => boolean;
  log: (text: string) => void;
}

/** `moved`, `stuck` when nothing moved after every try, or `interrupted`. */
export async function dragPatiently(
  { drag, hasChanged, interrupted, log }: DragSteps,
  patienceMs = DRAG_PATIENCE_MS,
): Promise<"moved" | "stuck" | "interrupted"> {
  for (let tries = 1; tries <= DRAG_TRIES; tries++) {
    await drag();
    const until = Date.now() + patienceMs;
    do {
      if (await hasChanged()) return "moved";
    } while (Date.now() < until);
    // A late move first: only then is it safe to pause.
    if (interrupted()) return "interrupted";
    if (tries < DRAG_TRIES) log(`Nothing moved ${Math.round(patienceMs / 1000)} s after the drag (lag?): trying the same move again`);
  }
  return "stuck";
}
