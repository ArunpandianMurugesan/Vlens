"use client";

import { RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ContextBreakdown, ContextUsage, LimitWindow, Limits } from "@/lib/types";

// Green until half used, amber until 80%, then red.
function tone(pct: number) {
  return pct < 0.5 ? "stroke-emerald-500" : pct < 0.8 ? "stroke-amber-500" : "stroke-red-500";
}

export function Ring({ pct, size = 22, stroke = 3 }: { pct: number; size?: number; stroke?: number }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.min(Math.max(pct, 0), 1);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90 shrink-0">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-line" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={`${p * c} ${c}`}
        className={`transition-[stroke-dasharray] duration-500 ${tone(p)}`}
      />
    </svg>
  );
}

// "3h", "6d", "40m" until a unix-seconds time.
function until(unixSec: number) {
  const s = unixSec - Date.now() / 1000;
  if (s <= 0) return "now";
  if (s < 3600) return `${Math.ceil(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

function ago(iso: string) {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ago`;
}

const tokens = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`);

function Window({ label, w }: { label: string; w: LimitWindow | null }) {
  if (!w) return null;
  const pct = Math.round(w.utilization * 100);
  return (
    <div
      className="flex items-center gap-2"
      title={`${pct}% of your ${label === "5h" ? "5-hour" : "weekly"} limit used. Resets ${new Date(w.resetsAt * 1000).toLocaleString()}.`}
    >
      <Ring pct={w.utilization} />
      <div className="leading-tight">
        <div className="font-mono text-xs">
          {label} <span className="text-muted">resets {until(w.resetsAt)}</span>
        </div>
        <div className="text-[0.65rem] text-muted">{pct}% used</div>
      </div>
    </div>
  );
}

// Plan limits: the 5-hour and weekly windows.
export function PlanUsage({ limits, refreshing, onRefresh }: { limits: Limits | null; refreshing: boolean; onRefresh: () => void }) {
  const w = limits?.windows;
  return (
    <div className="border-t border-line px-3 py-3">
      <div className="mb-2 flex items-center text-[0.68rem] font-medium uppercase tracking-wide text-muted">
        Usage limits
        <button
          onClick={onRefresh}
          disabled={refreshing}
          title="Refresh (sends one tiny Claude request)"
          aria-label="Refresh usage"
          className="ml-auto rounded p-0.5 hover:bg-panel hover:text-ink disabled:opacity-50"
        >
          <RefreshCw size={12} className={refreshing ? "animate-spin" : ""} />
        </button>
      </div>
      {w ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <Window label="5h" w={w.fiveHour} />
            <Window label="7d" w={w.sevenDay} />
          </div>
          {limits?.updatedAt && <div className="mt-1.5 text-[0.65rem] text-muted">Updated {ago(limits.updatedAt)}</div>}
        </>
      ) : (
        <div className="text-xs text-muted">{refreshing ? "Checking…" : "No data yet. Click refresh."}</div>
      )}
    </div>
  );
}

// How full a session's context window is. With a sessionId, a click opens
// what fills it, by category, like the CLI's /context.
export function ContextBadge({ ctx, compact, sessionId }: { ctx?: ContextUsage; compact?: boolean; sessionId?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  if (!ctx) return null;
  const pct = ctx.used / ctx.window;
  const label = `${ctx.estimated ? "~" : ""}${Math.round(pct * 100)}%`;
  const title = `Context: ${tokens(ctx.used)} of ${tokens(ctx.window)} tokens${ctx.estimated ? " (window size is a guess until Vlens sees this model)" : ""}`;
  if (compact)
    return (
      <span title={title} className="flex shrink-0 items-center gap-1">
        <Ring pct={pct} size={11} stroke={2} />
        {label}
      </span>
    );
  const chip = "flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-1.5 py-1 text-xs @xl:px-2";
  const inner = (
    <>
      <Ring pct={pct} size={14} stroke={2.5} />
      <span className="hidden @xl:inline">ctx</span> {label}
      <span className="hidden opacity-70 @4xl:inline">
        · {tokens(ctx.used)}/{tokens(ctx.window)}
      </span>
    </>
  );
  if (!sessionId)
    return (
      <span title={title} className={`${chip} border-line text-muted`}>
        {inner}
      </span>
    );
  return (
    <div ref={box} className="relative shrink-0">
      <button
        onClick={() => setOpen((o) => !o)}
        title={`${title}. Click for the breakdown.`}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`${chip} ${open ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-ink"}`}
      >
        {inner}
      </button>
      {open && <ContextPanel sessionId={sessionId} />}
    </div>
  );
}

