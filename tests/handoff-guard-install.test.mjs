import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const PLUGIN_DIR = path.resolve(
  import.meta.dirname ?? path.dirname(new URL(import.meta.url).pathname),
  ".."
);

const HOOKS_JSON = path.join(PLUGIN_DIR, "hooks", "hooks.json");

// ── T3: hooks.json structure validation ─────────────────────────────────────

test("hooks.json exists", () => {
  assert.ok(
    fs.existsSync(HOOKS_JSON),
    `hooks.json not found at ${HOOKS_JSON}`
  );
});

test("hooks.json is valid JSON", () => {
  const raw = fs.readFileSync(HOOKS_JSON, "utf8");
  assert.doesNotThrow(() => JSON.parse(raw), "hooks.json must be valid JSON");
});

test("hooks.json has PostToolUse entry", () => {
  const hooks = JSON.parse(fs.readFileSync(HOOKS_JSON, "utf8"));
  assert.ok(hooks.hooks?.PostToolUse, "Missing hooks.PostToolUse");
  assert.ok(
    Array.isArray(hooks.hooks.PostToolUse),
    "PostToolUse must be an array"
  );
  assert.ok(hooks.hooks.PostToolUse.length > 0, "PostToolUse array is empty");
});

test("hooks.json has PreToolUse entry", () => {
  const hooks = JSON.parse(fs.readFileSync(HOOKS_JSON, "utf8"));
  assert.ok(hooks.hooks?.PreToolUse, "Missing hooks.PreToolUse");
  assert.ok(
    Array.isArray(hooks.hooks.PreToolUse),
    "PreToolUse must be an array"
  );
  assert.ok(hooks.hooks.PreToolUse.length > 0, "PreToolUse array is empty");
});

test("PostToolUse command references bridge-writer.mjs", () => {
  const hooks = JSON.parse(fs.readFileSync(HOOKS_JSON, "utf8"));
  const entry = hooks.hooks.PostToolUse[0];
  const cmd = entry?.hooks?.[0]?.command ?? "";
  assert.ok(
    cmd.includes("bridge-writer.mjs"),
    `PostToolUse command should reference bridge-writer.mjs, got: ${cmd}`
  );
});

test("PreToolUse command references gate.mjs", () => {
  const hooks = JSON.parse(fs.readFileSync(HOOKS_JSON, "utf8"));
  const entry = hooks.hooks.PreToolUse[0];
  const cmd = entry?.hooks?.[0]?.command ?? "";
  assert.ok(
    cmd.includes("gate.mjs"),
    `PreToolUse command should reference gate.mjs, got: ${cmd}`
  );
});

test("bridge-writer.mjs file exists on disk", () => {
  const hookFile = path.join(PLUGIN_DIR, "hooks", "bridge-writer.mjs");
  assert.ok(
    fs.existsSync(hookFile),
    `bridge-writer.mjs not found at ${hookFile}`
  );
});

test("gate.mjs hook file exists on disk", () => {
  const hookFile = path.join(PLUGIN_DIR, "hooks", "gate.mjs");
  assert.ok(fs.existsSync(hookFile), `gate.mjs not found at ${hookFile}`);
});

test("PostToolUse entry has a timeout field", () => {
  const hooks = JSON.parse(fs.readFileSync(HOOKS_JSON, "utf8"));
  const inner = hooks.hooks.PostToolUse[0]?.hooks?.[0];
  assert.ok(
    typeof inner?.timeout === "number" && inner.timeout > 0,
    "PostToolUse hook entry should have a numeric timeout"
  );
});

test("PreToolUse entry has a timeout field", () => {
  const hooks = JSON.parse(fs.readFileSync(HOOKS_JSON, "utf8"));
  const inner = hooks.hooks.PreToolUse[0]?.hooks?.[0];
  assert.ok(
    typeof inner?.timeout === "number" && inner.timeout > 0,
    "PreToolUse hook entry should have a numeric timeout"
  );
});

test("hook type is 'command' for both entries", () => {
  const hooks = JSON.parse(fs.readFileSync(HOOKS_JSON, "utf8"));
  const postType = hooks.hooks.PostToolUse[0]?.hooks?.[0]?.type;
  const preType = hooks.hooks.PreToolUse[0]?.hooks?.[0]?.type;
  assert.equal(postType, "command", "PostToolUse hook type must be 'command'");
  assert.equal(preType, "command", "PreToolUse hook type must be 'command'");
});
