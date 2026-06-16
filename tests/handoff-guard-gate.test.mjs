import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

import { makeTempDir } from "./helpers.mjs";
import {
  buildDirective,
  isAllowlisted,
  isStale,
  readBridgeRecordFrom,
  shouldTrigger,
} from "../scripts/lib/gate.mjs";

// ── isStale ───────────────────────────────────────────────────────────────────

test("isStale with record 1 minute old and poll_cache_minutes=2 → false", () => {
  const record = {
    timestamp: new Date(Date.now() - 60_000).toISOString(),
  };
  assert.equal(isStale(record, 2), false);
});

test("isStale with record 3 minutes old and poll_cache_minutes=2 → true", () => {
  const record = {
    timestamp: new Date(Date.now() - 3 * 60_000).toISOString(),
  };
  assert.equal(isStale(record, 2), true);
});

test("isStale with record missing timestamp → true (defensive)", () => {
  const record = { session_id: "abc", pct: 50 };
  assert.equal(isStale(record, 2), true);
});

// ── shouldTrigger ─────────────────────────────────────────────────────────────

test("shouldTrigger with record.alert=true and config.disabled=false → true", () => {
  const record = { alert: true };
  const config = { disabled: false };
  assert.equal(shouldTrigger(record, config), true);
});

test("shouldTrigger with record null → false", () => {
  const config = { disabled: false };
  assert.equal(shouldTrigger(null, config), false);
});

test("shouldTrigger with config.disabled=true → false", () => {
  const record = { alert: true };
  const config = { disabled: true };
  assert.equal(shouldTrigger(record, config), false);
});

// ── buildDirective ────────────────────────────────────────────────────────────

test("buildDirective with record null → action: 'none'", () => {
  const config = { mode: "shadow", disabled: false };
  const directive = buildDirective(null, config);
  assert.equal(directive.action, "none");
});

test("buildDirective with alert=true and mode='shadow' → action: 'log'", () => {
  const record = { alert: true, pct: 92, threshold: 90, session_id: "s1" };
  const config = { mode: "shadow", disabled: false };
  const directive = buildDirective(record, config);
  assert.equal(directive.action, "log");
  assert.equal(directive.mode, "shadow");
  assert.equal(directive.pct, 92);
  assert.equal(directive.threshold, 90);
  assert.equal(directive.sessionId, "s1");
});

test("buildDirective with alert=true and mode='prompt' → action: 'prompt'", () => {
  const record = { alert: true, pct: 91, threshold: 90, session_id: "s2" };
  const config = { mode: "prompt", disabled: false };
  const directive = buildDirective(record, config);
  assert.equal(directive.action, "prompt");
  assert.equal(directive.mode, "prompt");
});

test("buildDirective with alert=true and mode='auto' → action: 'handoff'", () => {
  const record = { alert: true, pct: 95, threshold: 90, session_id: "s3" };
  const config = { mode: "auto", disabled: false };
  const directive = buildDirective(record, config);
  assert.equal(directive.action, "handoff");
  assert.equal(directive.mode, "auto");
  assert.ok(directive.message.includes("95%"));
});

// ── isAllowlisted ─────────────────────────────────────────────────────────────

test("isAllowlisted for Bash with 'git status' → true", () => {
  assert.equal(isAllowlisted("Bash", { command: "git status" }), true);
});

test("isAllowlisted for Bash with 'npm install' → false", () => {
  assert.equal(isAllowlisted("Bash", { command: "npm install" }), false);
});

test("isAllowlisted for Edit (non-Bash) → false", () => {
  assert.equal(isAllowlisted("Edit", { command: "git status" }), false);
});

// Additional allowlist coverage
test("isAllowlisted for Bash with 'codex run' → true", () => {
  assert.equal(isAllowlisted("Bash", { command: "codex run something" }), true);
});

