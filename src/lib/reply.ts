// Replying to a bit of an earlier answer, in the same conversation: the picked
// text goes in front of your message as a markdown quote, so Claude sees exactly
// what you mean. (MessageBubble shows a leading quote as a small quote block.)

export const REPLY_EVENT = "lens:reply";

// text: what you're replying to. prompt: send this right away with it (else it
// waits above the box for you to type).
export interface ReplyTo {
  text: string;
  prompt?: string;
}

export const replyTo = (r: ReplyTo) => window.dispatchEvent(new CustomEvent<ReplyTo>(REPLY_EVENT, { detail: r }));

// Shortened for a whole long answer: Claude has the conversation already, the quote just points at it.
export function withQuote(quoted: string, text: string) {
  const t = quoted.trim();
  const short = t.length > 600 ? `${t.slice(0, 600)}…` : t;
  const q = short
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");
  return text.trim() ? `${q}\n\n${text}` : q;
}
