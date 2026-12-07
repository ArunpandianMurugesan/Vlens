"use client";

import { Archive, Check, ChevronDown, Clock, Eye, GitFork, Loader2, MessageSquare, PanelRight, Pencil, Power, Reply, RotateCw, ShieldCheck, ShieldOff, Sparkles, SquareTerminal, Terminal, Trash2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type LiveRun, type RootMode, type TreeChat } from "@/hooks/useTreeChat";
import { PERMISSION_MODES } from "@/lib/modes";
import { MODELS } from "@/lib/models";
import { REPLY_EVENT, type ReplyTo, replyTo, withQuote } from "@/lib/reply";
import { type SlashUi, slashUi } from "@/lib/slash";
import type { ActiveInfo, ImageInput } from "@/lib/types";
import { Composer } from "./Composer";
import { CwdContext, useFiles } from "./FileContext";
import { FolderChip, lastFolder } from "./FolderChip";
import { useInspector } from "./Inspector";
import { forkSession, justForked } from "@/lib/fork";
import { useMenu } from "@/lib/menu";
import { liveMessage, MessageBubble, messageText } from "./MessageBubble";
import { PermissionCard } from "./PermissionCard";
import { RunActivity } from "./RunActivity";
import { SlashPanel } from "./SlashPanel";
import { lastWorktree, rememberWorktree, WorktreeToggle } from "./WorktreeToggle";
import { ContextBadge } from "./Usage";
import { canEndAndDelete, deleteText, DESKTOP_BUSY, MenuButton } from "./Sidebar";
import { CliPane, cliEndedRecently, startCli, stopCli, useCliOn } from "./TerminalPanel";

const PAGE = 80; // messages drawn at first in a long session