test("isAllowlisted for Bash with 'node scripts/foo.mjs' → true", () => {
  assert.equal(isAllowlisted("Bash", { command: "node scripts/foo.mjs" }), true);
});

test("isAllowlisted for Write tool → false", () => {
  assert.equal(isAllowlisted("Write", {}), false);
});

// ── readBridgeRecordFrom ──────────────────────────────────────────────────────

test("readBridgeRecordFrom with stale file → null", () => {
  const tmpDir = makeTempDir("handoff-gate-stale-");
  const filePath = path.join(tmpDir, "5h-usage-stale.json");

  // Write a record timestamped 10 minutes ago (stale relative to 2-minute window)
  const staleRecord = {
    session_id: "stale-session",
    timestamp: new Date(Date.now() - 10 * 60_000).toISOString(),
    pct: 92,
    threshold: 90,
    alert: true,
  };
  fs.writeFileSync(filePath, JSON.stringify(staleRecord), "utf8");

  const result = readBridgeRecordFrom(filePath, 2);
  assert.equal(result, null);
});

// ── P1: buildDirective propaga handoffCommand / handoffTarget ─────────────────

test("buildDirective propagates handoff_command from config to directive", () => {
  const record = { alert: true, pct: 92, threshold: 90, session_id: "s-cmd" };
  const config = { mode: "prompt", disabled: false, handoff_command: "/myagent:continue", handoff_target: "MyAgent" };
  const directive = buildDirective(record, config);
  assert.equal(directive.handoffCommand, "/myagent:continue");
  assert.equal(directive.handoffTarget, "MyAgent");
});

test("buildDirective uses default handoffCommand when config has none", () => {
  const record = { alert: true, pct: 92, threshold: 90, session_id: "s-default" };
  const config = { mode: "prompt", disabled: false };
  const directive = buildDirective(record, config);
  assert.equal(directive.handoffCommand, "/codex:handoff");
  assert.equal(directive.handoffTarget, "Codex");
});

test("buildDirective auto mode message references handoff_target", () => {
  const record = { alert: true, pct: 95, threshold: 90, session_id: "s-auto" };
  const config = { mode: "auto", disabled: false, handoff_command: "/cursor:go", handoff_target: "Cursor" };
  const directive = buildDirective(record, config);
  assert.ok(directive.message.includes("Cursor"), `message should mention 'Cursor', got: ${directive.message}`);
});

// ── P1: isAllowlisted aceita allowlist_extra via config ───────────────────────

test("isAllowlisted allows extra command from config.allowlist_extra", () => {
  const config = { allowlist_extra: ["cursor"] };
  assert.equal(isAllowlisted("Bash", { command: "cursor run" }, config), true);
});

test("isAllowlisted with allowlist_extra: [] does not expand allowlist", () => {
  const config = { allowlist_extra: [] };
  assert.equal(isAllowlisted("Bash", { command: "npm install" }, config), false);
});

test("isAllowlisted without config arg still works (backward compat)", () => {
  assert.equal(isAllowlisted("Bash", { command: "git status" }), true);
  assert.equal(isAllowlisted("Bash", { command: "npm install" }), false);
});

test("readBridgeRecordFrom with recent valid file → record object", () => {
  const tmpDir = makeTempDir("handoff-gate-fresh-");
  const filePath = path.join(tmpDir, "5h-usage-fresh.json");

  // Write a record timestamped 30 seconds ago (fresh)
  const freshRecord = {
    session_id: "fresh-session",
    timestamp: new Date(Date.now() - 30_000).toISOString(),
    pct: 93,
    threshold: 90,
    alert: true,
  };
  fs.writeFileSync(filePath, JSON.stringify(freshRecord), "utf8");

  const result = readBridgeRecordFrom(filePath, 2);
  assert.ok(result !== null, "expected a record object, got null");
  assert.equal(result.session_id, "fresh-session");
  assert.equal(result.pct, 93);
  assert.equal(result.alert, true);
});
