import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Block, RowCell } from "@/domain/puzzle/engine";
import { BotRecording, restartedBetween, revealBombs, unseenDog } from "@/bot/recording";
import type { RecordingSession } from "@/features/puzzle/recording/game-recording";

const block = (id: number, row: number, col: number, w: number, bomb = false): Block => ({ id, row, col, w, bomb });

describe("bot recording", () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

  it("takes bombs in the pushed row from the board read after the push", () => {
    const next: RowCell[] = [{ id: 10, col: 0, w: 2 }, { id: 11, col: 4, w: 1 }];
    const after = [block(1, 9, 0, 2), block(2, 9, 4, 1, true), block(3, 8, 4, 1, true)];
    expect(revealBombs(next, after)).toEqual([{ id: 10, col: 0, w: 2 }, { id: 11, col: 4, w: 1, bomb: true }]);
  });

  it("finds the dog that went off before it was seen (Recoil, turn 617)", () => {
    const parse = (rows: string[]): Block[] => rows.flatMap((line, i) => [...line.matchAll(/([a-z])\1*/g)].map((m) => block(10 * (i + 1) + m.index, 10 - rows.length + i, m.index, m[0].length)));
    const before = parse(["aaa.....", "bbbbccc.", "ddd..eee", "fffggg..", "hhhhi.jj", "kkkllll.", "..mmmnnn", "ooo.pppp", "q....rss"]);
    const after = parse(["aaa.....", "bbbbccc.", "ddd..eee", "fffggg..", "hhhhi.jj", "kkkllll.", "..mmmnnn", "....oooo", "ppp...qq"]);
    const mover = before.find((b) => b.row === 9 && b.col === 5)!;
    const next: RowCell[] = [{ id: 1, col: 0, w: 2 }, { id: 2, col: 2, w: 2 }, { id: 3, col: 5, w: 3 }];
    const move = { blockId: mover.id, delta: -1 };
    expect(unseenDog(before, move, next, after)?.map((c) => c.bomb === true)).toEqual([true, false, false]);
    expect(unseenDog(before, move, next, before)).toBeNull();
  });

  it("continues the paused real round, not a trial played after it on the same device", () => {
    const dir = mkdtempSync(join(tmpdir(), "bot-rec-"));
    dirs.push(dir);
    const save = (id: string, trialMode: boolean | null) =>
      writeFileSync(join(dir, `${id}.json`), JSON.stringify({ ...new BotRecording(dir, trialMode, 0, 0, undefined, "a").session, id }));
    save("8-real", false);
    save("9-trial", true);
    expect(BotRecording.resumeLatest(dir, 0, "a")?.path).toBe(join(dir, "8-real.json"));
    expect(BotRecording.resumeLatest(dir, 0, "a", true)?.path).toBe(join(dir, "9-trial.json"));
    expect(BotRecording.resumeLatest(dir, 0, "b")).toBeNull();
  });

  it("tells a restarted game from a restarted instance", () => {
    const run = { boot: "b1", pid: "10" };
    expect(restartedBetween(run, { ...run })).toBe("nothing");
    expect(restartedBetween(run, { boot: "b1", pid: "11" })).toBe("game");
    expect(restartedBetween(run, { boot: "b2", pid: "10" })).toBe("instance");
    expect(restartedBetween(run, null)).toBeNull();
    expect(restartedBetween(undefined, run)).toBeNull();
  });

  it("records a pause after a stop, and what changed when the bot was cut off", () => {
    const dir = mkdtempSync(join(tmpdir(), "bot-rec-"));
    dirs.push(dir);
    const run = { boot: "b1", pid: "10" };
    const board = [block(1, 9, 0, 4), block(2, 9, 4, 3), block(3, 8, 0, 1)];
    const after = [block(1, 8, 0, 4), block(2, 8, 4, 3), block(3, 7, 1, 1)];
    const upcoming: RowCell[] = [{ id: 20, col: 1, w: 3 }, { id: 21, col: 4, w: 4 }];
    const rec = new BotRecording(dir, false, 0, 0, undefined, "a");
    rec.noteRun(run);
    rec.addTurn({ turn: 0, board, block: board[2]!, move: { blockId: 3, delta: 1 }, next: [{ id: 10, col: 0, w: 4 }], boardAfter: after, refillPushes: 0, scoreAfter: 0, upcoming });
    rec.stop("stopped (panel)");

    const second = BotRecording.resumeLatest(dir, 0, "a")!;
    expect(second.brokeOff?.after).toBe("stop");
    expect(second.addPause({ turn: 1, ...second.brokeOff!, since: Date.now() - 5000, run, board: after, next: upcoming })).toMatchObject({ after: "stop", restarted: "nothing", boardChanged: false, nextRowChanged: false });

    const third = BotRecording.resumeLatest(dir, 0, "a")!;
    expect(third.brokeOff?.after).toBe("cut-off");
    const pause = third.addPause({ turn: 1, ...third.brokeOff!, run: { boot: "b2", pid: "7" }, board, next: [{ id: 1, col: 0, w: 2 }] });
    expect(pause).toMatchObject({ after: "cut-off", restarted: "instance", boardChanged: true, nextRowChanged: true });
    const saved = JSON.parse(readFileSync(third.path, "utf8")) as RecordingSession;
    expect(saved.gameRun).toEqual({ boot: "b2", pid: "7" });
    expect(saved.events.filter((e) => e.type === "pause")).toHaveLength(2);
    expect(third.addPause({ turn: 1, since: Date.now(), after: "panel", run: null, board: null, next: null })).toMatchObject({ restarted: null, boardChanged: null, nextRowChanged: null });
  });

  it("writes turns with simulated clears, the score and the stop reason", () => {
    const dir = mkdtempSync(join(tmpdir(), "bot-rec-"));
    dirs.push(dir);
    const rec = new BotRecording(dir, true, 0, 0);
    const board = [block(1, 9, 0, 4), block(2, 9, 4, 3), block(3, 8, 0, 1)];
    const next: RowCell[] = [{ id: 10, col: 0, w: 4 }, { id: 11, col: 4, w: 4 }];
    const boardAfter = [block(1, 8, 0, 4), block(2, 8, 4, 3), block(3, 7, 1, 1)];
    // The pushed row is full, so it's cleared and blocks drop back.
    rec.addTurn({ turn: 0, board, block: board[2]!, move: { blockId: 3, delta: 1 }, next, boardAfter, scoreAfter: 30, refillPushes: 0 });
    rec.stop("Left the mini game board");
    const saved = JSON.parse(readFileSync(rec.path, "utf8")) as RecordingSession;
    expect(saved.source).toBe("bot");
    expect(saved.trialMode).toBe(true);
    expect(saved.turns).toHaveLength(1);
    const turn = saved.turns[0]!;
    expect(turn.move).toEqual({ row: 8, fromCol: 0, toCol: 1, w: 1, bomb: false });
    expect(turn.moveSource).toBe("bot");
    expect(turn.rowsDestroyed).toBe(1);
    expect(turn.clears[0]).toMatchObject({ rows: 1, stage: "push" });
    expect(turn.scoreAfter).toBe(30);
    expect(turn.lost).toBe(false);
    expect(saved.events.at(-1)).toMatchObject({ type: "stopped", reason: "Left the mini game board" });
    expect(saved.endedAt).toBeDefined();
  });

  it("records a Little Bell split as a block-split event and counts it on the next turn", () => {
    const dir = mkdtempSync(join(tmpdir(), "bot-rec-"));
    dirs.push(dir);
    const rec = new BotRecording(dir, false, 5, 100);
    const board = [block(1, 9, 0, 3), block(2, 8, 1, 3)];
    // Split the upper 3-wide block: the piece over the free col 3 falls to row 9.
    const afterSplit = [block(1, 9, 0, 3), block(3, 8, 1, 1), block(4, 8, 2, 1), block(5, 9, 3, 1)];
    rec.addReload(5, [{ id: 8, col: 0, w: 2 }], [{ id: 9, col: 1, w: 2 }]);
    expect([rec.reloadsAt(5), rec.reloadsAt(4)]).toEqual([1, 0]);
    expect([rec.reloadsAt(9, 0), rec.reloadsAt(9, 6)]).toEqual([1, 0]);
    rec.addSplit(5, board, board[1]!, afterSplit);
    // The split board is a new one.
    expect(rec.reloadsAt(5)).toBe(0);
    const next: RowCell[] = [{ id: 10, col: 0, w: 2 }];
    rec.addTurn({ turn: 5, board: afterSplit, block: afterSplit[1]!, move: { blockId: 3, delta: 3 }, next, boardAfter: null, lost: false, scoreAfter: 100, refillPushes: 0 });
    const saved = JSON.parse(readFileSync(rec.path, "utf8")) as RecordingSession;
    expect(saved.events.find((e) => e.type === "block-split")).toMatchObject({ type: "block-split", turn: 5, turnsRecorded: 0, block: [8, 1, 3, 0], source: "advised" });
    expect(saved.turns[0]).toMatchObject({ splits: 1, boardEdited: false });
    // The round's totals, without a break of an hour between two turns.
    expect(rec.totals()).toMatchObject({ restarts: 1, bellsUsed: 1 });
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
    rec.session.events.forEach((e, i) => (e.at = at(i)));
    rec.session.turns[0]!.at = at(rec.session.events.length + 60);
    expect(rec.totals().playedMs).toBe((rec.session.events.length - 1) * 60_000);
  });
});