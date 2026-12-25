import { expect, test } from "vitest";
import { saveFile } from "@/bot/save-file";

test("a file in use is tried again, and never stops the game", () => {
  let calls = 0;
  const busy = (times: number) => () => {
    if (++calls <= times) throw new Error("UNKNOWN: unknown error, open");
  };
  expect(saveFile("x.json", "{}", busy(2))).toBe(true);
  expect(calls).toBe(3);
  expect(saveFile("x.json", "{}", busy(Infinity))).toBe(false);
});
