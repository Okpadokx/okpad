"use client";

import { plainActionError } from "@/lib/formErrors";

import { useCallback, useEffect, useState } from "react";
import Link from "@/components/LocaleLink";
import type { Address } from "viem";
import { useWalletSession } from "@/components/WalletSession";
import {
  MAX_COMMENT_LENGTH,
  buildCommentSignMessage,
  type TokenComment,
} from "@/lib/comments";
import { shortAddr } from "@/lib/format";
import { signOkpadMessage } from "@/lib/txGuard";
import { T } from "@/components/T";
import { en } from "@/messages/en";
import { useLocale } from "@/components/LocaleProvider";

function randomNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function formatCommentTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function TokenComments({ tokenAddress }: { tokenAddress: Address }) {
  const { tx } = useLocale();
  const wallet = useWalletSession();
  const [comments, setComments] = useState<TokenComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [permanent, setPermanent] = useState(true);
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const loadComments = useCallback(async () => {
    try {
      const res = await fetch(`/api/comments?token=${encodeURIComponent(tokenAddress)}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Comments unavailable");
      const data = (await res.json()) as { comments?: TokenComment[]; permanent?: boolean };
      setComments(Array.isArray(data.comments) ? data.comments : []);
      setPermanent(data.permanent !== false);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [tokenAddress]);

  useEffect(() => {
    setLoading(true);
    void loadComments();
  }, [loadComments]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (!wallet.account) {
      wallet.openLogin();
      setError("Connect a wallet to post a comment.");
      return;
    }

    const trimmed = body.trim();
    if (!trimmed) {
      setError("Enter a comment or thesis before signing.");
      return;
    }
    if (trimmed.length > MAX_COMMENT_LENGTH) {
      setError(`Comments must be ${MAX_COMMENT_LENGTH} characters or fewer.`);
      return;
    }

    setSubmitting(true);
    try {
      const timestamp = Date.now();
      const nonce = randomNonce();
      const message = buildCommentSignMessage({
        tokenAddress,
        author: wallet.account,
        body: trimmed,
        timestamp,
        nonce,
      });

      if (!wallet.walletClient) throw new Error("No wallet signer available. Reconnect your wallet.");
      const signature = await signOkpadMessage(wallet.walletClient, wallet.account, message);

      const res = await fetch("/api/comments", {
        method: en.ArtworkField.post,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tokenAddress,
          author: wallet.account,
          body: trimmed,
          timestamp,
          nonce,
          signature,
        }),
      });

      const data = (await res.json()) as { comment?: TokenComment; error?: string };
      if (!res.ok || !data.comment) {
        setError(data.error || tx(en.TokenComments.failedToPostSignedComment));
        return;
      }

      setComments((prev) => [data.comment!, ...prev]);
      setBody("");
    } catch (err) {
      setError(plainActionError(err, "The comment couldn't be signed or posted. Try again."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="panel rounded-2xl p-4" aria-label={tx(en.TokenComments.tokenCommentsAndTheses)}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-display text-sm font-semibold text-ink"><T k="TokenComments.commentsAmpTheses" /></h2>
        <span className="tabular text-xs text-mute">
          {comments.length} {comments.length === 1 ? tx(en.TokenComments.signedPost) : tx(en.TokenComments.signedPosts)}
        </span>
      </div>

      <form onSubmit={handleSubmit} className="mb-4 space-y-2">
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={MAX_COMMENT_LENGTH}
          rows={3}
          disabled={submitting}
          placeholder={
            wallet.account
              ? tx(en.TokenComments.shareAThesisOrNote)
              : tx(en.TokenComments.connectYourWalletToSign)
          }
          className="w-full resize-none rounded-xl border border-line bg-raised px-3 py-2 text-sm text-ink placeholder:text-mute focus:border-chrome focus:outline-none"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="tabular text-xs text-mute"><T k="TokenComments.eip191WalletSigned" vars={{ v0: body.length, v1: MAX_COMMENT_LENGTH }} /></span>
          {wallet.account ? (
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-cta hover:bg-cta-hover px-3 py-1.5 text-xs font-semibold text-cta-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? tx(en.TokenComments.signing) : tx(en.TokenComments.signPost)}
            </button>
          ) : (
            <button
              type="button"
              onClick={wallet.openLogin}
              className="rounded-lg border border-line bg-raised px-3 py-1.5 text-xs font-medium text-ink hover:border-chrome"
            ><T k="TokenComments.connectWalletToPost" /></button>
          )}
        </div>
        {permanent ? null : (
          <p className="text-xs text-mute" data-testid="comments-not-permanent">
            OKPad can&apos;t store comments for good yet, so a comment can disappear after a while.
          </p>
        )}
        {error ? <p className="text-xs text-sell" role="alert">{tx(error)}</p> : null}
      </form>

      {loading ? (
        <p className="text-sm text-mute"><T k="TokenComments.loadingComments" /></p>
      ) : failed && comments.length === 0 ? (
        <p className="text-sm text-mute">Comments couldn&apos;t be loaded right now. Reload the page to try again.</p>
      ) : comments.length === 0 ? (
        <p className="text-sm text-mute"><T k="TokenComments.noCommentsYetConnectYour" /></p>
      ) : (
        <div className="space-y-2.5">
          {comments.map((item) => (
            <article key={item.id} className="rounded-xl border border-line bg-raised px-3 py-2.5">
              <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                <Link
                  href={`/profile/${item.author}`}
                  className="font-mono tabular text-cobalt hover:underline"
                >
                  {shortAddr(item.author)}
                </Link>
                <span className="tabular text-mute">{tx(formatCommentTime(item.timestamp))}</span>
              </div>
              <p className="whitespace-pre-wrap break-words text-sm text-ink">{item.body}</p>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
