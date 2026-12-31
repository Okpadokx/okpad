import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const workflow = readFileSync(new URL("../../../.github/workflows/security.yml", import.meta.url), "utf8");
const step = workflow.match(/      - name: Summarize Slither findings and gate on High\/Critical\n        shell: bash\n        run: \|\n((?:          .*\n)+)/);
const script = step?.[1].split("\n").filter(Boolean).map((line) => line.slice(10)).join("\n");

test("Slither summary enables pipefail", () => {
  assert.ok(script, "expected a Bash summary step");
  assert.match(script, /^set -o pipefail$/m);
  assert.match(script, /slither_summary\.py .*\| tee slither-summary\.md/);
});

test("Slither summary failure reaches the workflow", { skip: process.platform === "win32" }, () => {
  assert.ok(script);
  const dir = mkdtempSync(join(tmpdir(), "slither-gate-"));
  try {
    for (const status of [0, 7]) {
      const result = spawnSync("bash", ["-e", "-c", 'python() { printf "summary\\n"; return "$TEST_EXIT"; }\n' + script], {
        cwd: dir,
        env: { ...process.env, TEST_EXIT: String(status) },
        encoding: "utf8",
      });
      assert.ifError(result.error);
      assert.equal(result.status, status, result.stderr);
      assert.match(readFileSync(join(dir, "slither-summary.md"), "utf8"), /summary/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
