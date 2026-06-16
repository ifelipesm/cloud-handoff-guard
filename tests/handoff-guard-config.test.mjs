import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

import { makeTempDir } from "./helpers.mjs";
import { loadConfig } from "../scripts/lib/config.mjs";

// Helper: temporarily set env vars, run fn(), then restore
function withEnv(vars, fn) {
  const ENV_KEYS = [
    "HANDOFF_GUARD_DISABLED",
    "HANDOFF_GUARD_MODE",
    "HANDOFF_GUARD_THRESHOLD",
    "HANDOFF_GUARD_COMMAND",
    "HANDOFF_GUARD_TARGET",
  ];
  const saved = {};
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  for (const [k, v] of Object.entries(vars)) {
    process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = saved[key];
      }
    }
  }
}

test("returns defaults when no file exists and no env vars set", () => {
  const tmpDir = makeTempDir("handoff-config-test-");

  const config = withEnv({}, () => loadConfig(tmpDir));

  assert.equal(config.disabled, false);
  assert.equal(config.mode, "shadow");
  assert.equal(config.usage_threshold, 90);
  assert.equal(config.budget_mode, "max");
  assert.equal(config.budget_tokens, null);
  assert.equal(config.poll_cache_minutes, 2);
});

test("HANDOFF_GUARD_DISABLED=1 results in disabled: true", () => {
  const tmpDir = makeTempDir("handoff-config-test-");

  const config = withEnv({ HANDOFF_GUARD_DISABLED: "1" }, () =>
    loadConfig(tmpDir)
  );

  assert.equal(config.disabled, true);
});

test("HANDOFF_GUARD_THRESHOLD=75 results in usage_threshold: 75", () => {
  const tmpDir = makeTempDir("handoff-config-test-");

  const config = withEnv({ HANDOFF_GUARD_THRESHOLD: "75" }, () =>
    loadConfig(tmpDir)
  );

  assert.equal(config.usage_threshold, 75);
});

test("HANDOFF_GUARD_THRESHOLD=invalid uses the default (90)", () => {
  const tmpDir = makeTempDir("handoff-config-test-");

  const config = withEnv({ HANDOFF_GUARD_THRESHOLD: "invalid" }, () =>
    loadConfig(tmpDir)
  );

  assert.equal(config.usage_threshold, 90);
});

test("loads .planning/config.json with handoff_guard section", () => {
  const tmpDir = makeTempDir("handoff-config-test-");
  const planningDir = path.join(tmpDir, ".planning");
  fs.mkdirSync(planningDir, { recursive: true });
  fs.writeFileSync(
    path.join(planningDir, "config.json"),
    JSON.stringify({
      handoff_guard: { mode: "auto", usage_threshold: 85 },
    }),
    "utf8"
  );

  const config = withEnv({}, () => loadConfig(tmpDir));

  assert.equal(config.mode, "auto");
  assert.equal(config.usage_threshold, 85);
  // Defaults are still applied for unspecified keys
  assert.equal(config.disabled, false);
  assert.equal(config.budget_mode, "max");
});

test("env vars have priority over .planning/config.json", () => {
  const tmpDir = makeTempDir("handoff-config-test-");
  const planningDir = path.join(tmpDir, ".planning");
  fs.mkdirSync(planningDir, { recursive: true });
  fs.writeFileSync(
    path.join(planningDir, "config.json"),
    JSON.stringify({
      handoff_guard: { mode: "auto", usage_threshold: 85 },
    }),
    "utf8"
  );

  const config = withEnv(
    { HANDOFF_GUARD_THRESHOLD: "60", HANDOFF_GUARD_MODE: "prompt" },
    () => loadConfig(tmpDir)
  );

  assert.equal(config.usage_threshold, 60);
  assert.equal(config.mode, "prompt");
});

test("loadConfig default includes refresh_seconds = 30", () => {
  const config = loadConfig(makeTempDir("hg-config-refresh-"));
  assert.equal(config.refresh_seconds, 30);
});

// ── P1: generalização (handoff_command / handoff_target / allowlist_extra) ───

test("default handoff_command is '/codex:handoff'", () => {
  const config = withEnv({}, () => loadConfig(makeTempDir("hg-cmd-default-")));
  assert.equal(config.handoff_command, "/codex:handoff");
});

test("default handoff_target is 'Codex'", () => {
  const config = withEnv({}, () => loadConfig(makeTempDir("hg-target-default-")));
  assert.equal(config.handoff_target, "Codex");
});

test("default allowlist_extra is an empty array", () => {
  const config = withEnv({}, () => loadConfig(makeTempDir("hg-allowlist-default-")));
  assert.deepEqual(config.allowlist_extra, []);
});

test("HANDOFF_GUARD_COMMAND overrides handoff_command", () => {
  const config = withEnv(
    { HANDOFF_GUARD_COMMAND: "/myagent:continue" },
    () => loadConfig(makeTempDir("hg-cmd-env-"))
  );
  assert.equal(config.handoff_command, "/myagent:continue");
});

test("HANDOFF_GUARD_TARGET overrides handoff_target", () => {
  const config = withEnv(
    { HANDOFF_GUARD_TARGET: "MyAgent" },
    () => loadConfig(makeTempDir("hg-target-env-"))
  );
  assert.equal(config.handoff_target, "MyAgent");
});

test("file config overrides handoff_command and handoff_target", () => {
  const tmpDir = makeTempDir("hg-cmd-file-");
  const planningDir = path.join(tmpDir, ".planning");
  fs.mkdirSync(planningDir, { recursive: true });
  fs.writeFileSync(
    path.join(planningDir, "config.json"),
    JSON.stringify({
      handoff_guard: {
        handoff_command: "/cursor:continue",
        handoff_target: "Cursor",
        allowlist_extra: ["cursor"],
      },
    }),
    "utf8"
  );

  const config = withEnv({}, () => loadConfig(tmpDir));

  assert.equal(config.handoff_command, "/cursor:continue");
  assert.equal(config.handoff_target, "Cursor");
  assert.deepEqual(config.allowlist_extra, ["cursor"]);
});

test("env HANDOFF_GUARD_COMMAND has priority over file config", () => {
  const tmpDir = makeTempDir("hg-cmd-priority-");
  const planningDir = path.join(tmpDir, ".planning");
  fs.mkdirSync(planningDir, { recursive: true });
  fs.writeFileSync(
    path.join(planningDir, "config.json"),
    JSON.stringify({ handoff_guard: { handoff_command: "/file:command" } }),
    "utf8"
  );

  const config = withEnv(
    { HANDOFF_GUARD_COMMAND: "/env:command" },
    () => loadConfig(tmpDir)
  );

  assert.equal(config.handoff_command, "/env:command");
});
