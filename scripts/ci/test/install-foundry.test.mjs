import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const installer = path.join(repo, "scripts/ci/install-foundry.sh");

test("all seven Foundry CI jobs use the fixed-release installer, not the moving bootstrap", () => {
  for (const [file, count] of [["ci.yml", 2], ["security.yml", 5]]) {
    const workflow = readFileSync(path.join(repo, ".github/workflows", file), "utf8");
    assert.equal((workflow.match(/run: bash scripts\/ci\/install-foundry\.sh/g) || []).length, count);
    assert.doesNotMatch(workflow, /foundry-rs\/foundry-toolchain@/);
  }
});

test("the installer rejects a corrupted download without extracting or exposing binaries", (t) => {
  if (process.platform !== "linux" || process.arch !== "x64") {
    t.skip("installer targets the Linux x86_64 CI runner");
    return;
  }
  const dir = mkdtempSync(path.join(tmpdir(), "okpad-foundry-test-"));
  try {
    const githubPath = path.join(dir, "github-path");
    writeFileSync(githubPath, "");
    writeFileSync(path.join(dir, "curl"), `#!/usr/bin/env bash
set -euo pipefail
while [[ "$1" != --output ]]; do shift; done
shift
printf 'corrupted bytes' > "$1"
`, { mode: 0o755 });
    const result = spawnSync("bash", [installer], {
      env: { ...process.env, PATH: dir + path.delimiter + process.env.PATH, RUNNER_TEMP: dir, GITHUB_PATH: githubPath },
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /FAILED|did NOT match/);
    assert.equal(readFileSync(githubPath, "utf8"), "");
    const installDir = readdirSync(dir).find((name) => name.startsWith("okpad-foundry."));
    assert.ok(installDir, "test reached archive validation");
    assert.deepEqual(readdirSync(path.join(dir, installDir)), ["foundry_v1.10.1_linux_amd64.tar.gz"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
