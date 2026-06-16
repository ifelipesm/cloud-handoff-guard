import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { loadConfig } from "../scripts/lib/config.mjs";
import { logError, logWarn } from "../scripts/lib/logger.mjs";
import {
  parseCcusageBlocks,
  computeUsage,
  isBridgeFresh,
  buildBridgeRecord,
  resolveBridgePath,
  writeBridgeFile,
} from "../scripts/lib/bridge.mjs";

function readHookPayload() {
  try {
    const raw = fs.readFileSync(0, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function sanitizeSessionId(raw) {
  return String(raw).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 128) || "unknown";
}

function main() {
  // 1. Read stdin (hook payload) — sync, aligns with repo pattern
  const payload = readHookPayload();

  // 2. Resolve and sanitize session_id
  const sessionId = sanitizeSessionId(
    payload.session_id || process.env.CLAUDE_SESSION_ID || "unknown"
  );

  // 3. Load config
  let config;
  try {
    config = loadConfig(process.cwd());
  } catch {
    // if config loading fails entirely, exit silently
    process.exit(0);
  }

  if (config.disabled) {
    process.exit(0);
  }

  // 3b. Throttle — skip the expensive ccusage call if the bridge is still fresh
  const bridgePath = resolveBridgePath(sessionId);
  const refreshMs = (config.refresh_seconds ?? 30) * 1000;
  if (isBridgeFresh(bridgePath, refreshMs)) {
    process.exit(0);
  }

  // 4. Run ccusage
  const result = spawnSync(
    "ccusage",
    ["blocks", "--json"],
    {
      timeout: 5000,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      shell: process.platform === "win32",
    }
  );

  if (result.error || result.status !== 0) {
    logWarn(
      `ccusage failed: ${result.error ? result.error.message : `exit ${result.status}`}`
    );
    process.exit(0);
  }

  // 5. Parse output + compute usage (hybrid limit)
  const blocks = parseCcusageBlocks(result.stdout);
  const usage = computeUsage(blocks, config.budget_tokens);

  // 6. Build bridge record (usage may be null → alert false, no crash)
  const record = buildBridgeRecord(sessionId, usage, config.usage_threshold);

  // 7. Write bridge file atomically (ensure ~/.claude exists first)
  try {
    const bridgeDir = path.join(os.homedir(), ".claude");
    fs.mkdirSync(bridgeDir, { recursive: true });
    writeBridgeFile(bridgePath, record);
  } catch (err) {
    logError(`Failed to write bridge file: ${err.message}`);
    process.exit(0);
  }

  process.exit(0);
}

try {
  main();
} catch (err) {
  try {
    logError(`Unexpected error in bridge-writer: ${err.message}`);
  } catch {
    // ignore if logging itself fails
  }
  process.exit(0);
}
