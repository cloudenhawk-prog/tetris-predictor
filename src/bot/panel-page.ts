/** The bot's control panel (served by control.ts). One self-contained page, no dependencies. */
export const PANEL_HTML = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Fluffy Ranch bot</title>
<style>
  :root {
    --bg: #f6f5f1; --card: #ffffff; --ink: #1f2328; --muted: #6b7078; --line: #e4e2dc;
    --accent: #2f6f4f; --accent-soft: #e3efe8; --warn: #b7791f; --warn-soft: #fbf0db;
    --danger: #b42318; --danger-soft: #fde8e6; --cell: #eef0e6; --next: #e8c547;
    --w1: #8fb8de; --w2: #9fd0a6; --w3: #e6b88a; --w4: #c3a3d9;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #16181b; --card: #1f2226; --ink: #e8e8e6; --muted: #9aa0a6; --line: #30343a;
      --accent: #6fcf97; --accent-soft: #1e3328; --warn: #f0b955; --warn-soft: #3a2f1b;
      --danger: #ff8a80; --danger-soft: #3d201e; --cell: #2a2e33; --next: #c9a93a;
      --w1: #5d86ab; --w2: #5f9a69; --w3: #ad8155; --w4: #8a6ba1;
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
  header { display: flex; align-items: center; gap: 12px; padding: 14px 20px; border-bottom: 1px solid var(--line); background: var(--card); position: sticky; top: 0; z-index: 2; }
  header h1 { font-size: 16px; margin: 0; font-weight: 600; }
  header .meta { color: var(--muted); font-size: 13px; }
  header .spacer { flex: 1; }
  .pill { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; font-size: 13px; font-weight: 500; background: var(--accent-soft); color: var(--accent); }
  .pill.paused, .pill.asking { background: var(--warn-soft); color: var(--warn); }
  .pill.stopped { background: var(--danger-soft); color: var(--danger); }
  .pill .dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
  .pill.thinking .dot, .pill.moving .dot, .pill.reading .dot { animation: pulse 1s infinite; }
  @keyframes pulse { 50% { opacity: .3; } }
  main { display: grid; grid-template-columns: minmax(280px, 360px) 1fr; gap: 16px; padding: 16px 20px; max-width: 1200px; margin: 0 auto; }
  @media (max-width: 820px) { main { grid-template-columns: 1fr; } }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
  .card h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin: 0 0 10px; font-weight: 600; }
  .col { display: flex; flex-direction: column; gap: 16px; }
  .board { aspect-ratio: 8 / 10; position: relative; overflow: hidden; }
  .board .cell { position: absolute; background: var(--cell); border-radius: 4px; }
  .block { position: absolute; border-radius: 6px; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 600; color: rgba(0,0,0,.55); }
  .board.animating .block { transition: left .13s ease-out, top .13s ease-in, opacity .15s; }
  .block.clearing { filter: brightness(1.6); opacity: .35; }
  .block.entering { opacity: 0; }
  .block.w1 { background: var(--w1); } .block.w2 { background: var(--w2); } .block.w3 { background: var(--w3); } .block.w4 { background: var(--w4); }
  .block.bomb { outline: 2px solid var(--danger); outline-offset: -2px; }
  .block.bomb::after { content: "dog"; font-size: 10px; color: var(--danger); font-weight: 700; }
  .block.chosen { box-shadow: 0 0 0 3px var(--ink); z-index: 1; }
  .block.split { box-shadow: 0 0 0 3px var(--warn); z-index: 1; animation: pulse 1s infinite; }
  .target { position: absolute; border: 2px dashed var(--ink); border-radius: 6px; pointer-events: none; }
  .nextrow { display: grid; grid-template-columns: repeat(8, 1fr); gap: 3px; margin-top: 8px; height: 18px; }
  .nextrow .seg { background: var(--next); border-radius: 999px; }
  .caption { color: var(--muted); font-size: 12px; margin-top: 6px; }
  .caption:empty { display: none; }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .chip { display: inline-block; padding: 1px 8px; border-radius: 10px; font-size: 12px; font-weight: 600; background: var(--accent-soft); color: var(--accent); white-space: nowrap; }
  .chip.watch { background: var(--warn-soft); color: var(--warn); } .chip.high { background: var(--danger-soft); color: var(--danger); }
  .chip.very { background: var(--accent); color: var(--bg, #fff); }
  .stat .label { color: var(--muted); font-size: 12px; }
  body.is-priced .classic, body:not(.is-priced) .priced { display: none !important; }
  .stat .value { font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; }
  div.danger { display: flex; align-items: center; gap: 14px; margin-top: 12px; padding: 10px 12px; border-radius: 8px; background: var(--accent-soft); }
  .danger.watch { background: var(--warn-soft); } .danger.high { background: var(--danger-soft); }
  .danger .level { font-weight: 700; font-size: 15px; color: var(--accent); min-width: 70px; }
  .danger.watch .level { color: var(--warn); } .danger.high .level { color: var(--danger); }
  .danger .why { color: var(--ink); font-size: 13px; }
  .controls { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  button { font: inherit; border: 1px solid var(--line); background: var(--card); color: var(--ink); padding: 7px 14px; border-radius: 8px; cursor: pointer; font-weight: 500; }
  button:hover { border-color: var(--muted); }
  button.primary { background: var(--accent); color: #fff; border-color: var(--accent); }
  button.warn { color: var(--warn); } button.danger { color: var(--danger); }
  button:disabled { opacity: .45; cursor: default; }
  .setting { display: grid; grid-template-columns: 110px 1fr 92px; align-items: center; gap: 10px; margin: 8px 0; }
  /* Two-handle range: left handle = calm, right handle = danger; the tick = the current move. */
  .dual { position: relative; height: 22px; }
  .dual .track { position: absolute; left: 8px; right: 8px; top: 9px; height: 4px; border-radius: 2px; background: var(--line); }
  .dual .fill { position: absolute; top: 0; bottom: 0; border-radius: 2px; background: linear-gradient(90deg, var(--accent), var(--warn)); }
  /* The current move's value: its own layer above the handles, taller than them, so it shows even on top of one. */
  .dual .ticks { position: absolute; left: 8px; right: 8px; top: 0; bottom: 0; pointer-events: none; z-index: 5; }
  .dual .now { position: absolute; top: -2px; width: 3px; height: 26px; margin-left: -1.5px; border-radius: 2px; background: var(--ink); box-shadow: 0 0 0 1.5px var(--card); transition: left .3s; }
  .dual input { position: absolute; inset: 0; width: 100%; height: 22px; margin: 0; background: transparent; pointer-events: none; -webkit-appearance: none; appearance: none; }
  .dual input::-webkit-slider-runnable-track { background: transparent; height: 22px; }
  .dual input::-moz-range-track { background: transparent; }
  .dual input::-webkit-slider-thumb { -webkit-appearance: none; pointer-events: auto; width: 16px; height: 16px; margin-top: 3px; border-radius: 50%; border: 2px solid var(--card); cursor: grab; }
  .dual input::-moz-range-thumb { pointer-events: auto; width: 13px; height: 13px; border-radius: 50%; border: 2px solid var(--card); cursor: grab; }
  .dual input.lo::-webkit-slider-thumb { background: var(--accent); } .dual input.hi::-webkit-slider-thumb { background: var(--warn); }
  .dual input.lo::-moz-range-thumb { background: var(--accent); } .dual input.hi::-moz-range-thumb { background: var(--warn); }
  .setting label { color: var(--muted); font-size: 13px; }
  .setting output { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
  input[type=range] { width: 100%; accent-color: var(--accent); }
  .seg-ctl { display: inline-flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
  .seg-ctl button { border: 0; border-radius: 0; padding: 6px 12px; border-right: 1px solid var(--line); }
  .seg-ctl button:last-child { border-right: 0; }
  .seg-ctl button.on { background: var(--accent); color: #fff; }
  .hint { color: var(--muted); font-size: 12px; margin-top: 4px; }
  /* The split question floats over the page, so nothing below it moves when it appears. */
  .question { position: fixed; bottom: 16px; right: 16px; width: min(520px, calc(100vw - 32px)); z-index: 10;
    border-color: var(--warn); background: var(--card); box-shadow: 0 0 0 4px var(--warn-soft), 0 12px 40px rgba(0,0,0,.35); }
  .question[hidden] { display: none; }
  .question p { margin: 0 0 10px; }
  /* Fixed-size parts: the move list keeps its rows, the warning its two lines. */
  #moveText { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #ranking td { height: 30px; padding-top: 0; padding-bottom: 0; }
  #ranking td:empty { border-bottom-color: transparent; }
  #ranking.stale { opacity: .45; }
  .danger .why { min-height: 2.9em; display: flex; align-items: center; }
  .card h2 { display: flex; justify-content: space-between; gap: 8px; }
  .card h2 .note { text-transform: none; letter-spacing: 0; font-weight: 400; color: var(--warn); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
  th { text-align: left; color: var(--muted); font-weight: 500; padding: 4px 6px; border-bottom: 1px solid var(--line); }
  td { padding: 5px 6px; border-bottom: 1px solid var(--line); }
  tr.best td { font-weight: 600; }
  td.num, th.num { text-align: right; }
  .log { font: 12px/1.5 ui-monospace, Consolas, monospace; max-height: 220px; overflow: auto; white-space: pre-wrap; color: var(--muted); }
  .log div.panel { color: var(--accent); }
  .log div.stop { color: var(--danger); }
  svg text { fill: var(--muted); font-size: 10px; }
  .legend { display: flex; gap: 14px; font-size: 12px; color: var(--muted); margin-top: 4px; }
  .legend span::before { content: ""; display: inline-block; width: 10px; height: 3px; margin-right: 5px; vertical-align: middle; background: var(--c); }
  .offline { position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); background: var(--danger); color: #fff; padding: 8px 14px; border-radius: 8px; display: none; }
</style>
</head>
<body>
<header>
  <h1>Fluffy Ranch bot</h1>
  <span class="meta" id="meta"></span>
  <span class="spacer"></span>
  <span class="pill" id="status"><span class="dot"></span><span id="statusText">Connecting</span></span>
</header>
<main>
  <div class="col">
    <div class="card">
      <h2>Board <span class="note" id="boardCaption"></span></h2>
      <div class="board" id="board"></div>
      <div class="nextrow" id="next"></div>
    </div>
    <div class="card">
      <h2>Controls</h2>
      <div class="controls">
        <button class="primary" id="pauseBtn">Pause</button>
        <button class="danger" id="stopBtn">Stop bot</button>
      </div>
    </div>
  </div>
  <div class="col">
    <div class="card question" id="question" hidden>
      <h2 id="questionTitle">Split needed</h2>
      <p id="questionText"></p>
      <div class="controls">
        <button class="primary" data-answer="split">Split with Little Bell</button>
        <button class="warn" data-answer="play">Don't split: play best move</button>
        <button class="danger" data-answer="stop" id="stopAnswer">Stop the bot</button>
      </div>
      <div class="hint">The bot waits for your answer.</div>
    </div>
    <div class="card">
      <h2>Game</h2>
      <div class="stats">
        <div class="stat"><div class="label">Turn</div><div class="value" id="turn">-</div></div>
        <div class="stat"><div class="label">Score</div><div class="value" id="score">-</div></div>
        <div class="stat classic"><div class="label">Rows to go (est.)</div><div class="value" id="rowsLeft">-</div></div>
        <div class="stat classic"><div class="label">Lost futures</div><div class="value" id="risk">-</div></div>
        <div class="stat"><div class="label">Time played this round</div><div class="value" id="played">-</div></div>
        <div class="stat"><div class="label">Restarts this round</div><div class="value" id="restarts">-</div></div>
        <div class="stat"><div class="label">Bells used this round</div><div class="value" id="bellsUsed">-</div></div>
        <div class="stat"><div class="label">Bells left</div><div class="value" id="bellsLeft">-</div></div>
      </div>
      <div class="danger" id="danger"><div class="level" id="dangerLevel">-</div><div class="why" id="dangerWhy">Waiting for the first move.</div></div>
      <div class="hint priced" id="weighed"></div>
    </div>
    <div class="card">
      <h2>Prediction settings</h2>
      <div class="setting"><label>Think time</label><div class="dual" id="thinkMs" data-min="200" data-max="15000"><div class="track"><div class="fill"></div></div><input type="range" class="lo" min="200" max="15000" step="100" aria-label="Think time when calm"><input type="range" class="hi" min="200" max="15000" step="100" aria-label="Think time in danger"><div class="ticks"><div class="now"></div></div></div><output id="thinkMsOut"></output></div>
      <div class="setting"><label>Lookahead</label><div class="dual" id="depth" data-min="1" data-max="6"><div class="track"><div class="fill"></div></div><input type="range" class="lo" min="1" max="6" step="1" aria-label="Lookahead when calm"><input type="range" class="hi" min="1" max="6" step="1" aria-label="Lookahead in danger"><div class="ticks"><div class="now"></div></div></div><output id="depthOut"></output></div>
      <div class="setting"><label>Candidates</label><div class="dual" id="candidates" data-min="2" data-max="12"><div class="track"><div class="fill"></div></div><input type="range" class="lo" min="2" max="12" step="1" aria-label="Candidates when calm"><input type="range" class="hi" min="2" max="12" step="1" aria-label="Candidates in danger"><div class="ticks"><div class="now"></div></div></div><output id="candidatesOut"></output></div>
      <div class="hint"><b style="color:var(--accent)">Left handle</b>: used when Very safe. <b style="color:var(--warn)">Right handle</b>: from Watch on. In between while Safe. Handles together: a fixed value. The tick is what the current move uses. Applies from the next move.</div>
      <div class="setting" style="grid-template-columns: 110px 1fr;"><label><span class="classic">When a split is needed</span><span class="priced">Little Bells</span></label>
        <div class="seg-ctl" id="onSplit">
          <button data-v="ask">Ask me</button><button data-v="split" class="classic">Always split</button><button data-v="rescue"><span class="classic">Only to survive</span><span class="priced">When worth it</span></button><button data-v="play"><span class="classic">Never split</span><span class="priced">Never</span></button>
        </div>
      </div>
      <div class="hint" id="onSplitHint"></div>
      <div class="setting" style="grid-template-columns: 1fr 70px;"><label for="keepBells">Always keep this many Little Bells</label><input type="number" id="keepBells" min="0" max="99" step="1"></div>
      <h2 style="margin-top:14px"><span class="classic">When no move survives, or soon won't</span><span class="priced">Restarts and target</span></h2>
      <div class="setting" style="grid-template-columns: 1fr 70px;"><label for="bellWorth"><span class="classic">Restarts a Little Bell is worth (0 = never restart)</span><span class="priced">Restarts a Little Bell is worth (higher: fewer bells, 0: no restarts at all)</span></label><input type="number" id="bellWorth" min="0" max="99" step="1"></div>
      <div class="setting" style="grid-template-columns: 1fr 90px;"><label for="targetScore">Target score: from here, no bells and few restarts (0 = none)</label><input type="number" id="targetScore" min="0" max="999999" step="1000"></div>
      <div class="setting" style="grid-template-columns: 1fr 90px;"><label for="restartsAfterTarget">Restarts per board from the target score on (0 = none)</label><input type="number" id="restartsAfterTarget" min="0" max="99" step="1"></div>
      <div class="hint priced">The model chooses on every board: play on, restart for a new Next Row (about 2 minutes), or use a bell. It takes whatever looks best after paying for it, so it can also restart before a board is lost. Below the target score it restarts as often as it takes to save a board, and at most 10 times on a board that is not lost yet.</div>
      <div class="hint classic">A restart gives the same board a new Next Row in about 2 minutes. The bot restarts first, also before a board is lost, when that makes the next turns easier. It uses a bell only when no move survives and restarts would take more than this number, counting those of the last 10 turns. When no bell may be used, restarts have no limit.</div>
      <h2 style="margin-top:14px">Gift boxes first</h2>
      <div class="setting" style="grid-template-columns: 150px 1fr;"><label>Before the target score</label>
        <div class="seg-ctl" id="gifts"><button data-v="never">Never</button><button data-v="safe">If equally safe</button><button data-v="risky">If close to losing</button><button data-v="always">Always</button></div>
      </div>
      <div class="setting" style="grid-template-columns: 150px 1fr;"><label>From the target score on</label>
        <div class="seg-ctl" id="giftsAfterTarget"><button data-v="never">Never</button><button data-v="safe">If equally safe</button><button data-v="risky">If close to losing</button><button data-v="always">Always</button></div>
      </div>
      <div class="hint" id="giftHint"></div>
    </div>
    <div class="card">
      <h2>Move</h2>
      <div id="moveText" style="margin-bottom:8px">-</div>
      <table><thead><tr><th>Option</th><th>Safety</th><th class="num"><span class="classic">Rows to go</span><span class="priced" title="Higher is better, 50 is the best. Below 0: likely to need restarts or bells">Value</span></th><th class="num">Lost</th></tr></thead><tbody id="ranking"></tbody></table>
    </div>
    <div class="card">
      <h2>History</h2>
      <svg id="chart" width="100%" height="130" viewBox="0 0 600 130" preserveAspectRatio="none"></svg>
      <div class="legend"><span style="--c: var(--accent)">Stack height (rows)</span><span style="--c: var(--danger)">Lost futures</span><span style="--c: var(--warn)">Little Bell used (<b id="bellCount">0</b> this game)</span></div>
    </div>
    <div class="card">
      <h2>Log</h2>
      <div class="log" id="log"></div>
    </div>
  </div>
</main>
<div class="offline" id="offline">The bot isn't running (or the connection dropped).</div>
<script>
const $ = (id) => document.getElementById(id);
let state = null;
let lastMove = null;
let shownRanking = null;
let editing = null; // slider being dragged: don't overwrite it from the stream
const post = (path, body) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });

const SPLIT_HINTS = {
  ask: "Asks here when a split is needed, or when splitting early is clearly better; the bot waits for your answer.",
  split: "Splits with the Little Bell when needed, and early when it's clearly better, without asking.",
  rescue: "Splits without asking, but only when no move survives otherwise; never early.",
  play: "Never splits, not even to survive: plays the best move anyway.",
  stop: "Stops the bot when a split is needed (set with --on-split stop); early splits are skipped.",
};

/** For a model that weighs restarts and bells itself: it decides when, these only say what it may do. */
const GIFT_HINTS = {
  never: "gift boxes don't change the move.",
  safe: "a gift box decides between moves that are about equally safe.",
  risky: "as soon as the best move loses in 10% of its futures, it takes a gift box if it can. Before that, only between equally safe moves.",
  always: "it breaks a gift box as soon as a move can, even if another move is safer. Never by losing at once or on the next turn.",
};
const BELL_HINTS = {
  ask: "Asks here before using a bell; the bot waits for your answer.",
  rescue: "Uses a bell without asking when the model finds it worth its price, or when nothing else saves the board.",
  play: "Never uses a bell, not even to survive.",
  stop: SPLIT_HINTS.stop,
};

/**
 * Value is the expected number of rows still to survive, each row counting 2% less than
 * the one before; 50 means "forever". Turned back into rows: value 35 ≈ 60 rows, 45 ≈ 115.
 */
function rowsToGo(value) {
  return value >= 49.5 ? Infinity : Math.log(1 - value / 50) / Math.log(0.98);
}
const fmtRows = (r) => (r >= 150 ? "150+" : "~" + Math.max(0, Math.round(r)));

/**
 * A move's safety level, from its value (against the model's calibrated thresholds) and
 * the share of its simulated futures that lost.
 */
let TH = { verySafe: 49.5, watch: 43.4, danger: 27.7 };
function safetyOf(m) {
  if (!m) return null;
  if (m.lost) return { cls: "high", label: "Loses" };
  const lost = m.samples ? m.losses / m.samples : 0;
  if (m.value >= TH.verySafe && lost === 0) return { cls: "very", label: "Very safe" };
  if (m.value >= TH.watch && lost < 0.05) return { cls: "", label: "Safe" };
  if (m.value >= TH.danger && lost < 0.3) return { cls: "watch", label: "Watch" };
  return { cls: "high", label: "Danger" };
}

// Board geometry: every cell and block is placed with the same formula, so they line up.
const place = (el, row, col, w) => {
  el.style.left = "calc(" + col * 12.5 + "% + 1.5px)";
  el.style.top = "calc(" + row * 10 + "% + 1.5px)";
  el.style.width = "calc(" + w * 12.5 + "% - 3px)";
  el.style.height = "calc(10% - 3px)";
};
function buildGrid() {
  const board = $("board");
  for (let r = 0; r < 10; r++) for (let c = 0; c < 8; c++) {
    const cell = document.createElement("div");
    cell.className = "cell";
    place(cell, r, c, 1);
    board.appendChild(cell);
  }
}
buildGrid();

const blockEl = (row, col, w, bomb) => {
  const el = document.createElement("div");
  el.className = "block w" + Math.min(4, w) + (bomb ? " bomb" : "");
  place(el, row, col, w);
  return el;
};
const clearBlocks = () => { for (const el of $("board").querySelectorAll(".block, .target")) el.remove(); };

/**
 * The move preview: the engine's frames of the chosen move (slide, gravity, clears, the
 * push), played fast while the real fallout happens. The real board replaces it as soon
 * as it's read, so a surprise (a bomb nobody could see) just corrects the last frame.
 */
const anim = { id: null, baseKey: null, timers: [], els: new Map() };
const boardKey = (s) => JSON.stringify(s.board);
function stopAnim() {
  anim.timers.forEach(clearTimeout);
  anim.timers = [];
  anim.els.clear();
  anim.baseKey = null;
  $("board").classList.remove("animating");
}
function showFrame(frame) {
  const board = $("board");
  const seen = new Set();
  for (const [row, col, w, bomb, id] of frame.blocks) {
    seen.add(id);
    let el = anim.els.get(id);
    if (!el) {
      el = blockEl(row, col, w, bomb);
      el.classList.add("entering");
      board.appendChild(el);
      anim.els.set(id, el);
      requestAnimationFrame(() => el.classList.remove("entering"));
    } else place(el, row, col, w);
    el.classList.toggle("clearing", Boolean(frame.clearing && frame.clearing.includes(id)));
  }
  for (const [id, el] of anim.els) if (!seen.has(id)) { el.style.opacity = "0"; anim.els.delete(id); setTimeout(() => el.remove(), 160); }
}
function startAnim(s) {
  stopAnim();
  anim.id = s.previewId;
  anim.baseKey = boardKey(s);
  const frames = s.preview;
  clearBlocks();
  const board = $("board");
  // Frame 0 is the board as read: keyed by id so the blocks can move.
  for (const [row, col, w, bomb, id] of frames[0].blocks) {
    const el = blockEl(row, col, w, bomb);
    const m = s.move;
    if (m && m.row === row && m.col === col && m.w === w) el.classList.add("chosen");
    board.appendChild(el);
    anim.els.set(id, el);
  }
  board.classList.add("animating");
  // Hold the chosen block for a moment, then play the rest about 6x faster than the game.
  let t = 450;
  frames.slice(1).forEach((frame, i) => {
    anim.timers.push(setTimeout(() => {
      if (i === 0) for (const el of anim.els.values()) el.classList.remove("chosen");
      showFrame(frame);
    }, t));
    t += frame.clearing ? 260 : 170;
  });
}

function renderBoard(s) {
  // A new move: play its preview. While it plays (or rests on its last frame), keep it
  // until the board read from the game changes; then that real board replaces it.
  if (s.preview && s.previewId !== anim.id) startAnim(s);
  else if (anim.baseKey === null || boardKey(s) !== anim.baseKey) {
    stopAnim();
    clearBlocks();
    const board = $("board");
    const m = s.move;
    const q = s.question && s.question.block;
    for (const [row, col, w, bomb] of s.board) {
      const el = blockEl(row, col, w, bomb);
      if (m && m.row === row && m.col === col && m.w === w) el.classList.add("chosen");
      if (q && q[0] === row && q[1] === col && q[2] === w) el.classList.add("split");
      board.appendChild(el);
    }
    if (m && m.delta) {
      const t = document.createElement("div");
      t.className = "target";
      place(t, m.row, m.col + m.delta, m.w);
      board.appendChild(t);
    }
  }
  const next = $("next");
  next.innerHTML = "";
  for (const [col, w] of s.next) {
    const seg = document.createElement("div");
    seg.className = "seg";
    seg.style.gridColumn = (col + 1) + " / span " + w;
    next.appendChild(seg);
  }
  $("boardCaption").textContent = s.nextOptions > 1
    ? "Next Row partly hidden: move suits all " + s.nextOptions + " options"
    : "";
}

function renderChart(history, bells) {
  const svg = $("chart");
  const pts = history.slice(-150);
  $("bellCount").textContent = bells.length;
  if (pts.length < 2) { svg.innerHTML = '<text x="8" y="20">Builds up as the bot plays.</text>'; return; }
  const W = 600, H = 120, top = 6;
  const x = (i) => (i / (pts.length - 1)) * (W - 30) + 24;
  const yh = (h) => top + (1 - h / 10) * (H - top);
  let bars = "";
  pts.forEach((p, i) => {
    if (p.risk) bars += '<rect x="' + (x(i) - 1.5) + '" y="' + (H - p.risk * (H - top)) + '" width="3" height="' + (p.risk * (H - top)) + '" fill="var(--danger)" opacity=".55"/>';
  });
  const line = pts.map((p, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + yh(p.height).toFixed(1)).join(" ");
  const grid = [0, 5, 10].map((h) => '<line x1="24" x2="' + W + '" y1="' + yh(h) + '" y2="' + yh(h) + '" stroke="var(--line)"/><text x="4" y="' + (yh(h) + 3) + '">' + h + '</text>').join("");
  // Bells: a line at the turn each was used (a split comes before that turn's move).
  let marks = "";
  const counts = {};
  for (const t of bells) counts[t] = (counts[t] || 0) + 1;
  for (const [t, n] of Object.entries(counts)) {
    const i = pts.findIndex((p) => p.turn >= +t);
    if (i < 0 || +t < pts[0].turn) continue;
    marks += '<line x1="' + x(i) + '" x2="' + x(i) + '" y1="' + top + '" y2="' + H + '" stroke="var(--warn)" stroke-width="1.5" stroke-dasharray="3 3"/>' +
      '<circle cx="' + x(i) + '" cy="' + (top + 2) + '" r="4" fill="var(--warn)"/>' +
      (n > 1 ? '<text x="' + (x(i) + 6) + '" y="' + (top + 6) + '" fill="var(--warn)">×' + n + '</text>' : "");
  }
  svg.innerHTML = grid + bars + marks + '<path d="' + line + '" fill="none" stroke="var(--accent)" stroke-width="2"/>' +
    '<text x="24" y="' + (H + 10) + '">turn ' + pts[0].turn + '</text>' +
    '<text x="' + (W - 4) + '" y="' + (H + 10) + '" text-anchor="end">turn ' + pts[pts.length - 1].turn + '</text>';
}

const FMT = { thinkMs: (v) => (v / 1000).toFixed(1), depth: (v) => String(v), candidates: (v) => String(v) };
const UNIT = { thinkMs: " s", depth: " rows", candidates: "" };
const fmtRange = (id, a, b) => (a === b ? FMT[id](a) : FMT[id](a) + "–" + FMT[id](b)) + UNIT[id];
/** Lays out a two-handle slider: the fill between the handles and the current move's tick. */
function drawDual(id, now) {
  const el = $(id), lo = el.querySelector(".lo"), hi = el.querySelector(".hi");
  const min = +el.dataset.min, max = +el.dataset.max, pct = (v) => ((v - min) / (max - min)) * 100;
  const fill = el.querySelector(".fill");
  fill.style.left = pct(+lo.value) + "%";
  fill.style.width = pct(+hi.value) - pct(+lo.value) + "%";
  const tick = el.querySelector(".now");
  tick.style.display = now == null ? "none" : "";
  if (now != null) tick.style.left = pct(now) + "%";
  // At the top end the left handle has to be on top, or it couldn't be dragged out again.
  lo.style.zIndex = +lo.value >= max - (max - min) * 0.05 ? 3 : 1;
  $(id + "Out").textContent = fmtRange(id, +lo.value, +hi.value);
}
function setDual(id, range, now) {
  const el = $(id);
  if (editing !== id) {
    el.querySelector(".lo").value = range[0];
    el.querySelector(".hi").value = range[1];
  }
  drawDual(id, now);
}
const fmtMs = (v) => (v / 1000).toFixed(1) + " s";

function render(s) {
  state = s;
  if (s.thresholds) TH = s.thresholds;
  $("offline").style.display = "none";
  $("meta").textContent = s.instance + " · " + s.device + (s.trialMode === true ? " · Trial Mode" : s.trialMode === false ? " · normal game" : "") + (s.recording ? " · recording" : "") + (s.model ? " · model " + s.model : "");
  const pill = $("status");
  pill.className = "pill " + s.status;
  $("statusText").textContent = s.statusText;
  $("turn").textContent = s.turn ?? "-";
  $("score").textContent = s.score == null ? "-" : s.score.toLocaleString();
  // The gauge follows the chosen move; between moves it keeps the last one.
  if (s.move) lastMove = s.move;
  const m = lastMove;
  const risk = m && m.samples ? m.losses / m.samples : null;
  $("risk").textContent = risk == null ? "-" : Math.round(risk * 100) + "%";
  document.body.classList.toggle("is-priced", Boolean(s.priced));
  const spent = s.totals;
  const minutes = spent ? Math.round(spent.playedMs / 60000) : 0;
  $("played").textContent = spent ? Math.floor(minutes / 60) + " h " + (minutes % 60) + " min" : "-";
  $("restarts").textContent = spent ? spent.restarts : "-";
  $("bellsUsed").textContent = spent ? spent.bellsUsed : "-";
  $("bellsLeft").textContent = s.bellsLeft ?? "-";
  const w = s.weighed;
  $("weighed").textContent = !w ? "" : "This board (higher is better): playing on " + (w.play == null ? "loses" : w.play.toFixed(0)) + ", a restart " + (w.restart == null ? "isn't allowed now" : w.restart.toFixed(0) + " after paying for it") + ".";
  $("rowsLeft").textContent = m ? fmtRows(rowsToGo(m.value)) : "-";
  const safety = safetyOf(m);
  $("danger").className = "danger " + (safety ? (safety.cls === "very" ? "" : safety.cls) : "");
  $("dangerLevel").textContent = safety ? safety.label : "-";
  $("dangerWhy").textContent = !m ? "Waiting for the first move." :
    (m.lost ? "Every move loses to the Next Row. " :
      s.priced ? "Value " + m.value.toFixed(1) + " (50 is the best). " :
      rowsToGo(m.value) === Infinity ? "The model sees no end in sight (value " + m.value.toFixed(1) + "). " :
      "The model expects about " + Math.round(rowsToGo(m.value)) + " more rows (value " + m.value.toFixed(1) + "). ") +
    (risk == null ? "" : risk === 0 ? "None of its simulated futures lost." : Math.round(risk * 100) + "% of its simulated futures lost.") +
    (safety && safety.cls === "high" && !m.lost ? " More think time or lookahead may help." : "");

  renderBoard(s);
  for (const id of ["thinkMs", "depth", "candidates"]) setDual(id, s.settings[id], s.strength ? s.strength[id] : null);
  // To a model that decides itself, "always split" is the same as "when worth it".
  const bellMode = s.priced && s.settings.onSplit === "split" ? "rescue" : s.settings.onSplit;
  for (const b of $("onSplit").querySelectorAll("button")) b.classList.toggle("on", b.dataset.v === bellMode);
  $("onSplitHint").textContent = (s.priced ? BELL_HINTS : SPLIT_HINTS)[bellMode];
  for (const id of ["keepBells", "bellWorth", "targetScore", "restartsAfterTarget"]) if (document.activeElement !== $(id)) $(id).value = s.settings[id];

  for (const id of ["gifts", "giftsAfterTarget"]) for (const b of $(id).querySelectorAll("button")) b.classList.toggle("on", b.dataset.v === s.settings[id]);
  const pastTarget = s.settings.targetScore > 0 && s.score != null && s.score >= s.settings.targetScore;
  $("giftHint").textContent = "Now: " + GIFT_HINTS[pastTarget ? s.settings.giftsAfterTarget : s.settings.gifts] + " When the round is certainly lost, it always takes one if it can.";

  const stopped = s.status === "stopped";
  $("pauseBtn").textContent = s.paused ? "Resume" : "Pause";
  $("pauseBtn").disabled = stopped;
  $("stopBtn").disabled = stopped;

  const q = s.question;
  $("question").hidden = !q;
  if (q) {
    $("questionText").textContent = q.text;
    $("questionTitle").textContent = q.early ? "Early split advised" : "Split needed, or game over";
    // Only the answers the bot offers: without a needed split, playing on loses, so it's split or stop.
    const offered = q.answers || ["split", "play", "stop"];
    for (const b of $("question").querySelectorAll("button[data-answer]")) b.hidden = !offered.includes(b.dataset.answer);
    $("stopAnswer").textContent = q.early ? "Stop the bot" : "Don't split: stop the bot";
  }

  // Between moves (fallout, thinking) the last move stays, dimmed, so the card keeps its size.
  if (s.move && s.ranking.length) shownRanking = { move: s.move, ranking: s.ranking, ms: s.thinkMsUsed };
  const shown = shownRanking || { move: null, ranking: [], ms: null };
  const fresh = Boolean(s.move);
  $("moveText").textContent = shown.move
    ? (fresh ? "" : "Last move: ") + shown.move.text + (shown.ms != null ? " · " + shown.ms + " ms" : "")
    : "-";
  $("ranking").classList.toggle("stale", !fresh);
  const rows = shown.ranking.slice(0, 6);
  $("ranking").innerHTML = rows.map((m, i) => {
    const sf = safetyOf(m);
    return '<tr class="' + (i === 0 ? "best" : "") + '" title="value ' + m.value.toFixed(1) + ", " + m.samples + ' simulated futures"><td>' + m.text +
      '</td><td><span class="chip ' + sf.cls + '">' + sf.label + '</span></td><td class="num">' + (m.lost ? "-" : s.priced ? m.value.toFixed(0) : fmtRows(rowsToGo(m.value))) +
      '</td><td class="num">' + (m.lost ? "-" : m.samples ? Math.round((m.losses / m.samples) * 100) + "%" : "-") + "</td></tr>";
  }).join("") + '<tr><td colspan="4"></td></tr>'.repeat(6 - rows.length);
  renderChart(s.history, s.bells || []);
  const log = $("log");
  const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 4;
  log.innerHTML = s.log.map((l) => '<div class="' + (l.includes("[panel]") ? "panel" : l.includes("STOP") || l.includes("ERROR") ? "stop" : "") + '">' + l.replace(/[&<]/g, (c) => (c === "&" ? "&amp;" : "&lt;")) + "</div>").join("");
  if (atBottom) log.scrollTop = log.scrollHeight;
}

for (const id of ["thinkMs", "depth", "candidates"]) {
  const lo = $(id).querySelector(".lo"), hi = $(id).querySelector(".hi");
  for (const input of [lo, hi]) {
    input.addEventListener("input", () => {
      editing = id;
      // The handles can't cross: dragging one past the other pushes it along.
      if (+lo.value > +hi.value) (input === lo ? hi : lo).value = input.value;
      drawDual(id, state && state.strength ? state.strength[id] : null);
    });
    input.addEventListener("change", () => { editing = null; post("/settings", { [id]: [+lo.value, +hi.value] }); });
  }
}
for (const id of ["keepBells", "bellWorth", "targetScore", "restartsAfterTarget"]) $(id).addEventListener("change", (e) => { if (e.target.value !== "") post("/settings", { [id]: +e.target.value }); });
for (const id of ["gifts", "giftsAfterTarget"]) $(id).addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) post("/settings", { [id]: b.dataset.v }); });
$("onSplit").addEventListener("click", (e) => { const b = e.target.closest("button"); const v = b && b.dataset.v; if (v) post("/settings", { onSplit: v }); });
$("pauseBtn").addEventListener("click", () => post(state && state.paused ? "/resume" : "/pause"));
$("stopBtn").addEventListener("click", () => { if (confirm("Stop the bot? It finishes its move, saves the recording and exits. Continue later with --resume.")) post("/stop"); });
$("question").addEventListener("click", (e) => { const a = e.target.dataset && e.target.dataset.answer; if (a && state && state.question) post("/answer", { id: state.question.id, answer: a }); });

// The version of this page: if a restarted bot serves a newer one, load it.
const PAGE = { version: null };
// A new question: a short chime and a blinking tab title, since there's no Windows box.
let chimed = null;
function alertQuestion(q) {
  const id = q ? q.id : null;
  if (id === chimed) return;
  chimed = id;
  if (!q) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    for (const [f, t] of [[880, 0], [660, 0.18]]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.15, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.3);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.3);
    }
  } catch {}
}
setInterval(() => {
  const asking = state && state.question;
  document.title = asking && !document.title.startsWith("⚠") ? "⚠ Split? - Fluffy Ranch bot" : "Fluffy Ranch bot";
}, 800);

function connect() {
  const es = new EventSource("/events");
  es.onmessage = (e) => {
    const s = JSON.parse(e.data);
    if (PAGE.version && s.page && s.page !== PAGE.version) { location.reload(); return; }
    PAGE.version = s.page;
    alertQuestion(s.question);
    render(s);
  };
  es.onerror = () => { $("offline").style.display = "block"; if (state) { state.status = "stopped"; } };
}
connect();
</script>
</body>
</html>`;
