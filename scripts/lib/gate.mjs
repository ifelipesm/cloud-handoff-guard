import fs from "node:fs";

import { resolveBridgePath } from "./bridge.mjs";

/**
 * Commands (or command prefixes) that must never be blocked even in drain mode.
 * Prevents an infinite loop where the handoff mechanism itself is blocked.
 */
export const HANDOFF_ALLOWLIST = [
  "git",    // git operations must always pass through
  "codex",  // codex CLI direct calls
  "node",   // node scripts — covers /codex:handoff which runs Bash(node ...)
];

// ── Staleness ─────────────────────────────────────────────────────────────────

/**
 * Returns true if the record is older than pollCacheMinutes.
 * A record without a valid timestamp is treated as stale.
 *
 * @param {object | null} record
 * @param {number} pollCacheMinutes
 * @returns {boolean}
 */
export function isStale(record, pollCacheMinutes) {
  if (!record || !record.timestamp) return true;
  try {
    const recordTime = new Date(record.timestamp).getTime();
    if (!Number.isFinite(recordTime)) return true;
    const ageMinutes = (Date.now() - recordTime) / 60_000;
    return ageMinutes > pollCacheMinutes;
  } catch {
    return true;
  }
}

// ── Bridge file reading ───────────────────────────────────────────────────────

/**
 * Reads the bridge record from an explicit file path.
 * Returns null if the file is missing, contains invalid JSON, or is stale.
 *
 * @param {string} filePath - absolute path to the bridge JSON file
 * @param {number} pollCacheMinutes
 * @returns {object | null}
 */
export function readBridgeRecordFrom(filePath, pollCacheMinutes) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const record = JSON.parse(raw);
    if (!record || typeof record !== "object") return null;
    if (isStale(record, pollCacheMinutes)) return null;
    return record;
  } catch {
    return null;
  }
}

/**
 * Reads the bridge record for a session from the canonical location (~/.claude/).
 * Returns null if the file is missing, contains invalid JSON, or is stale.
 *
 * @param {string} sessionId - sanitized session identifier
 * @param {number} [pollCacheMinutes=2] - staleness threshold in minutes
 * @returns {object | null}
 */
export function readBridgeRecord(sessionId, pollCacheMinutes = 2) {
  const filePath = resolveBridgePath(sessionId);
  return readBridgeRecordFrom(filePath, pollCacheMinutes);
}

// ── Gate logic ────────────────────────────────────────────────────────────────

/**
 * Returns true if this record should trigger a handoff action.
 * A null record, a record without alert, or a disabled config → false.
 *
 * @param {object | null} record
 * @param {{ disabled: boolean }} config
 * @returns {boolean}
 */
export function shouldTrigger(record, config) {
  if (!record) return false;
  if (config && config.disabled) return false;
  return record.alert === true;
}

/**
 * Builds the action directive that the gate hook will act upon.
 *
 * @param {object | null} record
 * @param {{ mode: string, disabled: boolean, handoff_command?: string, handoff_target?: string }} config
 * @returns {{ action: string, mode: string, pct: number | null, threshold: number | null, sessionId: string | null, message: string, handoffCommand: string, handoffTarget: string }}
 */
export function buildDirective(record, config) {
  const handoffCommand = config?.handoff_command ?? "/codex:handoff";
  const handoffTarget = config?.handoff_target ?? "Codex";

  const noneDirective = {
    action: "none",
    mode: config ? config.mode : "shadow",
    pct: null,
    threshold: null,
    sessionId: null,
    message: "No handoff action needed.",
    handoffCommand,
    handoffTarget,
  };

  if (!shouldTrigger(record, config)) {
    return noneDirective;
  }

  const pct = record.pct ?? null;
  const threshold = record.threshold ?? null;
  const sessionId = record.session_id ?? null;
  const mode = config.mode;

  if (mode === "shadow") {
    return {
      action: "log",
      mode,
      pct,
      threshold,
      sessionId,
      message: `SHADOW: usage at ${pct}% (threshold ${threshold}%) — monitor only`,
      handoffCommand,
      handoffTarget,
    };
  }

  if (mode === "prompt") {
    return {
      action: "prompt",
      mode,
      pct,
      threshold,
      sessionId,
      message: `Context usage at ${pct}% (threshold ${threshold}%). Prepare handoff — run ${handoffCommand} to continue work in a new session.`,
      handoffCommand,
      handoffTarget,
    };
  }

  if (mode === "auto") {
    return {
      action: "handoff",
      mode,
      pct,
      threshold,
      sessionId,
      message: `Handoff guard: usage at ${pct}%. Initiating handoff to ${handoffTarget}. Run ${handoffCommand} to continue work.`,
      handoffCommand,
      handoffTarget,
    };
  }

  // Unknown mode — treat as shadow
  return {
    action: "log",
    mode,
    pct,
    threshold,
    sessionId,
    message: `Unknown mode "${mode}" — monitor only (usage ${pct}%)`,
    handoffCommand,
    handoffTarget,
  };
}

// ── Allowlist ─────────────────────────────────────────────────────────────────

/**
 * Returns true if the tool call should be allowed through even in drain/auto mode.
 * Only Bash tool calls are filtered; all other tools are not allowlisted.
 *
 * @param {string} toolName - e.g. "Bash", "Edit", "Write"
 * @param {object} toolInput - tool parameters, e.g. { command: "git status" }
 * @param {{ allowlist_extra?: string[] }} [config={}] - optional config with extra entries
 * @returns {boolean}
 */
export function isAllowlisted(toolName, toolInput, config = {}) {
  if (toolName !== "Bash") return false;

  const command =
    toolInput && typeof toolInput.command === "string"
      ? toolInput.command.trimStart()
      : "";

  // Extract first token only — prevents bypass via "git status && rm -rf /"
  const firstToken = command.split(/[\s;|&]+/)[0] ?? "";

  const extra = Array.isArray(config?.allowlist_extra) ? config.allowlist_extra : [];
  const effectiveList = [...HANDOFF_ALLOWLIST, ...extra];
  return effectiveList.includes(firstToken);
}
