import { revalidateTag, unstable_cache } from "next/cache.js";
import { withDeadline } from "./deadline.ts";
import { getModerationStore } from "./moderation.ts";
import { mergeControls, parseEnvControl, parseSiteControl, type SiteControl, type SiteStatus } from "./siteControl.ts";

const TAG = "site-control";
const DOC = "site-control";
const MEMORY_MS = 5_000;
const READ_BUDGET_MS = 1_500;

// All server instances share this copy, and a change clears it at once. Reading storage for every visitor
// would use up the free plan of Vercel Blob or Upstash.
const readShared = unstable_cache(
  async () => {
    const store = getModerationStore();
    if (!store) throw new Error("Storage is not set up");
    const text = await store.readDoc(DOC);
    // A missing document is an answer: nothing was ever set.
    return { control: text ? parseSiteControl(JSON.parse(text)) : null };
  },
  ["site-control-v1"],
  { tags: [TAG], revalidate: 5 * 60 },
);

let memory: { control: SiteControl | null; until: number } | null = null;
let inflight: Promise<void> | null = null;

function refresh(): Promise<void> {
  inflight ??= readShared()
    .then(({ control }) => {
      // Never go back to an older state, for example from a slow read that started before a change.
      if (memory?.control && (control?.updatedAt ?? 0) < memory.control.updatedAt) memory = { ...memory, until: Date.now() + MEMORY_MS };
      else memory = { control, until: Date.now() + MEMORY_MS };
    })
    .catch(() => {
      if (memory) memory = { ...memory, until: Date.now() + MEMORY_MS };
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Current state. When storage fails, the last state this server knew, or `known: false`. */
export async function readSiteStatus(): Promise<SiteStatus> {
  const env = parseEnvControl(process.env.OKPAD_SITE_CONTROL);
  // Without storage the settings are the whole truth, so removing them there also lifts the pause.
  if (!getModerationStore()) return { ...mergeControls(null, env), known: true };
  if (!memory || memory.until <= Date.now()) await withDeadline(refresh(), READ_BUDGET_MS, "Site status").catch(() => undefined);
  return { ...mergeControls(memory?.control ?? null, env), known: memory !== null };
}

/** Saves a state the owner signed. False when a newer one is stored already. */
export async function saveSiteControl(control: SiteControl): Promise<boolean> {
  const store = getModerationStore();
  if (!store) throw new Error("Storage is not set up");
  const text = await store.readDoc(DOC);
  let current: SiteControl | null = null;
  try {
    current = text ? parseSiteControl(JSON.parse(text)) : null;
  } catch {
    // A damaged document is replaced.
  }
  if (current && current.updatedAt >= control.updatedAt) return false;
  await store.writeDoc(DOC, JSON.stringify(control));
  revalidateTag(TAG);
  // Expired on purpose: the next status request then writes the shared copy again, so other servers have the
  // change even if storage fails right after it.
  memory = { control, until: 0 };
  return true;
}
