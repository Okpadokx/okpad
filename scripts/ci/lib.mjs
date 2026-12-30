/** Shared helpers for the CI guards. No dependencies: these scripts must run before any npm package is installed. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function git(repo, args, options = {}) {
  return execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });
}

/** Files of one commit or tree, read as data. Nothing from it is ever checked out or executed. */
export function treeAtRef(repo, ref) {
  const entries = new Map();
  for (const line of git(repo, ["ls-tree", "-r", "-z", ref]).split("\0")) {
    const m = /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]+)$/.exec(line);
    if (m) entries.set(m[4], { mode: m[1], type: m[2], oid: m[3] });
  }
  // All file contents at once: one git call instead of one per file.
  let blobs;
  const load = () => {
    blobs = new Map();
    const oids = [...new Set([...entries.values()].filter((e) => e.type === "blob" && e.mode !== "120000").map((e) => e.oid))];
    const out = git(repo, ["cat-file", "--batch"], { encoding: "buffer", input: Buffer.from(oids.join("\n") + "\n"), stdio: ["pipe", "pipe", "pipe"] });
    for (let at = 0; at < out.length; ) {
      const end = out.indexOf(10, at);
      const [oid, , size] = out.toString("latin1", at, end).split(" ");
      blobs.set(oid, out.subarray(end + 1, end + 1 + Number(size)));
      at = end + 2 + Number(size);
    }
  };
  return {
    list: () => [...entries.keys()].sort(),
    has: (file) => entries.has(file),
    mode: (file) => entries.get(file)?.mode,
    oid: (file) => entries.get(file)?.oid,
    read: (file) => {
      if (!blobs) load();
      return blobs.get(entries.get(file)?.oid)?.toString("utf8") ?? "";
    },
  };
}

/** The working copy: tracked files plus new files that are not ignored. */
export function workingTree(repo) {
  const files = git(repo, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
    .split("\0")
    .filter((f) => f && fs.existsSync(path.join(repo, f)) && fs.lstatSync(path.join(repo, f)).isFile());
  const set = new Set(files);
  return {
    list: () => [...set].sort(),
    has: (file) => set.has(file),
    read: (file) => (set.has(file) ? fs.readFileSync(path.join(repo, file), "utf8") : ""),
  };
}

/** Text that is safe to print in logs and summaries, whatever a pull request put in it. */
export function safe(text, max = 160) {
  return String(text).replace(/[^\w./@+:,()[\] -]/g, "?").slice(0, max);
}

export function option(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function isMain(meta) {
  return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(meta.url);
}
