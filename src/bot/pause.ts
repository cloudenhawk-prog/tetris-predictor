/** `npm run bot:pause`: asks a running bot to pause after its current move (see main.ts). */
import { mkdirSync, writeFileSync } from "node:fs";

mkdirSync("bot-logs", { recursive: true });
writeFileSync("bot-logs/PAUSE", "");
console.log("The bot pauses after its current move. Continue with: npm run bot -- --resume (plus the same --instance).");
