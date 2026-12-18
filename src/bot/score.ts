import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Frame, type Rect, encodePng } from "@/bot/frame";

/** "This Round: 1915" above the board, top left. */
export const SCORE_RECT: Rect = { x0: 48, y0: 352, x1: 345, y1: 408 };

export function cropFrame(frame: Frame, rect: Rect): Frame {
  const x0 = Math.round(rect.x0);
  const y0 = Math.round(rect.y0);
  const width = Math.round(rect.x1) - x0;
  const height = Math.round(rect.y1) - y0;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const from = ((y0 + y) * frame.width + x0) * 4;
    data.set(frame.data.subarray(from, from + width * 4), y * width * 4);
  }
  return { width, height, data };
}

/**
 * The number in OCR text like "This Round: 1915". Windows OCR reads a lone 0 as
 * the letter O, so look-alike letters are mapped to digits. Null when there's no number.
 */
export function parseScore(text: string): number | null {
  const after = text.includes(":") ? text.slice(text.lastIndexOf(":") + 1) : text;
  const digits = after
    .replace(/[Oo]/g, "0")
    .replace(/[Il|]/g, "1")
    .replace(/[S]/g, "5")
    .replace(/[B]/g, "8")
    .replace(/\D/g, "");
  return digits ? Number(digits) : null;
}

/**
 * Reads PNG files with the OCR built into Windows (Windows.Media.Ocr), in one
 * long-lived PowerShell process: one path per line in, one "OCR:<text>" line out.
 */
const OCR_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + "`" + String.raw`1' })[0]
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(); $task.Result }
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
[Console]::Out.WriteLine('READY')
while ($null -ne ($path = [Console]::In.ReadLine())) {
  try {
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $stream.Dispose()
    [Console]::Out.WriteLine('OCR:' + $result.Text)
  } catch {
    [Console]::Out.WriteLine('ERR:' + $_.Exception.Message)
  }
}
`;

export class ScoreReader {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buffer = "";
  private waiting: Array<(line: string) => void> = [];
  private ready: Promise<void> | null = null;
  /** Why OCR isn't available, once it failed to start. */
  failed: string | null = null;

  private start(): Promise<void> {
    this.ready ??= new Promise<void>((resolveReady) => {
      const encoded = Buffer.from(OCR_SCRIPT, "utf16le").toString("base64");
      const proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { windowsHide: true });
      this.proc = proc;
      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (chunk: string) => {
        this.buffer += chunk;
        let nl: number;
        while ((nl = this.buffer.indexOf("\n")) >= 0) {
          const line = this.buffer.slice(0, nl).replace(/\r$/, "");
          this.buffer = this.buffer.slice(nl + 1);
          if (line === "READY") resolveReady();
          else this.waiting.shift()?.(line);
        }
      });
      const fail = (why: string) => {
        this.failed ??= why;
        resolveReady();
        for (const done of this.waiting.splice(0)) done(`ERR:${why}`);
      };
      proc.on("error", (error) => fail(error.message));
      proc.on("exit", (code) => fail(`OCR process exited (${code})`));
    });
    return this.ready;
  }

  /** OCR of a PNG file: the recognised text, or null when OCR failed or took over 10 s. */
  async readFile(path: string): Promise<string | null> {
    await this.start();
    if (this.failed || !this.proc) return null;
    const line = await new Promise<string>((done) => {
      const timer = setTimeout(() => done("ERR:timeout"), 10_000);
      this.waiting.push((l) => {
        clearTimeout(timer);
        done(l);
      });
      this.proc!.stdin.write(`${resolve(path)}\n`);
    });
    return line.startsWith("OCR:") ? line.slice(4) : null;
  }

  /**
   * Saves the score label of `frame` as `pngPath` (kept as evidence) and reads it.
   * Returns the score and the raw OCR text (null score when unreadable).
   */
  async read(frame: Frame, pngPath: string): Promise<{ score: number | null; text: string | null }> {
    writeFileSync(pngPath, encodePng(cropFrame(frame, SCORE_RECT)));
    const text = await this.readFile(pngPath);
    return { score: text === null ? null : parseScore(text), text };
  }

  close(): void {
    this.proc?.stdin.end();
    this.proc = null;
  }
}
