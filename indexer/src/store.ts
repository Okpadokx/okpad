/**
 * Crash-safe JSON checkpoint storage. Writes go to a temp file in the same
 * directory and are renamed over the target, so a crash never leaves a
 * half-written state file.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { STATE_VERSION, type IndexerState } from "./state.js";

export async function loadState(path: string): Promise<IndexerState | null> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const parsed = JSON.parse(raw) as IndexerState;
  if (parsed.version !== STATE_VERSION) {
    throw new Error("Unsupported state version " + String(parsed.version) + " in " + path);
  }
  if (!Array.isArray(parsed.events) || typeof parsed.cursor !== "object") {
    throw new Error("Corrupt indexer state in " + path);
  }
  return parsed;
}

export async function saveState(path: string, state: IndexerState): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = path + ".tmp-" + process.pid;
  await writeFile(tmp, JSON.stringify(state, null, 2) + "\n", "utf8");
  await rename(tmp, path);
}