// compact: no header, for a chat set inside another page (a PR's page).
export function ChatWindow({ chat, onMenu, compact = false }: { chat: TreeChat; onMenu: () => void; compact?: boolean }) {
  const { session, loadingSession, stack, threadsFrom, openThread, rootPending, draft } = chat;
  const newDraft = !session ? draft : null; // starting a new session, not yet created
  const files = useFiles();
  // The session's CLI view (claude --resume in place of the chat). Chat is the default;
  // only one of the two drives the session at a time.
  const cli = useCliOn(session?.id ?? null);
  const [inspector, setInspector] = useInspector();
  // The inspector is beside the chat (wide window, nothing else open there).
  const inspectorShown = inspector && !files?.tabs.length && !files?.terminal;
  // Folders of existing sessions, most recent first, for the folder picker.
  const recent = useMemo(
    () => [...new Set(chat.sessions.map((s) => s.cwd).filter((c): c is string => !!c))],
    [chat.sessions],
  );
  // A new session starts in the folder you used last (or your latest one); the chip changes it.
  const setDraftFolder = (cwd: string) => chat.setDraft({ cwd, worktree: lastWorktree(cwd) });
  const draftOpen = !!newDraft;
  const draftCwd = newDraft?.cwd;
  useEffect(() => {
    if (!draftOpen || draftCwd) return;
    const start = lastFolder() || recent[0];
    if (start) setDraftFolder(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only to fill an empty draft
  }, [draftOpen, draftCwd, recent[0]]);
  // Starts in the mode your terminal claude starts in (permissions.defaultMode), until you pick one.
  const [pickedMode, setMode] = useState<RootMode | null>(null);
  const mode = pickedMode ?? chat.settings?.cliMode ?? "default";
  const cycleMode = () => setMode(PERMISSION_MODES[(PERMISSION_MODES.findIndex((m) => m.id === mode) + 1) % PERMISSION_MODES.length].id);
  // Per-message model; null = use the default from Settings.
  const [model, setModel] = useState<string | null>(null);
  const currentModel = model ?? chat.settings?.defaultModel ?? "";
  const run = rootPending ? chat.live[rootPending.runId] : undefined;
  const replying = !!run && !run.error;
  const sid = chat.viewSessionId;
  const stopTask = sid ? (taskId: string) => chat.stopTask(sid, taskId).catch(() => {}) : undefined;
  // The open Claude's background work between replies, shaped like a live run.
  const bg = useMemo<LiveRun | null>(() => {
    const l = chat.liveState;
    if (!l || (!l.busy && !l.tasks.length && !l.asks.length)) return null;
    return { text: "", tools: [], status: l.status ?? undefined, tasks: Object.fromEntries(l.tasks.map((t) => [t.id, t])) };
  }, [chat.liveState]);
  // While replying, show the session as it was plus the live stream (see rootPending in the hook).
  const shown = session ? (rootPending ? session.messages.slice(0, rootPending.base) : session.messages) : [];
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  // A long session has thousands of messages; drawing them all made opening it
  // (and every refresh while it works) slow. Draw the latest ones, and more on ask.
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [session?.id]);
  const from = Math.max(0, shown.length - limit);
  const visible = from ? shown.slice(from) : shown;
  // Showing earlier messages adds them above: keep what you were reading in place.
  const grewFrom = useRef<number | null>(null);
  const showEarlier = () => {
    grewFrom.current = scroller.current?.scrollHeight ?? null;
    setLimit((l) => l + PAGE * 2);
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && grewFrom.current !== null) el.scrollTop += el.scrollHeight - grewFrom.current;
    grewFrom.current = null;
  }, [limit]);
  const active = new Set(stack);

  // Jump to the latest message on open, then follow new ones only if already at the bottom.
  // (Switching to the CLI and back keeps your place: the chat stays mounted under it.)
  useEffect(() => {
    stickToBottom.current = true;
  }, [session?.id]);
  useEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [session?.messages.length, session?.id, rootPending, run?.text.length, run?.tools.length]);

  const updated = session ? new Date(session.updatedAt).getTime() : 0;
  const own = chat.ownWrite;
  const ours = !!session && own?.id === session.id && updated <= own.at + 2000;
  // Open in a terminal or the desktop app (not one of Vlens's own runs)? That claude
  // holds the conversation in memory, so only one place can type at a time.
  const proc = chat.sessions.find((s) => s.id === session?.id)?.active;
  // Our own CLI shows up as "a terminal" until the next sessions refresh after it ends.
  const ownCli = cli || cliEndedRecently(session?.id ?? null);
  const elsewhere = proc && !proc.byLens && !ownCli ? proc.entrypoint : null;
  // Your own CLI view writing to it isn't "something else" either.
  const live = session && !justForked(session.id) && !ownCli && !rootPending && !ours && !chat.liveState && !proc?.byLens && Date.now() - updated < 60_000;
  // Something could still be adding to the last saved message: a Claude this
  // session has running (ours or a terminal's), or one we're watching write.
  const working = !!chat.liveState?.busy || !!proc || !!live || cli;
  const toChat = async () => {
    if (!session) return;
    await stopCli(session.id);
  };
  const toCli = () => session && startCli(session.id, session.cwd);
  const archivedAt = chat.sessions.find((s) => s.id === session?.id)?.archivedAt;
  // Changed by something else just now. Vlens's own Claude writes between replies
  // too (when background work reports back), and that's not "something else".
  // A fork you just made was written by Vlens, not by something else.
  // Messages you send while Claude works wait here and go out together when it's
  // done, like typing ahead in the terminal. Stopping (or an error) pauses them.
  const [queue, setQueue] = useState<{ text: string; images: ImageInput[] }[]>([]);
  const [paused, setPaused] = useState(false);
  // Messages that went to Claude while it worked (read at its next step, like the
  // desktop app). Shown here until the reply ends and the session file has them.
  const [steered, setSteered] = useState<{ text: string; images: number }[]>([]);
  const lastSession = useRef(session?.id);
  useEffect(() => {
    // A new session getting its id keeps the queue; switching to another session drops it.
    if (lastSession.current && session?.id !== lastSession.current) {
      setQueue([]);
      setPaused(false);
      setSteered([]);
    }
    lastSession.current = session?.id;
  }, [session?.id]);
  const send = (text: string, images: ImageInput[]) => {
    const all = [...queue, { text, images }];
    setQueue([]);
    setPaused(false);
    void chat.sendRoot(all.map((q) => q.text).filter(Boolean).join("\n\n"), mode, currentModel, all.flatMap((q) => q.images));
  };
  // "/model", "/config", … open Vlens's own menu: Claude here has no screen for them.
  const [slash, setSlash] = useState<SlashUi | null>(null);
  // "/reload": restart Claude on this conversation, so it re-reads its setup.
  // The same status line shows Compact Context (Session menu) as it runs.
  const [reload, setReload] = useState<{ state: "busy" | "done" | "error"; text: string } | null>(null);
  useEffect(() => setReload(null), [session?.id]);
  const doReload = async () => {
    if (!session) return;
    if (replying) return setReload({ state: "error", text: "Claude is still replying. Wait for it to finish (or stop it), then /reload." });
    setReload({ state: "busy", text: "Restarting Claude on this conversation…" });
    try {
      await chat.reloadSession(session.id, mode, currentModel);
      setReload({ state: "done", text: "Reloaded. Claude re-read CLAUDE.md, settings, skills, hooks and MCP servers." });
      setTimeout(() => setReload((r) => (r?.state === "done" ? null : r)), 6_000);
    } catch (e) {
      setReload({ state: "error", text: `Couldn't reload: ${(e as Error).message}` });
    }
  };
  const picked = (text: string, images: ImageInput[]) => {
    if (!images.length && text.trim() === "/reload" && session) {
      void doReload();
      return true;
    }
    const ui = images.length ? null : slashUi(text);
    if (ui) setSlash(ui);
    return !!ui;
  };
  useEffect(() => setSlash(null), [session?.id]);
  // Reply: a picked bit of an answer (the selection box, or Reply under an answer)
  // waits above the box and goes in front of your next message, quoted.
  const [quote, setQuote] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setQuote(null), [session?.id]);
  const quoted = (text: string) => {
    if (!quote) return text;
    setQuote(null);
    return withQuote(quote, text);
  };
  const failed = !!run?.error;
  useEffect(() => {
    if (!replying) setSteered([]);
  }, [replying]);
  // Typed while Claude replies: hand it over now. A reply that's just ending
  // can't take it: those wait in the queue instead.
  const steer = async (text: string, images: ImageInput[]) => {
    const id = rootPending && chat.viewSessionId;
    if (id && !paused) {
      const ok = await fetch(`/api/sessions/${id}/steer`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: text, images }) })
        .then((r) => r.ok)
        .catch(() => false);
      if (ok) return setSteered((s) => [...s, { text, images: images.length }]);
    }
    setQueue((q) => [...q, { text, images }]);
  };
  const sendNow = useRef<(text: string) => void>(() => {});
  sendNow.current = (text) => (replying ? void steer(text, []) : send(text, []));
  useEffect(() => {
    if (!session) return;
    const onReply = (e: Event) => {
      const r = (e as CustomEvent<ReplyTo>).detail;
      if (r.prompt) return sendNow.current(withQuote(r.text, r.prompt));
      setQuote(r.text);
      inputRef.current?.focus();
    };
    window.addEventListener(REPLY_EVENT, onReply);
    return () => window.removeEventListener(REPLY_EVENT, onReply);
  }, [session]);
  useEffect(() => {
    if (replying || paused || failed || !queue.length) return;
    const all = queue;
    setQueue([]);
    void chat.sendRoot(all.map((q) => q.text).filter(Boolean).join("\n\n"), mode, currentModel, all.flatMap((q) => q.images));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- send once the run ends, with the mode and model picked then
  }, [replying, paused, failed, queue.length]);

  const [handoff, setHandoff] = useState<"idle" | "confirm" | "busy">("idle");
  const [handoffErr, setHandoffErr] = useState<string | null>(null);
  useEffect(() => {
    setHandoff("idle");
    setHandoffErr(null);
  }, [session?.id, elsewhere]);
  const takeOver = async () => {
    if (!session) return;
    setHandoff("busy");
    try {
      await chat.endSession(session.id); // stops that claude; the conversation is kept
    } catch (e) {
      setHandoffErr((e as Error).message);
    }
    setHandoff("idle");
  };
  const toTerminal = async () => {
    if (!session) return;
    setHandoffErr(null);
    const res = await fetch(`/api/sessions/${session.id}/terminal`, { method: "POST" });
    if (!res.ok) setHandoffErr((await res.json().catch(() => null))?.error ?? "Couldn't open the terminal.");
  };

  // Fork: a copy of this session with its whole history (the original stays as it is).
  const [forking, setForking] = useState<"menu" | "busy" | null>(null);
  const fork = async (terminal: boolean) => {
    if (!session) return;
    setForking("busy");
    setHandoffErr(null);
    try {
      const r = await forkSession(session.id, terminal);
      if (r.id) chat.selectSession(r.id);
    } catch (e) {
      setHandoffErr((e as Error).message);
    }
    setForking(null);
  };

  // The Mac menus' Session items.
  useMenu({
    fork: () => void fork(false),
    "fork-terminal": () => void fork(true),
    "next-mode": () => cycleMode(),
    stop: () => {
      if (rootPending) chat.stop(rootPending.runId);
      else if (chat.liveState?.busy) void chat.stopLive();
    },
    compact: () => {
      if (!session) return;
      // (Shown above the Take over box: the status line below sits under it.)
      if (elsewhere) return setHandoffErr(`This session is open in ${elsewhere === "desktop" ? "the desktop app" : "a terminal"}. Use /compact there.`);
      if (reload?.state === "busy") return;
      setReload({ state: "busy", text: "Compacting the context…" });
      void fetch(`/api/sessions/${session.id}/context`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "compact" }) })
        .then((r) => r.json())
        .then((d: { error?: string }) => {
          if (d.error) return setReload({ state: "error", text: `Couldn't compact: ${d.error}` });
          setReload({ state: "done", text: "Context compacted. Claude keeps a summary of the conversation so far." });
          setTimeout(() => setReload((r) => (r?.state === "done" ? null : r)), 6_000);
        })
        .catch((e: Error) => setReload({ state: "error", text: `Couldn't compact: ${e.message}` }));
    },
    "to-terminal": () => !elsewhere && void toTerminal(),
    // Same confirm as the Take over here button below the chat.
    "take-over": () => elsewhere && handoff === "idle" && setHandoff("confirm"),
  });

  return (
    <CwdContext.Provider value={session?.cwd ?? newDraft?.cwd ?? null}>
    <main className="@container/chat flex min-w-0 flex-1 flex-col">
      {!compact && (
      <header className="page-header @container relative z-30 gap-2 bg-bg/80 backdrop-blur">
        <MenuButton onClick={onMenu} />
        {session ? (
          <div className="min-w-[6rem] flex-1">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-semibold">{session.title}</h1>
              {live && (
                <span className="flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[0.68rem] font-medium text-success">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" /> live
                </span>
              )}
            </div>
            {/* folder · branch · model, like the design */}
            <div className="truncate text-[0.7rem] text-muted" title={session.cwd ?? undefined}>
              {[session.projectName, session.branch !== "HEAD" ? session.branch : null, prettyModel(session.context?.model ?? null)].filter(Boolean).join(" · ")}
            </div>
          </div>
        ) : newDraft ? (
          <div className="min-w-0 flex-1">
            <h1 className="text-sm font-semibold">New session</h1>
            {newDraft.cwd && <div className="truncate text-[0.7rem] text-muted">{newDraft.cwd.replace(/^\/Users\/[^/]+/, "~")}</div>}
          </div>
        ) : (
          <div className="flex-1 text-muted">{loadingSession ? "Loading…" : "Vlens"}</div>
        )}
        {session && (
          <div role="group" aria-label="Interface" className="flex shrink-0 rounded-lg bg-sunken p-0.5 text-xs">
            <button
              onClick={() => cli && void toChat()}
              aria-pressed={!cli}
              title={cli ? "Back to the chat (ends the claude in the CLI view; the conversation is kept)" : "Chat view"}
              className={`flex items-center gap-1 rounded-md px-2 py-0.5 ${!cli ? "bg-bg text-ink shadow-sm" : "text-muted hover:text-ink"}`}
            >
              <MessageSquare size={12} /> <span className="hidden @4xl:inline">Chat</span>
            </button>
            <button
              onClick={() => !cli && toCli()}
              disabled={!cli && (replying || !!elsewhere)}
              aria-pressed={cli}
              title={
                cli
                  ? "CLI view: the real claude for this session"
                  : elsewhere
                    ? `Open in ${elsewhere === "desktop" ? "the desktop app" : "a terminal"} already`
                    : replying
                      ? "Wait for the reply to finish"
                      : "Switch to the real claude CLI for this session (claude --resume)"
              }
              className={`flex items-center gap-1 rounded-md px-2 py-0.5 disabled:opacity-40 ${cli ? "bg-bg text-ink shadow-sm" : "text-muted hover:text-ink"}`}
            >
              <Terminal size={12} /> <span className="hidden @4xl:inline">CLI</span>
            </button>
          </div>
        )}
        {/* The inspector shows context and the terminal on a wide window; these are for narrower ones. */}
        {session && (
          <span className={inspectorShown ? "xl:hidden" : ""}>
            <ContextBadge ctx={session.context} sessionId={session.id} />
          </span>
        )}
        {(session || newDraft?.cwd) && files && (
          <button
            onClick={() => files.setTerminal((t) => !t)}
            title="A shell in this session's folder, beside the chat (Ctrl+`)"
            aria-pressed={files.terminal}
            className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs hover:text-ink ${inspectorShown ? "xl:hidden" : ""} ${
              files.terminal ? "border-accent bg-accent-soft text-accent" : "border-line text-muted"
            }`}
          >
            <Terminal size={12} /> <span className="hidden @4xl:inline">Terminal</span>
          </button>
        )}
        {/* Hidden, not removed, in the CLI view, so the buttons beside it don't jump when you switch. */}
        {(session || newDraft?.cwd) && !elsewhere && (
          <span className={cli ? "invisible" : "contents"} aria-hidden={cli || undefined}>
            <ModePicker mode={mode} cliMode={chat.settings?.cliMode} onChange={setMode} header />
          </span>
        )}
        {/* Continue in Terminal.app lives in the Session menu and ⌘K; the CLI toggle covers it here. */}
        {session && session.messages.length > 0 && (
          <div className="relative hidden sm:block">
            <button
              onClick={() => setForking((f) => (f === "menu" ? null : "menu"))}
              disabled={forking === "busy"}
              title="Fork: a copy of this conversation to try another way (the original stays as it is)"
              aria-haspopup="menu"
              aria-expanded={forking === "menu"}
              className="flex shrink-0 items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-xs text-muted hover:text-ink disabled:opacity-50"
            >
              {forking === "busy" ? <Loader2 size={12} className="animate-spin" /> : <GitFork size={12} />} <span className="hidden @4xl:inline">Fork</span> <ChevronDown size={11} />
            </button>
            {forking === "menu" && (
              <div role="menu" className="absolute right-0 top-8 z-40 w-60 rounded-xl border border-line bg-panel py-1 text-sm shadow-xl" onMouseLeave={() => setForking(null)}>
                <button role="menuitem" onClick={() => void fork(false)} className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-sunken">
                  <GitFork size={13} className="mt-0.5 shrink-0" />
                  <span>
                    Fork here <span className="text-[0.7rem] text-muted">⇧⌘F</span>
                    <span className="block text-xs text-muted">A copy opens in Vlens: &ldquo;{session.title.slice(0, 28)} ↳&rdquo;</span>
                  </span>
                </button>
                <button role="menuitem" onClick={() => void fork(true)} className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-sunken">
                  <SquareTerminal size={13} className="mt-0.5 shrink-0" />
                  <span>
                    Fork in Terminal
                    <span className="block text-xs text-muted">claude --resume … --fork-session</span>
                  </span>
                </button>
              </div>
            )}
          </div>
        )}
        {session && <DeleteSession key={session.id} active={proc} onDelete={() => chat.deleteSession(session.id)} />}
        {session && !files?.tabs.length && !files?.terminal && (
          <button
            onClick={() => setInspector(!inspector)}
            aria-pressed={inspector}
            aria-label="Toggle inspector"
            title="Context, files changed, plan usage and terminal, beside the chat (⌥⌘I)"
            className={`hidden shrink-0 rounded-lg p-1.5 xl:block ${inspector ? "bg-accent-soft text-accent" : "text-muted hover:bg-sunken hover:text-ink"}`}
          >
            <PanelRight size={14} />
          </button>
        )}
      </header>
      )}

      {/* The CLI view lies over the chat instead of replacing it, so switching
          back is instant and you're where you left off (no rebuild, no jumps). */}
      <div className="relative flex min-h-0 flex-1 flex-col">
      {cli && session && (
        <div className="absolute inset-0 z-20 flex">
          <CliPane sessionId={session.id} cwd={session.cwd} />
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col" inert={!!(cli && session)}>
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
        className="flex-1 overflow-y-auto scroll-thin"
      >
        {newDraft && !rootPending && (
          <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center px-4 text-center">
            <h2 className="mb-1 text-xl font-semibold">New session</h2>
            <p className="text-sm text-muted">
              {newDraft.cwd ? (
                <>
                  Claude will work in <span className="font-mono text-ink">{newDraft.cwd.replace(/^\/Users\/[^/]+/, "~")}</span>. Change it with the folder button below.
                </>
              ) : (
                "Pick the folder Claude works in with the folder button below, then type your first message."
              )}
            </p>
          </div>
        )}
        {!session && loadingSession && (
          <div className="flex h-full items-center justify-center text-muted">
            <Loader2 className="animate-spin" />
          </div>
        )}
        {(session || rootPending) && (
          <div className="mx-auto max-w-5xl space-y-6 px-6 py-6">
            {from > 0 && (
              <div className="flex justify-center">
                <button type="button" onClick={showEarlier} className="rounded-full border border-line px-3 py-1 text-xs text-muted hover:bg-sunken hover:text-ink">
                  Show earlier messages ({from})
                </button>
              </div>
            )}
            {visible.map((m, i) => (
              <MessageBubble
                key={m.id}
                message={m}
                ctx="root"
                stopped={!!rootPending || !working || i < visible.length - 1}
                childThreads={threadsFrom(null, m.id)}
                activeThreadIds={active}
                onOpenThread={openThread}
                onReply={(msg) => replyTo({ text: messageText(msg) })}
              />
            ))}
            {rootPending && <MessageBubble message={rootPending.message} ctx="live" />}
            {run && (
              <MessageBubble
                message={liveMessage(run, rootPending?.message.id ?? "", "assistant")}
                ctx="live"
                streaming={replying}
              />
            )}
            {run?.asks?.map((a) => (
              <div key={a.id} className="pl-10">
                <PermissionCard ask={a} onMode={setMode} />
              </div>
            ))}
            {run && <RunActivity run={run} replying={replying} onStopTask={stopTask} />}
            {/* Between replies: Claude's background work, and Claude telling itself it finished. */}
            {!rootPending && bg && (
              <>
                <RunActivity run={bg} replying={!!chat.liveState?.busy} onStop={chat.liveState?.busy ? () => void chat.stopLive() : undefined} onStopTask={stopTask} />
                {chat.liveState?.asks.map((a) => (
                  <div key={a.id} className="pl-10">
                    <PermissionCard ask={a} onMode={setMode} />
                  </div>
                ))}
              </>
            )}
            {run?.error && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-danger">{run.error}</div>
            )}
          </div>
        )}
      </div>

      {(session || newDraft) && (
        <div className="px-4 pb-4 pt-2">
          <div className="mx-auto max-w-5xl">
            {handoffErr && <p className="mb-2 text-xs text-danger">{handoffErr}</p>}
            {archivedAt && !rootPending && (
              <div className="mb-2 flex items-center gap-2 px-1 text-xs text-muted">
                <Archive size={12} className="shrink-0" />
                Archived. Sending a message brings it back.
                <button onClick={() => void chat.archiveSession(session!.id, false)} className="text-accent hover:underline">
                  Unarchive
                </button>
              </div>
            )}
            {elsewhere ? (
              // Typing here wouldn't reach that claude, so hand over explicitly instead.
              <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-panel px-4 py-3 text-sm">
                <SquareTerminal size={16} className="shrink-0 text-accent" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Open in {elsewhere === "desktop" ? "the Claude desktop app" : "a terminal"}</div>
                  <div className="text-xs text-muted">
                    Type there (and answer Claude&apos;s questions there); Vlens shows it here as it happens.
                    {elsewhere === "cli"
                      ? " To continue in Vlens instead, take it over: that ends the claude in the terminal, and its conversation is kept."
                      : " To continue in Vlens instead, take it over: the desktop app lets go of it, and its conversation is kept. Back in the app, your next message there picks up from Vlens's replies."}
                  </div>
                </div>
                {handoff === "confirm" ? (
                  <span className="flex items-center gap-2 text-xs">
                    {elsewhere === "cli" ? "End the claude in that terminal?" : "Stop the desktop app's claude for this session?"}
                    <button onClick={takeOver} className="rounded-lg bg-accent px-2.5 py-1 font-medium text-on-accent">Take over</button>
                    <button onClick={() => setHandoff("idle")} className="rounded-lg px-2 py-1 text-muted hover:text-ink">Cancel</button>
                  </span>
                ) : (
                  <button
                    onClick={() => setHandoff("confirm")}
                    disabled={handoff === "busy"}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs hover:border-accent hover:text-accent disabled:opacity-50"
                  >
                    {handoff === "busy" ? <Loader2 size={12} className="animate-spin" /> : <Power size={12} />} Take over here
                  </button>
                )}
              </div>
            ) : (
            <>
            {live && (
              <p className="mb-2 text-xs text-warning">
                This session changed in the last minute. If it&apos;s open in a terminal, send from there instead.
              </p>
            )}
            {steered.length > 0 && (
              <div className="mb-2 space-y-1">
                {steered.map((q, i) => (
                  <div key={i} className="flex items-center gap-2 rounded-lg border border-line bg-sunken/60 px-3 py-1.5 text-xs">
                    <Check size={12} className="shrink-0 text-success" />
                    <span className="min-w-0 flex-1 truncate">
                      {q.text || "(image)"}
                      {q.images > 0 && q.text && <span className="text-muted"> + {q.images} image{q.images > 1 ? "s" : ""}</span>}
                    </span>
                  </div>
                ))}
                <div className="px-1 text-[0.7rem] text-muted">Sent to Claude: it reads this at its next step, without stopping.</div>
              </div>
            )}
            {queue.length > 0 && (
              <div className="mb-2 space-y-1">
                {queue.map((q, i) => (
                  <div key={i} className="flex items-center gap-2 rounded-lg border border-dashed border-line bg-sunken/60 px-3 py-1.5 text-xs">
                    <Clock size={12} className="shrink-0 text-muted" />
                    <span className="min-w-0 flex-1 truncate">
                      {q.text || "(image)"}
                      {q.images.length > 0 && q.text && <span className="text-muted"> + {q.images.length} image{q.images.length > 1 ? "s" : ""}</span>}
                    </span>
                    <button onClick={() => setQueue((all) => all.filter((_, j) => j !== i))} className="rounded p-0.5 text-muted hover:text-ink" aria-label="Remove queued message">
                      <X size={12} />
                    </button>
                  </div>
                ))}
                <div className="flex items-center gap-2 px-1 text-[0.7rem] text-muted">
                  {paused || failed ? (
                    <>
                      Paused, since the reply {failed ? "failed" : "was stopped"}.
                      <button onClick={() => (replying ? setPaused(false) : send("", []))} className="text-accent hover:underline">
                        Send now
                      </button>
                    </>
                  ) : (
                    "Queued: sends when Claude is done."
                  )}
                </div>
              </div>
            )}
            {reload && (
              <div
                role="status"
                className={`mb-2 flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs ${
                  reload.state === "error" ? "border-red-500/40 text-danger" : "border-line text-muted"
                }`}
              >
                {reload.state === "busy" ? <Loader2 size={12} className="animate-spin" /> : <RotateCw size={12} />}
                <span className="flex-1">{reload.text}</span>
                {reload.state !== "busy" && (
                  <button onClick={() => setReload(null)} aria-label="Dismiss" className="rounded p-0.5 hover:bg-sunken hover:text-ink">
                    <X size={12} />
                  </button>
                )}
              </div>
            )}
            {slash && (
              <SlashPanel
                ui={slash}
                chat={chat}
                cwd={session?.cwd ?? newDraft?.cwd ?? null}
                model={currentModel}
                mode={mode}
                onModel={setModel}
                send={(t) => (replying ? setQueue((q) => [...q, { text: t, images: [] }]) : send(t, []))}
                onSettings={(card) => window.dispatchEvent(new CustomEvent("lens:open-settings", { detail: card }))}
                onTerminal={(cmd) => window.dispatchEvent(new CustomEvent("lens:terminal-claude", { detail: cmd }))}
                onClose={() => setSlash(null)}
              />
            )}
            {quote && (
              <div className="mb-1.5 flex items-center gap-2 rounded-lg border border-line bg-sunken px-2.5 py-1.5 text-xs text-muted">
                <Reply size={12} className="shrink-0 text-accent" />
                <span className="shrink-0 font-medium text-ink">Replying to</span>
                <span className="min-w-0 flex-1 truncate">{quote}</span>
                <button onClick={() => setQuote(null)} className="shrink-0 rounded p-0.5 hover:bg-panel hover:text-ink" aria-label="Cancel reply">
                  <X size={12} />
                </button>
              </div>
            )}
            <Composer
              inputRef={inputRef}
              placeholder={
                session
                  ? "Reply, or type / for commands"
                  : newDraft?.cwd
                    ? "What should Claude do in this folder?"
                    : "Pick a folder first"
              }
              disabled={!session && !newDraft?.cwd}
              running={replying}
              onSend={(text, images) => picked(text, images) || send(quoted(text), images)}
              onQueue={(text, images) => picked(text, images) || void steer(quoted(text), images)}
              onShiftTab={cycleMode}
              cwd={session?.cwd ?? newDraft?.cwd ?? null}
              onStop={() => {
                if (queue.length) setPaused(true); // like Esc in the terminal: don't fire the queued messages
                if (rootPending) chat.stop(rootPending.runId);
              }}
              footer={
                <div className="flex flex-wrap items-center gap-2">
                  {newDraft && !rootPending && <FolderChip value={newDraft.cwd} onChange={setDraftFolder} recent={recent} />}
                  {newDraft?.cwd && !rootPending && (
                    <WorktreeToggle
                      cwd={newDraft.cwd}
                      on={!!newDraft.worktree}
                      onChange={(on) => {
                        rememberWorktree(newDraft.cwd, on);
                        chat.setDraft({ cwd: newDraft.cwd, worktree: on });
                      }}
                    />
                  )}
                  {elsewhere ? null : <span className="@2xl/chat:hidden"><ModePicker mode={mode} cliMode={chat.settings?.cliMode} onChange={setMode} /></span>}
                  <select
                    value={currentModel}
                    onChange={(e) => setModel(e.target.value)}
                    aria-label="Model for this message"
                    title="Model for this message (default is set in Settings)"
                    className="rounded-lg bg-sunken px-1.5 py-0.5 text-[0.7rem] text-muted hover:text-ink"
                  >
                    {MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              }
            />
            </>
            )}
          </div>
        </div>
      )}
      </div>
      </div>
    </main>
    </CwdContext.Provider>
  );
}

// "claude-opus-5-5" -> "Opus 5.5"
function prettyModel(m: string | null) {
  const x = m?.match(/(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?/i);
  return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] ? `.${x[3]}` : ""}` : null;
}

// The permission mode for your next messages. Shift+Tab in the message box cycles it, like the terminal.
function ModePicker({ mode, cliMode, onChange, header }: { mode: RootMode; cliMode?: RootMode; onChange: (m: RootMode) => void; header?: boolean }) {
  const cur = PERMISSION_MODES.find((m) => m.id === mode)!;
  const Icon = mode === "plan" ? Eye : mode === "bypassPermissions" ? ShieldOff : mode === "auto" ? Sparkles : mode === "acceptEdits" ? Pencil : ShieldCheck;
  return (
    <label
      title={`${cur.hint}. Shift+Tab in the message box switches modes.`}
      className={`items-center gap-1 rounded-lg ${header ? "hidden border border-line px-2 py-1 text-xs @2xl/chat:flex" : "flex bg-sunken px-1.5 py-0.5 text-[0.7rem]"} ${mode === "bypassPermissions" ? "text-danger" : mode === "default" ? "text-muted" : "text-accent"}`}
    >
      <Icon size={11} className="shrink-0" />
      <select value={mode} onChange={(e) => onChange(e.target.value as RootMode)} aria-label="Permission mode" className={`bg-transparent ${header ? "max-w-[7.5rem] @5xl:max-w-none" : ""}`}>
        {PERMISSION_MODES.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
            {m.id === cliMode ? " (your CLI default)" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}

// Delete in the header: one click (and a confirm) ends whatever Claude has the
// session open, then moves it to the trash. Same rules as the sidebar's Delete.
function DeleteSession({ active, onDelete }: { active?: ActiveInfo; onDelete: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const can = canEndAndDelete(active);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await onDelete();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="relative shrink-0">
      <button
        onClick={() => setOpen((o) => !o)}
        disabled={!can}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Delete session"
        title={can ? "Delete session" : DESKTOP_BUSY}
        className={`rounded-lg p-1.5 disabled:opacity-40 ${open ? "bg-danger/10 text-danger" : "text-muted hover:bg-sunken hover:text-danger"}`}
      >
        <Trash2 size={14} />
      </button>
      {open && (
        <div role="dialog" className="absolute right-0 top-9 z-40 w-72 rounded-xl border border-line bg-panel p-3 text-xs shadow-xl">
          <p className="text-ink">{deleteText(active)}</p>
          {err && <p className="mt-2 text-danger">{err}</p>}
          <div className="mt-3 flex justify-end gap-2">
            <button onClick={() => setOpen(false)} className="rounded-md px-2.5 py-1 text-muted hover:bg-sunken hover:text-ink">
              Cancel
            </button>
            <button
              autoFocus
              onClick={() => void go()}
              disabled={busy}
              className="flex items-center gap-1.5 rounded-md bg-danger px-2.5 py-1 font-medium text-white hover:opacity-90 disabled:opacity-60"
            >
              {busy && <Loader2 size={12} className="animate-spin" />} Delete
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
