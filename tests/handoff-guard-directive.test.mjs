import test from "node:test";
import assert from "node:assert/strict";

import {
  formatDirectiveOutput,
  parseDirectiveOutput,
  DIRECTIVE_VERSION,
} from "../scripts/lib/directive.mjs";

// ── formatDirectiveOutput ─────────────────────────────────────────────────────

test("formatDirectiveOutput with action=prompt produces valid JSON with handoff_guard: true", () => {
  const directive = {
    action: "prompt",
    pct: 92,
    threshold: 90,
    sessionId: "sess-abc",
    message: "Usage at 92%",
  };

  const output = formatDirectiveOutput(directive);
  const parsed = JSON.parse(output);

  assert.equal(parsed.handoff_guard, true);
  assert.equal(parsed.action, "prompt");
  assert.equal(parsed.pct, 92);
  assert.equal(parsed.threshold, 90);
  assert.equal(parsed.session_id, "sess-abc");
  assert.equal(parsed.version, DIRECTIVE_VERSION);
  assert.equal(parsed.suggested_command, "/codex:handoff");
});

test("formatDirectiveOutput result can be parsed back correctly", () => {
  const directive = {
    action: "prompt",
    pct: 92,
    threshold: 90,
    sessionId: "sess-round-trip",
    message: "Round trip test",
  };

  const output = formatDirectiveOutput(directive);
  // Should not throw
  const parsed = JSON.parse(output);

  assert.equal(typeof parsed, "object");
  assert.equal(parsed.action, "prompt");
  assert.equal(parsed.pct, 92);
});

test("formatDirectiveOutput with action=prompt has non-null instructions", () => {
  const directive = {
    action: "prompt",
    pct: 91,
    threshold: 90,
    sessionId: "sess-prompt",
    message: "Prompt message",
  };

  const output = formatDirectiveOutput(directive);
  const parsed = JSON.parse(output);

  assert.notEqual(parsed.instructions, null);
  assert.equal(typeof parsed.instructions, "string");
  assert.ok(parsed.instructions.length > 0);
});

test("formatDirectiveOutput with action=log has instructions: null", () => {
  const directive = {
    action: "log",
    pct: 50,
    threshold: 90,
    sessionId: "sess-log",
    message: "Log message",
  };

  const output = formatDirectiveOutput(directive);
  const parsed = JSON.parse(output);

  assert.equal(parsed.instructions, null);
});

// ── parseDirectiveOutput ──────────────────────────────────────────────────────

test("parseDirectiveOutput with valid handoff_guard JSON returns the parsed object", () => {
  const directive = {
    action: "handoff",
    pct: 95,
    threshold: 90,
    sessionId: "sess-parse",
    message: "Handoff now",
  };

  const stdout = formatDirectiveOutput(directive);
  const result = parseDirectiveOutput(stdout);

  assert.ok(result !== null);
  assert.equal(result.handoff_guard, true);
  assert.equal(result.action, "handoff");
  assert.equal(result.pct, 95);
});

test("parseDirectiveOutput with arbitrary JSON without handoff_guard flag returns null", () => {
  const stdout = JSON.stringify({ foo: "bar", some: "data" });
  const result = parseDirectiveOutput(stdout);

  assert.equal(result, null);
});

test("parseDirectiveOutput with invalid (non-JSON) string returns null", () => {
  const result = parseDirectiveOutput("this is not json {{ broken");

  assert.equal(result, null);
});

// ── P1: generalização (handoffCommand / handoffTarget) ───────────────────────

test("formatDirectiveOutput uses custom handoffCommand when provided", () => {
  const directive = {
    action: "prompt",
    pct: 91,
    threshold: 90,
    sessionId: "sess-custom",
    message: "Custom command test",
    handoffCommand: "/myagent:continue",
    handoffTarget: "MyAgent",
  };

  const output = formatDirectiveOutput(directive);
  const parsed = JSON.parse(output);

  assert.equal(parsed.suggested_command, "/myagent:continue");
  assert.ok(parsed.instructions.includes("MyAgent"), `instructions should mention 'MyAgent', got: ${parsed.instructions}`);
});

test("formatDirectiveOutput falls back to '/codex:handoff' when handoffCommand absent", () => {
  const directive = {
    action: "prompt",
    pct: 91,
    threshold: 90,
    sessionId: "sess-fallback",
    message: "Fallback test",
    // no handoffCommand
  };

  const output = formatDirectiveOutput(directive);
  const parsed = JSON.parse(output);

  assert.equal(parsed.suggested_command, "/codex:handoff");
});

test("formatDirectiveOutput handoff action instructions mention handoffTarget", () => {
  const directive = {
    action: "handoff",
    pct: 95,
    threshold: 90,
    sessionId: "sess-handoff",
    message: "Block now",
    handoffCommand: "/cursor:continue",
    handoffTarget: "Cursor",
  };

  const output = formatDirectiveOutput(directive);
  const parsed = JSON.parse(output);

  assert.ok(parsed.instructions.includes("Cursor"), `instructions should mention 'Cursor', got: ${parsed.instructions}`);
  assert.equal(parsed.suggested_command, "/cursor:continue");
});
