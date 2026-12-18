import { type Block, type Move, type RowCell, applyMove, pushUp, settleWithPhases } from "@/domain/puzzle/engine";

/** A block in a preview frame: [row, col, width, bomb, id]. Ids carry over between frames. */
export type FrameBlock = [row: number, col: number, w: number, bomb: 0 | 1, id: number];

export interface PreviewFrame {
  blocks: FrameBlock[];
  /** Blocks flashing before they are removed (a clear or a bomb blast). */
  clearing?: number[];
}

const toFrame = (blocks: Block[], clearing?: number[]): PreviewFrame => ({
  blocks: blocks.map((b) => [b.row, b.col, b.w, b.bomb ? 1 : 0, b.id]),
  ...(clearing?.length ? { clearing } : {}),
});

/**
 * The engine's step-by-step play of one move, for the panel to animate: the slide,
 * gravity and clears, the Next Row pushed in, then gravity and clears again. Bombs in
 * the Next Row are unknown here, so the real board read afterwards can differ.
 */
export function previewFrames(blocks: Block[], move: Move, incoming: RowCell[]): PreviewFrame[] {
  const frames: PreviewFrame[] = [toFrame(blocks)];
  const settleInto = (board: Block[]) => {
    const { blocks: settled, phases } = settleWithPhases(board);
    for (const phase of phases) {
      if (phase.kind === "gravity") frames.push(toFrame(phase.blocks));
      else {
        frames.push(toFrame(phase.blocks, phase.removedIds));
        const removed = new Set(phase.removedIds);
        frames.push(toFrame(phase.blocks.filter((b) => !removed.has(b.id))));
      }
    }
    return settled;
  };
  const moved = applyMove(blocks, move);
  frames.push(toFrame(moved));
  const first = settleInto(moved);
  const pushed = pushUp(first, incoming).blocks;
  frames.push(toFrame(pushed));
  settleInto(pushed);
  return frames;
}
