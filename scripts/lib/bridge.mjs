import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Parses `ccusage blocks --json` output into normalized non-gap blocks.
 * @param {string} stdout
 * @returns {Array<{ totalTokens: number, isActive: boolean }> | null}
 */
export function parseCcusageBlocks(stdout) {
  try {
    const parsed = JSON.parse(stdout);
    if (!parsed || !Array.isArray(parsed.blocks)) return null;
    return parsed.blocks
      .filter((b) => b && typeof b === "object" && b.isGap !== true)
      .map((b) => ({
        totalTokens: Number.isFinite(Number(b.totalTokens))
          ? Number(b.totalTokens)
          : 0,
        isActive: b.isActive === true,
      }));
  } catch {
    return null;
  }
}

/**
 * Computes usage percentage for the active block.
 * limit = budgetTokens (if > 0) else max totalTokens of non-active blocks.
 * Returns null on cold start (no usable limit) or when no active block exists.
 *
 * @param {Array<{ totalTokens: number, isActive: boolean }> | null} blocks
 * @param {number | null} budgetTokens
 * @returns {{ pct: number, totalTokens: number, maxTokens: number } | null}
 */
export function computeUsage(blocks, budgetTokens = null) {
  if (!Array.isArray(blocks) || blocks.length === 0) return null;

  const active = blocks.find((b) => b.isActive);
  if (!active) return null;

  const activeTokens = active.totalTokens;

  const historicalMax = blocks
    .filter((b) => !b.isActive)
    .reduce((max, b) => Math.max(max, b.totalTokens), 0);

  const limit =
    budgetTokens && budgetTokens > 0
      ? budgetTokens
      : historicalMax > 0
        ? historicalMax
        : null;

  if (!limit) return null; // cold start — cannot compute a meaningful pct

  const rawPct = (activeTokens / limit) * 100;
  const pct = Math.max(0, Math.min(100, rawPct));

  return { pct, totalTokens: activeTokens, maxTokens: limit };
}

/**
 * Returns true if the bridge file exists and was modified within refreshMs.
 * Used to throttle expensive ccusage calls.
 *
 * @param {string} filePath
 * @param {number} refreshMs
 * @param {number} [now=Date.now()]
 * @returns {boolean}
 */
export function isBridgeFresh(filePath, refreshMs, now = Date.now()) {
  try {
    const stat = fs.statSync(filePath);
    return now - stat.mtimeMs < refreshMs;
  } catch {
    return false;
  }
}

/**
 * Builds the bridge record to be written to disk.
 */
export function buildBridgeRecord(sessionId, ccusageResult, threshold) {
  const pct = ccusageResult ? ccusageResult.pct : null;
  const totalTokens = ccusageResult ? ccusageResult.totalTokens : null;
  const maxTokens = ccusageResult ? ccusageResult.maxTokens : null;
  const alert = pct !== null && pct >= threshold;

  return {
    session_id: sessionId,
    timestamp: new Date().toISOString(),
    pct,
    totalTokens,
    maxTokens,
    threshold,
    alert,
  };
}

/**
 * Returns the canonical path for the session's bridge file.
 * Shared between writer and reader so both use the same convention.
 *
 * @param {string} sessionId - sanitized session identifier
 * @returns {string}
 */
export function resolveBridgePath(sessionId) {
  return path.join(os.homedir(), ".claude", `5h-usage-${sessionId}.json`);
}

/**
 * Atomically writes a bridge record to disk.
 * Writes to <filePath>.tmp then renames to filePath.
 * Handles Windows EPERM on rename by unlinking target first.
 *
 * @param {string} filePath
 * @param {object} record
 */
export function writeBridgeFile(filePath, record) {
  const tmpPath = `${filePath}.tmp`;
  const json = JSON.stringify(record, null, 2);
  fs.writeFileSync(tmpPath, json, "utf8");
  try {
    fs.renameSync(tmpPath, filePath);
  } catch {
    // Windows: renameSync may fail with EPERM if target exists — unlink then retry
    try { fs.unlinkSync(filePath); } catch { /* target may not exist yet */ }
    fs.renameSync(tmpPath, filePath);
  }
}
