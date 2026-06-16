import fs from "node:fs";
import path from "node:path";

const DEFAULTS = {
  disabled: false,
  mode: "shadow",
  usage_threshold: 90,
  budget_mode: "max",
  budget_tokens: null,
  refresh_seconds: 30,
  poll_cache_minutes: 2,
  // Generalisation (P1): configurable handoff target — defaults to codex
  handoff_command: "/codex:handoff",
  handoff_target: "Codex",
  allowlist_extra: [],
};

function resolveWorkspaceRoot(startDir) {
  let dir = path.resolve(startDir);
  while (true) {
    if (
      fs.existsSync(path.join(dir, ".git")) ||
      fs.existsSync(path.join(dir, "package.json"))
    ) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return startDir;
    dir = parent;
  }
}

function loadFileConfig(cwd) {
  try {
    const root = resolveWorkspaceRoot(cwd);
    const configPath = path.join(root, ".planning", "config.json");
    const raw = fs.readFileSync(configPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && parsed.handoff_guard) {
      return parsed.handoff_guard;
    }
  } catch {
    // silently ignore missing or malformed config
  }
  return {};
}

function applyEnvOverrides(config) {
  const result = { ...config };

  if (process.env.HANDOFF_GUARD_DISABLED === "1") {
    result.disabled = true;
  }

  if (process.env.HANDOFF_GUARD_MODE !== undefined) {
    const mode = process.env.HANDOFF_GUARD_MODE;
    if (mode === "shadow" || mode === "prompt" || mode === "auto") {
      result.mode = mode;
    }
  }

  if (process.env.HANDOFF_GUARD_THRESHOLD !== undefined) {
    const raw = Number(process.env.HANDOFF_GUARD_THRESHOLD);
    if (Number.isFinite(raw) && raw >= 1 && raw <= 100) {
      result.usage_threshold = raw;
    }
    // invalid value falls back to whatever is already in result (default or file)
  }

  if (process.env.HANDOFF_GUARD_COMMAND !== undefined) {
    const cmd = process.env.HANDOFF_GUARD_COMMAND.trim();
    if (cmd.length > 0) {
      result.handoff_command = cmd;
    }
  }

  if (process.env.HANDOFF_GUARD_TARGET !== undefined) {
    const target = process.env.HANDOFF_GUARD_TARGET.trim();
    if (target.length > 0) {
      result.handoff_target = target;
    }
  }

  return result;
}

export function loadConfig(cwd = process.cwd()) {
  const fileConfig = loadFileConfig(cwd);
  const merged = { ...DEFAULTS, ...fileConfig };
  return applyEnvOverrides(merged);
}
