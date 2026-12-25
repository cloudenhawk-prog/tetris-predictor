import type { Device } from "@/bot/device";
import type { Frame } from "@/bot/frame";
import { type Found, Lookup, type TemplateSpec } from "@/bot/templates";
import { LAYOUT, type Page, classifyPage, isTrialTicked } from "@/bot/vision";

/**
 * Closing the game and going back into the running round. The way in (Notice, TAP TO START,
 * popups, Home) and its images come from bluestacks-manager (`enter_game`, `go_home`).
 */
export const GAME_PACKAGE = "com.iskslowtest.mislen";

const strict = { threshold: 0.95 };
export const SCREENS = {
  consentSave: { files: ["consent_save"] },
  consentSettings: { files: ["consent_settings"] },
  notice: { files: ["notice"], region: { x0: 300, y0: 60, x1: 780, y1: 260 } },
  tapToStart: { files: ["start-1", "start-2"], region: { x0: 290, y0: 1680, x1: 790, y1: 1790 } },
  playCancel: { files: ["play_cancel"] },
  close: { files: ["close-1", "close-2", "close-3"] },
  dismiss: { files: ["dismiss-1", "dismiss-2", "dismiss-3", "dismiss-4", "dismiss-5"], ...strict },
  back: { files: ["back-1", "back-2"], region: { x0: 0, y0: 1760, x1: 200, y1: 1920 }, ...strict },
  home: { files: ["home"], region: { x0: 0, y0: 1700, x1: 180, y1: 1920 }, ...strict, colour: 25 },
  /** The Fluffy Ranch icon: somewhere among the events, which move around. */
  ranch: { files: ["ranch"], region: { x0: 0, y0: 180, x1: 1080, y1: 1250 }, colour: 30 },
  /** The arrow that shows all events. */
  allEvents: { files: ["menu"], region: { x0: 0, y0: 180, x1: 1080, y1: 1250 }, colour: 35 },
} satisfies Record<string, TemplateSpec>;

export type Screen = keyof typeof SCREENS;

/** In the order they're looked for: what covers something else comes first. */
const ORDER: Screen[] = ["consentSave", "consentSettings", "notice", "tapToStart", "playCancel", "close", "dismiss"];
/** Closed by a tap, and gone on their own sometimes: a late tap would hit an event behind them. */
const POPUPS: Screen[] = ["playCancel", "close", "dismiss"];

export function findScreen(frame: Frame): { screen: Screen; at: Found } | null {
  const lookup = new Lookup(frame);
  for (const screen of ORDER) {
    const at = lookup.find(SCREENS[screen]);
    if (at) return { screen, at };
  }
  if (lookup.find(SCREENS.home)) {
    for (const screen of ["ranch", "allEvents"] as const) {
      const at = lookup.find(SCREENS[screen]);
      if (at) return { screen, at };
    }
    return null;
  }
  const back = lookup.find(SCREENS.back);
  return back ? { screen: "back", at: back } : null;
}

/** The mini game's page. Home, with all its events open, can have the same colours as one: its own icon settles it. */
export function miniGamePage(frame: Frame): Page {
  const page = classifyPage(frame);
  return page !== "unknown" && new Lookup(frame).find(SCREENS.home) ? "unknown" : page;
}

/** Screenshots in a row that must show Herd before the round counts as gone. */
const HERD_READINGS = 3;

/** The game closed itself while loading: checked this often, and believed after this many times in a row. */
const FRONT_CHECK_MS = 5000;
const GONE_CHECKS = 3;

/** The running round isn't there any more. */
export class RoundGone extends Error {}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Closes the game, opens it again and returns once the running round's board shows. Throws
 * when it can't, or when the round is gone: it never starts a new one.
 */
export async function restartGame(device: Device, trialMode: boolean, log: (msg: string) => void, timeoutMs = 240_000): Promise<void> {
  await device.stopApp(GAME_PACKAGE);
  await sleep(1500);
  await device.startApp(GAME_PACKAGE);
  const deadline = Date.now() + timeoutMs;
  let last = "";
  let herd = 0;
  let gone = 0;
  let checkedAt = Date.now();
  let previous: Page = "unknown";
  const seen = (what: string) => {
    if (what !== last) log(`Reopening the game: ${what}`);
    last = what;
  };
  while (Date.now() < deadline) {
    const frame = await device.screenshot();
    if (frame.width !== LAYOUT.width || frame.height !== LAYOUT.height) {
      await sleep(1000);
      continue;
    }
    const page = miniGamePage(frame);
    // One look can fall in the middle of a page change: only a page seen twice counts.
    const sure = page === previous;
    previous = page;
    herd = page === "herd" ? herd + 1 : 0;
    if (page !== "unknown" && (!sure || (page === "herd" && herd < HERD_READINGS))) {
      await sleep(700);
      continue;
    }
    if (page === "playing") return;
    if (page === "herd") throw new RoundGone("The game offers a new round (Herd) instead of the running one.");
    if (page === "trial-notice") {
      await device.tap(LAYOUT.trialOk.x, LAYOUT.trialOk.y);
      await sleep(1500);
      continue;
    }
    if (page === "start") {
      if (isTrialTicked(frame) !== trialMode) {
        seen(trialMode ? "ticking Trial Mode" : "unticking Trial Mode");
        await device.tap(LAYOUT.trialCheckbox.x, LAYOUT.trialCheckbox.y);
        await sleep(1000);
        continue;
      }
      seen("back into the round");
      await device.tap(LAYOUT.centreButton.x, LAYOUT.centreButton.y);
      await sleep(2500);
      continue;
    }
    const found = findScreen(frame);
    if (!found) {
      if (Date.now() - checkedAt >= FRONT_CHECK_MS) {
        checkedAt = Date.now();
        gone = (await device.isInFront(GAME_PACKAGE)) === false ? gone + 1 : 0;
        if (gone >= GONE_CHECKS) throw new Error(`The game closed itself while loading (last seen: ${last || "nothing"}).`);
      }
      seen("waiting for it to load");
      await sleep(700);
      continue;
    }
    gone = 0;
    let { screen, at } = found;
    seen(screen);
    if (POPUPS.includes(screen) || screen === "ranch" || screen === "allEvents") {
      // Look again: a popup may be on its way in or out.
      await sleep(400);
      const again = findScreen(await device.screenshot());
      if (!again || again.screen !== screen || Math.abs(again.at.x - at.x) > 15 || Math.abs(again.at.y - at.y) > 15) continue;
      ({ screen, at } = again);
    }
    if (screen === "notice") await device.tap(540, 1800);
    else await device.tap(at.x, at.y);
    await sleep(1200);
  }
  throw new Error(`Couldn't get back to the board within ${timeoutMs / 1000} s (last seen: ${last || "nothing"}).`);
}
