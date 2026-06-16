import fs from "node:fs";

import { loadConfig } from "../scripts/lib/config.mjs";
import { formatDirectiveOutput } from "../scripts/lib/directive.mjs";
import { logError, logInfo } from "../scripts/lib/logger.mjs";
import {
  buildDirective,
  isAllowlisted,
  readBridgeRecord,
} from "../scripts/lib/gate.mjs";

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
  // 1. Read stdin (hook payload) — sync
  const payload = readHookPayload();

  // 2. Extract fields
  const toolName = payload.tool_name ?? "";
  const toolInput = payload.tool_input ?? {};
  const rawSessionId = payload.session_id || process.env.CLAUDE_SESSION_ID || "unknown";
  const sessionId = sanitizeSessionId(rawSessionId);

  // 3. Load config — if disabled, exit silently
  let config;
  try {
    config = loadConfig(process.cwd());
  } catch {
    process.exit(0);
  }

  if (config.disabled) {
    process.exit(0);
  }

  // 4. Read bridge record
  const record = readBridgeRecord(sessionId, config.poll_cache_minutes);

  // 5. Build directive
  const directive = buildDirective(record, config);

  // 6. Act on directive
  switch (directive.action) {
    case "none":
      // Nothing to do — allow tool normally
      process.exit(0);
      break;

    case "log":
      // Shadow mode — log and allow through (never blocks)
      logInfo(`SHADOW [${directive.pct}%] threshold reached — monitor only`);
      process.exit(0);
      break;

    case "prompt": {
      // Prompt mode — inject context for Claude but do NOT block the tool.
      // Uses PreToolUse envelope: permissionDecision=allow + additionalContext.
      if (isAllowlisted(toolName, toolInput, config)) {
        process.exit(0);
      }
      const promptOutput = {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "allow",
          // formatDirectiveOutput returns the structured handoff_guard JSON string
          additionalContext: formatDirectiveOutput(directive),
        },
      };
      process.stdout.write(JSON.stringify(promptOutput));
      process.exit(0);
      break;
    }

    case "handoff": {
      // Auto mode — block the tool unless it is allowlisted.
      // Uses PreToolUse envelope: permissionDecision=deny.
      if (isAllowlisted(toolName, toolInput, config)) {
        process.exit(0);
      }
      const denyOutput = {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: directive.message,
        },
      };
      process.stdout.write(JSON.stringify(denyOutput));
      process.exit(0);
      break;
    }

    default:
      // Unknown action — log and allow
      logInfo(`gate: unknown directive action "${directive.action}" — allowing`);
      process.exit(0);
      break;
  }
}

try {
  main();
} catch (err) {
  // Hook must never crash Claude Code — swallow all errors
  try {
    logError(`Unexpected error in gate hook: ${err.message}`);
  } catch {
    // ignore if logging itself fails
  }
  process.exit(0);
}
