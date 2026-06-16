import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Creates a temporary directory with a unique name.
 * Returns the absolute path of the created directory.
 *
 * @param {string} [prefix="handoff-guard-test-"]
 * @returns {string}
 */
export function makeTempDir(prefix = "handoff-guard-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
