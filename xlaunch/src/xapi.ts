export type XMention = {
  id: string;
  authorId: string;
  text: string;
  imageUrl?: string;
};

export type XClient = {
  listMentions: () => Promise<XMention[]>;
  reply: (postId: string, text: string) => Promise<void>;
};

/** In-memory X client for tests. Never posts to the real network. */
export function mockXClient(mentions: XMention[] = []): XClient & { replies: { postId: string; text: string }[] } {
  const replies: { postId: string; text: string }[] = [];
  return {
    replies,
    async listMentions() {
      return mentions;
    },
    async reply(postId, text) {
      replies.push({ postId, text });
    },
  };
}
