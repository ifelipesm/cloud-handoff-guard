import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

import { makeTempDir } from "./helpers.mjs";
import {
  parseCcusageBlocks,
  computeUsage,
  isBridgeFresh,
  buildBridgeRecord,
  resolveBridgePath,
  writeBridgeFile,
} from "../scripts/lib/bridge.mjs";

const FIXTURE = fs.readFileSync(
  path.join(import.meta.dirname, "fixtures", "ccusage-blocks.json"),
  "utf8"
);

// ── parseCcusageBlocks ────────────────────────────────────────────────────────

test("parseCcusageBlocks returns non-gap blocks with totalTokens and isActive", () => {
  const blocks = parseCcusageBlocks(FIXTURE);
  assert.ok(Array.isArray(blocks));
  // 5 blocks in fixture, 1 is a gap → 4 non-gap
  assert.equal(blocks.length, 4);
  const active = blocks.find((b) => b.isActive);
  assert.ok(active);
  assert.equal(active.totalTokens, 10728961);
});

test("parseCcusageBlocks with invalid JSON returns null", () => {
  assert.equal(parseCcusageBlocks("not json {{"), null);
});

test("parseCcusageBlocks without blocks array returns null", () => {
  assert.equal(parseCcusageBlocks(JSON.stringify({ foo: 1 })), null);
});

// ── computeUsage ──────────────────────────────────────────────────────────────

test("computeUsage uses historical max (excluding active) as the limit", () => {
  const blocks = parseCcusageBlocks(FIXTURE);
  const usage = computeUsage(blocks, null);
  assert.equal(usage.totalTokens, 10728961);
  assert.equal(usage.maxTokens, 25182267); // peak non-active, non-gap
  assert.equal(Math.round(usage.pct * 10) / 10, 42.6);
});

test("computeUsage honors budget_tokens override", () => {
  const blocks = parseCcusageBlocks(FIXTURE);
  const usage = computeUsage(blocks, 50000000);
  assert.equal(usage.maxTokens, 50000000);
  assert.equal(Math.round(usage.pct * 10) / 10, 21.5);
});

test("computeUsage excludes active from max and clamps pct at 100", () => {
  const blocks = [
    { totalTokens: 30000000, isActive: true },
    { totalTokens: 25000000, isActive: false },
  ];
  const usage = computeUsage(blocks, null);
  assert.equal(usage.maxTokens, 25000000); // active NOT used as denominator
  assert.equal(usage.pct, 100); // raw 120 clamped to 100
});

test("computeUsage returns null on cold start (no history, no budget)", () => {
  const blocks = [{ totalTokens: 5000000, isActive: true }];
  assert.equal(computeUsage(blocks, null), null);
});

test("computeUsage returns null when there is no active block", () => {
  const blocks = [{ totalTokens: 5000000, isActive: false }];
  assert.equal(computeUsage(blocks, null), null);
});

test("computeUsage returns null for empty or non-array input", () => {
  assert.equal(computeUsage([], null), null);
  assert.equal(computeUsage(null, null), null);
});

// ── isBridgeFresh ─────────────────────────────────────────────────────────────

test("isBridgeFresh returns false when the file does not exist", () => {
  const p = path.join(makeTempDir("hg-fresh-"), "missing.json");
  assert.equal(isBridgeFresh(p, 30000), false);
});

test("isBridgeFresh returns true for a just-written file within the window", () => {
  const p = path.join(makeTempDir("hg-fresh2-"), "b.json");
  fs.writeFileSync(p, "{}");
  assert.equal(isBridgeFresh(p, 30000), true);
});

test("isBridgeFresh returns false when the file is older than the window", () => {
  const p = path.join(makeTempDir("hg-fresh3-"), "b.json");
  fs.writeFileSync(p, "{}");
  const future = Date.now() + 60000; // pretend "now" is 60s later
  assert.equal(isBridgeFresh(p, 30000, future), false);
});

// ── buildBridgeRecord ─────────────────────────────────────────────────────────

test("buildBridgeRecord with pct 95 and threshold 90 sets alert: true", () => {
  const ccusageResult = { pct: 95, totalTokens: 23921000, maxTokens: 25180000 };
  const record = buildBridgeRecord("sess-abc", ccusageResult, 90);
  assert.equal(record.session_id, "sess-abc");
  assert.equal(record.pct, 95);
  assert.equal(record.threshold, 90);
  assert.equal(record.alert, true);
  assert.ok(record.timestamp);
});

test("buildBridgeRecord with pct 30 and threshold 90 sets alert: false", () => {
  const ccusageResult = { pct: 30, totalTokens: 7560000, maxTokens: 25180000 };
  const record = buildBridgeRecord("sess-abc", ccusageResult, 90);
  assert.equal(record.alert, false);
});

test("buildBridgeRecord with pct null sets alert: false", () => {
  const record = buildBridgeRecord("sess-abc", null, 90);
  assert.equal(record.pct, null);
  assert.equal(record.alert, false);
});

// ── writeBridgeFile ───────────────────────────────────────────────────────────

test("writeBridgeFile creates the file correctly in a temp dir", () => {
  const tmpDir = makeTempDir("handoff-bridge-test-");
  const filePath = path.join(tmpDir, "5h-usage-test.json");
  const record = {
    session_id: "test-session",
    timestamp: "2026-06-14T15:00:00.000Z",
    pct: 30.02,
    totalTokens: 7560000,
    maxTokens: 25180000,
    threshold: 90,
    alert: false,
  };
  writeBridgeFile(filePath, record);
  assert.ok(fs.existsSync(filePath), "bridge file should exist");
  assert.ok(!fs.existsSync(`${filePath}.tmp`), "tmp file should not remain");
  const contents = JSON.parse(fs.readFileSync(filePath, "utf8"));
  assert.equal(contents.session_id, "test-session");
  assert.equal(contents.pct, 30.02);
  assert.equal(contents.alert, false);
});

test("writeBridgeFile overwrites existing file correctly (Windows EPERM safety)", () => {
  const tmpDir = makeTempDir("handoff-bridge-overwrite-");
  const filePath = path.join(tmpDir, "5h-usage-overwrite.json");
  const record1 = { session_id: "s1", pct: 30, alert: false };
  const record2 = { session_id: "s1", pct: 95, alert: true };
  writeBridgeFile(filePath, record1);
  writeBridgeFile(filePath, record2);
  const contents = JSON.parse(fs.readFileSync(filePath, "utf8"));
  assert.equal(contents.pct, 95);
  assert.equal(contents.alert, true);
});

test("resolveBridgePath returns path with sanitized session_id", () => {
  const bridgePath = resolveBridgePath("abc-123_XYZ");
  assert.match(bridgePath, /5h-usage-abc-123_XYZ\.json$/);
});
