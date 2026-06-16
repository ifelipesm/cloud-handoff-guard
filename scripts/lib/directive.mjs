// Canonical directive format emitted by the gate hook to stdout (Camada 4)
// Claude Code PreToolUse hooks: any stdout content is shown as context to Claude.
// We use a structured JSON format so Claude can parse and act on it.

export const DIRECTIVE_VERSION = "1";

/**
 * Builds the structured directive JSON string to emit on stdout.
 * Used in "prompt" mode — tells Claude to prepare for handoff without blocking.
 *
 * @param {object} directive - result of buildDirective() from gate.mjs
 * @returns {string} - JSON string ready for process.stdout.write()
 */
export function formatDirectiveOutput(directive) {
  const handoffCommand = directive.handoffCommand ?? "/codex:handoff";
  const handoffTarget = directive.handoffTarget ?? "Codex";

  return JSON.stringify({
    handoff_guard: true,
    version: DIRECTIVE_VERSION,
    action: directive.action,        // "log" | "prompt" | "handoff"
    pct: directive.pct,
    threshold: directive.threshold,
    session_id: directive.sessionId,
    message: directive.message,
    suggested_command: handoffCommand,
    instructions: directive.action === "prompt"
      ? `Usage window is approaching the threshold. At a safe stopping point, run ${handoffCommand} to hand off remaining work to ${handoffTarget}.`
      : directive.action === "handoff"
      ? `Usage window has reached threshold. Block tool and run ${handoffCommand} to hand off to ${handoffTarget} immediately.`
      : null
  }, null, 2);
}

/**
 * Parses directive output from a gate hook stdout.
 * Returns null if stdout is not a valid handoff_guard directive.
 *
 * @param {string} stdout
 * @returns {object|null}
 */
export function parseDirectiveOutput(stdout) {
  try {
    const parsed = JSON.parse(stdout.trim());
    if (parsed && parsed.handoff_guard === true) return parsed;
    return null;
  } catch {
    return null;
  }
}
