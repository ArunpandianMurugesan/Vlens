import "server-only";
import { liveContextUsage } from "./liveSessions";
import { ClaudeProc } from "./runClaude";
import type { ContextBreakdown, ContextRow } from "./types";

// What the CLI's get_context_usage control request returns (the parts we use).
export interface CliContextUsage {
  categories: { id?: string; name: string; tokens: number; kind?: string; isDeferred?: boolean }[];
  totalTokens: number;
  maxTokens: number;
}

const KINDS = new Set(["used", "buffer", "free", "deferred"]);
const rows = (u: CliContextUsage): ContextRow[] =>
  u.categories.map((c) => ({
    id: c.id ?? c.name.toLowerCase().replace(/\W+/g, "_"),
    name: c.name,
    tokens: c.tokens,
    kind: (c.isDeferred ? "deferred" : KINDS.has(c.kind ?? "") ? c.kind : "used") as ContextRow["kind"],
  }));

// The fixed part of a new session in this folder (system prompt, tools, skills,
// memory), from a claude that is started and closed without a message. Not
// `--resume`: that appends to the session file and moves it up the sidebar.
// Cached, since it only changes when your setup does.
const PROBE_MS = 10 * 60_000;
const g = globalThis as { lensCtxProbes?: Map<string, { at: number; usage: Promise<CliContextUsage | null> }> };
const probes = (g.lensCtxProbes ??= new Map());

function probe(cwd: string | null, model: string | null): Promise<CliContextUsage | null> {
  const key = `${cwd}|${model}`;
  const hit = probes.get(key);
  if (hit && Date.now() - hit.at < PROBE_MS) return hit.usage;
  const proc = new ClaudeProc(model ? ["--model", model] : [], cwd, null, { oneShot: true });
  const usage = proc.contextUsage().finally(() => proc.close());
  probes.set(key, { at: Date.now(), usage });
  void usage.then((u) => !u && probes.delete(key)); // don't keep a failure
  return usage;
}

// The session's context by category. Exact when Vlens has Claude open for it;
// otherwise the fixed parts come from a probe and Messages is what's left of the
// session's last known total.
export async function contextBreakdown(s: {
  id: string;
  cwd: string | null;
  context?: { used: number; window: number; model: string | null };
}): Promise<ContextBreakdown | null> {
  const live = await liveContextUsage(s.id);
  if (live) return { source: "live", used: live.totalTokens, window: live.maxTokens, rows: rows(live) };

  const p = await probe(s.cwd, s.context?.model ?? null);
  if (!p) return null;
  const window = s.context?.window ?? p.maxTokens;
  const all = rows(p);
  const fixed = all.filter((r) => r.kind === "used" && r.id !== "messages");
  const fixedTokens = fixed.reduce((n, r) => n + r.tokens, 0);
  const used = Math.max(s.context?.used ?? 0, fixedTokens);
  const buffer = all.filter((r) => r.kind === "buffer");
  const bufferTokens = buffer.reduce((n, r) => n + r.tokens, 0);
  return {
    source: "estimate",
    used,
    window,
    rows: [
      { id: "messages", name: "Messages", tokens: used - fixedTokens, kind: "used" },
      ...fixed,
      ...buffer,
      { id: "free_space", name: "Free space", tokens: Math.max(0, window - used - bufferTokens), kind: "free" },
      ...all.filter((r) => r.kind === "deferred"),
    ],
  };
}