// One colour per category that matters; the rest are grey, like the desktop app.
const SWATCH: Record<string, string> = {
  messages: "bg-blue-500",
  system_tools: "bg-orange-500",
  mcp_tools: "bg-teal-500",
  system_prompt: "bg-amber-500",
};
const swatch = (id: string) => SWATCH[id] ?? "bg-neutral-400";
const kTokens = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : `${n}`);
const share = (n: number, of: number) => `${((n / of) * 100).toFixed(1)}%`;

function ContextPanel({ sessionId }: { sessionId: string }) {
  return (
    <div role="dialog" aria-label="Context" className="absolute right-0 top-9 z-40 w-80 rounded-xl border border-line bg-panel p-4 text-xs shadow-xl">
      <div className="text-sm font-semibold text-ink">Context</div>
      <ContextDetails sessionId={sessionId} />
    </div>
  );
}

// What fills the session's context, by category. `version` refetches it (after a reply).
export function ContextDetails({ sessionId, version }: { sessionId: string; version?: string | number }) {
  const [b, setB] = useState<ContextBreakdown | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    fetch(`/api/sessions/${sessionId}/context`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error ?? r.statusText);
        if (!gone) setB(j);
      })
      .catch((e) => !gone && setErr((e as Error).message));
    return () => {
      gone = true;
    };
  }, [sessionId, version]);
  useEffect(() => setB(null), [sessionId]);

  const used = b?.rows.filter((r) => r.kind === "used" && r.tokens > 0).sort((x, y) => y.tokens - x.tokens) ?? [];
  const reserve = b?.rows.filter((r) => r.kind === "buffer" || r.kind === "free") ?? [];
  const deferred = b?.rows.filter((r) => r.kind === "deferred") ?? [];
  return (
    <div className="text-xs">
      {!b ? (
        <div className="mt-3 text-muted">{err ?? "Reading…"}</div>
      ) : (
        <>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-base font-medium text-ink">{Math.round((b.used / b.window) * 100)}% used</span>
            <span className="text-muted tabular-nums">
              {kTokens(b.used)} / {kTokens(b.window)}
            </span>
          </div>
          <div className="mt-2 flex h-1.5 gap-px overflow-hidden rounded-full bg-sunken">
            {used.map((r) => (
              <span key={r.id} className={swatch(r.id)} style={{ width: `${(r.tokens / b.window) * 100}%` }} />
            ))}
          </div>
          <ul className="mt-3 space-y-1.5">
            {used.map((r) => (
              <Row key={r.id} color={swatch(r.id)} name={r.name} tokens={kTokens(r.tokens)} share={share(r.tokens, b.window)} />
            ))}
          </ul>
          {reserve.length > 0 && (
            <ul className="mt-3 space-y-1.5 border-t border-line pt-3">
              {reserve.map((r) => (
                <Row key={r.id} color={r.kind === "free" ? "bg-sunken border border-line" : "bg-neutral-500"} name={r.name} tokens={kTokens(r.tokens)} share={share(r.tokens, b.window)} />
              ))}
            </ul>
          )}
          {deferred.length > 0 && (
            <ul className="mt-3 space-y-1.5 border-t border-line pt-3" title="Loaded only when Claude needs them, so not in the window yet">
              {deferred.map((r) => (
                <Row key={r.id} color="bg-neutral-600" name={r.name} tokens={kTokens(r.tokens)} share="—" />
              ))}
            </ul>
          )}
          {b.source === "estimate" && (
            <p className="mt-3 text-[0.68rem] text-muted">Claude isn&apos;t open for this session, so Messages is estimated from its last reply.</p>
          )}
        </>
      )}
    </div>
  );
}

function Row({ color, name, tokens, share }: { color: string; name: string; tokens: string; share: string }) {
  return (
    <li className="flex items-center gap-2">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${color}`} />
      <span className="flex-1 truncate text-ink">{name}</span>
      <span className="w-14 text-right tabular-nums text-muted">{tokens}</span>
      <span className="w-12 text-right tabular-nums text-ink">{share}</span>
    </li>
  );
}
