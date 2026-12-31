/**
 * The contracts of one commit in a folder of their own, so a deployment and every later check compile the same thing.
 *
 * Everything comes from git: the sources from the commit, the two libraries from the commits it pins. Nothing is taken
 * from the working folder, so local edits, symlinks and other library versions can't get in. Import paths are not
 * searched for: which nested libraries a checkout has would otherwise change the metadata hash at the end of the code.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const BUILD_ENV = { FOUNDRY_AUTO_DETECT_REMAPPINGS: "false", FOUNDRY_PROFILE: "default" };
const LIBRARIES = ["forge-std", "openzeppelin-contracts"];

export const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** forge and cast from ~/.foundry/bin, or else from PATH. */
export const tool = (name) => {
  const own = path.join(process.env.HOME ?? "", ".foundry/bin", name);
  return fs.existsSync(own) ? own : name;
};

function unpack(dir, commit, paths, into) {
  fs.mkdirSync(into, { recursive: true });
  const tar = execFileSync("git", ["-C", dir, "archive", "--format=tar", commit, ...paths], { maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });
  execFileSync("tar", ["xf", "-", "-C", into], { input: tar });
}

/** Writes the source of `commit` into `into` and returns the library commits used. */
export function exportSource(commit, into, repo = REPO) {
  unpack(repo, commit, ["contracts/src", "contracts/script", "contracts/foundry.toml", "contracts/remappings.txt", "deployments"], into);
  const used = {};
  for (const name of LIBRARIES) {
    const place = `contracts/lib/${name}`;
    const pinned = git(repo, "rev-parse", "--verify", `${commit}:${place}`);
    const lib = path.join(repo, place);
    try {
      // Without its own .git the folder would answer for the repository around it.
      if (!fs.existsSync(path.join(lib, ".git"))) throw new Error("not checked out");
      git(lib, "cat-file", "-e", `${pinned}^{commit}`);
    } catch {
      throw new Error(`${place} is not at the pinned commit ${pinned.slice(0, 10)}. Run: git submodule update --init ${LIBRARIES.map((l) => "contracts/lib/" + l).join(" ")}`);
    }
    unpack(lib, pinned, [], path.join(into, place));
    used[name] = pinned;
  }
  return used;
}
