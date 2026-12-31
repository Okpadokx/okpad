import type { Address, Hex } from "viem";
import { impersonationProblem, nameProblem, noteLaunch, rateLimitProblem, tickerProblem } from "./checks.js";
import { SITE_URL, XLAUNCH_ENABLED } from "./config.js";
import { launchWithOkSalt } from "./launch.js";
import { parseLaunchMention } from "./parse.js";
import { noteSpend, spendProblem } from "./spend.js";
import type { XLaunchStore } from "./store.js";
import type { XClient, XMention } from "./xapi.js";

export type HandleResult =
  | { status: "ignored"; reason: string }
  | { status: "rejected"; reason: string }
  | { status: "launched"; token: Address; reply: string };

export async function handleMention(
  mention: XMention,
  deps: {
    x: XClient;
    store: XLaunchStore;
    rpcUrl: string;
    privateKey: Hex;
    feeWallet: Address;
    enabled?: boolean;
    launch?: typeof launchWithOkSalt;
  },
): Promise<HandleResult> {
  const enabled = deps.enabled ?? XLAUNCH_ENABLED;
  if (!enabled) return { status: "ignored", reason: "X launch is off." };
  if (deps.store.seenPosts.includes(mention.id)) return { status: "ignored", reason: "Already handled." };

  const parsed = parseLaunchMention(mention.text, mention.imageUrl);
  if (!parsed) return { status: "ignored", reason: "Not a launch mention." };

  const reject = async (reason: string): Promise<HandleResult> => {
    deps.store.seenPosts.push(mention.id);
    await deps.x.reply(mention.id, reason);
    return { status: "rejected", reason };
  };

  const problem =
    nameProblem(parsed.name) ||
    tickerProblem(parsed.symbol) ||
    impersonationProblem(parsed.name, parsed.symbol) ||
    rateLimitProblem(deps.store.rates[mention.authorId]) ||
    spendProblem(deps.store);
  if (problem) return reject(problem);

  const launch = deps.launch ?? launchWithOkSalt;
  const launched = await launch({
    rpcUrl: deps.rpcUrl,
    privateKey: deps.privateKey,
    name: parsed.name,
    symbol: parsed.symbol,
    imageUrl: parsed.imageUrl,
    feeRecipient: deps.feeWallet,
  });

  deps.store.seenPosts.push(mention.id);
  deps.store.rates[mention.authorId] = noteLaunch(deps.store.rates[mention.authorId]);
  noteSpend(deps.store);
  deps.store.claims.push({
    token: launched.token,
    xUserId: mention.authorId,
    postId: mention.id,
    name: parsed.name,
    symbol: parsed.symbol,
    wallet: null,
    paidWei: "0",
  });

  const reply = `${parsed.name} (${parsed.symbol}) is live at ${launched.token}. Trade: ${SITE_URL}/token/${launched.token}`;
  await deps.x.reply(mention.id, reply);
  return { status: "launched", token: launched.token, reply };
}

export async function pollMentions(
  deps: Parameters<typeof handleMention>[1],
): Promise<HandleResult[]> {
  const mentions = await deps.x.listMentions();
  const out: HandleResult[] = [];
  for (const mention of mentions) out.push(await handleMention(mention, deps));
  return out;
}
