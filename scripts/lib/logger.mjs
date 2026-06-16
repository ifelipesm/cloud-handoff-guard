import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const LOG_PATH = path.join(os.homedir(), ".claude", "handoff-guard.log");

function writeLog(level, message) {
  try {
    const line = `[${new Date().toISOString()}] [${level}] ${message}\n`;
    fs.appendFileSync(LOG_PATH, line, "utf8");
  } catch {
    // silently ignore write failures
  }
}

export function logInfo(message) {
  writeLog("INFO", message);
}

export function logWarn(message) {
  writeLog("WARN", message);
}

export function logError(message) {
  writeLog("ERROR", message);
}
