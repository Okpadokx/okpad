import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const root = path.resolve(import.meta.dirname, "..");
const abiSource = fs.readFileSync(path.join(root, "lib/abi.ts"), "utf8");
const transpiled = ts.transpileModule(abiSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const tmp = path.join(root, "scripts/.abi-check-tmp.mjs");
fs.writeFileSync(tmp, transpiled);
const frontend = await import(`${pathToFileURL(tmp).href}?t=${Date.now()}`);
fs.unlinkSync(tmp);

const contracts = {
  launchpadAbi: "DirectLaunchFactory",
  feeRouterAbi: "FeeRouter",
  lpLockerAbi: "LpLocker",
};

function signature(item) {
  const inputs = (item.inputs || []).map((input) => input.type).join(",");
  return `${item.type}:${item.name}(${inputs})`;
}

let failed = false;
for (const [exportName, contract] of Object.entries(contracts)) {
  const artifactPath = path.join(root, "../contracts/out", `${contract}.sol`, `${contract}.json`);
  if (!fs.existsSync(artifactPath)) {
    console.error(`missing artifact ${artifactPath}`);
    failed = true;
    continue;
  }
  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
  const compiled = new Map(artifact.abi.filter((item) => item.name).map((item) => [signature(item), item]));
  for (const item of frontend[exportName]) {
    const key = signature(item);
    const match = compiled.get(key);
    if (!match) {
      console.error(`${contract} missing ${key}`);
      failed = true;
      continue;
    }
    if (item.type === "function") {
      const compiledOut = (match.outputs || []).map((output) => output.type).join(",");
      const frontendOut = (item.outputs || []).map((output) => output.type).join(",");
      if (compiledOut !== frontendOut) {
        console.error(`${contract}.${item.name} output mismatch compiled=${compiledOut} frontend=${frontendOut}`);
        failed = true;
      }
      if ((match.stateMutability || "") !== (item.stateMutability || "")) {
        console.error(`${contract}.${item.name} mutability mismatch`);
        failed = true;
      }
    }
    console.log(`${contract} ${key}`);
  }
}

const launchArtifact = JSON.parse(
  fs.readFileSync(path.join(root, "../contracts/out/DirectLaunchFactory.sol/DirectLaunchFactory.json"), "utf8"),
);
const launch = launchArtifact.abi.find((item) => item.type === "function" && item.name === "launch");
const expected = ["string", "string", "string", "address", "uint8", "bytes32", "uint256"];
const actual = launch.inputs.map((input) => input.type);
if (JSON.stringify(actual) !== JSON.stringify(expected)) {
  console.error("launch ABI mismatch", actual, expected);
  failed = true;
}
const launchQuoted = launchArtifact.abi.find((item) => item.type === "function" && item.name === "launchQuoted");
const expectedQuoted = ["string", "string", "string", "address", "uint8", "bytes32", "uint256", "address", "uint16", "uint256"];
const actualQuoted = launchQuoted?.inputs.map((input) => input.type) ?? [];
if (JSON.stringify(actualQuoted) !== JSON.stringify(expectedQuoted)) {
  console.error("launchQuoted ABI mismatch", actualQuoted, expectedQuoted);
  failed = true;
}

if (failed) process.exit(1);
console.log("ABI sync check passed");
