"use client";

import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  GitFork,
  BellRing,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderTree,
  History,
  List,
  House as HomeIcon,
  PanelLeftClose,
  PanelLeftOpen,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Power,
  RotateCw,
  Search,
  Settings as SettingsIcon,
  SquareTerminal,
  Store,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { forkSession } from "@/lib/fork";
import { setCollapsed, toggleSidebar, useSidebarCollapsed } from "@/lib/sidebar";
import { setSidebarWidth, SIDEBAR_W, startDrag } from "@/lib/resize";
import type { Review } from "@/hooks/useReview";
import type { TreeChat } from "@/hooks/useTreeChat";
import { ReviewSidebar, ReviewSidebarTitle } from "./ReviewSidebar";
import { PlanUsage } from "./Usage";
import type { SessionSummary } from "@/lib/types";

function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function StatusDot({ s }: { s: SessionSummary }) {
  if (!s.active) return null;
  const where = s.active.entrypoint === "desktop" ? "desktop app" : s.active.byLens ? "Vlens" : "terminal";
  if (s.active.waitingFor) return <span title={`Needs you: ${s.active.waitingFor} (${where})`} className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />;
  return s.active.status === "busy" ? (
    <span title={`Working (${where})`} className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
  ) : (
    <span title={`Open, waiting for you (${where})`} className="h-2 w-2 shrink-0 rounded-full border-[1.5px] border-emerald-500" />
  );
}

// The word at the end of a row: what it needs from you, "now" while it works, or when it last moved.
function Status({ s }: { s: SessionSummary }) {
  const w = s.active?.waitingFor;
  if (w) return <span className="shrink-0 text-[0.7rem] font-semibold text-warning">{/plan/i.test(w) ? "plan" : "asks"}</span>;
  if (s.active?.status === "busy") return <span className="shrink-0 text-[0.7rem] text-success">now</span>;
  return <span className="shrink-0 text-[0.7rem] text-muted">{ago(s.updatedAt)}</span>;
}

type Actions = Pick<
  TreeChat,
  | "renameSession"
  | "pinSession"
  | "archiveSession"
  | "forgetRecent"
  | "endSession"
  | "reloadSession"
  | "deleteSession"
  | "limits"
  | "refreshingLimits"
  | "refreshLimits"
  | "crashed"
  | "handleCrashed"
  | "restoredNote"
  | "clearRestoredNote"
>;

interface Props {
  sessions: SessionSummary[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onSettings: () => void;
  onMarketplace: () => void;
  marketplaceOpen: boolean;
  onHistory: () => void;
  historyOpen: boolean;
  onHome: () => void;
  settingsOpen: boolean;
  tab: "sessions" | "review";
  onTab: (t: "sessions" | "review") => void;
  review: Review;
  onPickPr: (url: string) => void;
  actions: Actions;
  open: boolean;
  onClose: () => void;
}

// ☰ at the top-left of every view. On a narrow window it opens the sidebar over
// the page; on a wide one it only shows while the sidebar is hidden (the sidebar
// has its own Hide button), and brings it back (also ⌘B).
export function MenuButton({ onClick, className = "" }: { onClick: () => void; className?: string }) {
  const collapsed = useSidebarCollapsed();
  return (
    <button
      onClick={() => (window.matchMedia("(min-width: 768px)").matches ? toggleSidebar() : onClick())}
      className={`rounded-md p-0.5 text-muted hover:bg-sunken hover:text-ink ${collapsed ? "" : "md:hidden"} ${className}`}
      aria-label="Show sidebar"
      title="Show the sidebar (⌘B)"
    >
      <PanelLeftOpen size={18} />
    </button>
  );
}

export function Sidebar({
  sessions,
  activeId,
  onSelect,
  onNew,
  onSettings,
  onMarketplace,
  marketplaceOpen,
  onHistory,
  historyOpen,
  onHome,
  settingsOpen,
  tab,
  onTab,
  review,
  actions,
  open,
  onClose,
}: Props) {
  const needsYou = review.prs.filter((p) => p.lane === "needsYou").length;
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);

  // The bar shows running sessions, pinned ones, and the one you have open
  // (so you can still end and delete it after it stops).
  const matches = (s: SessionSummary) =>
    !q || s.title.toLowerCase().includes(q.toLowerCase()) || s.projectName.toLowerCase().includes(q.toLowerCase());
  // Archived sessions sit in their own list at the bottom, unless one is running
  // in a terminal or the desktop app (that can't hide).
  const isArchived = (s: SessionSummary) => !!s.archivedAt && !(s.active && !s.active.byLens);
  const shown = sessions.filter((s) => !isArchived(s));
  // Stable order, so items don't jump around while you use them.
  const pinned = shown
    .filter((s) => s.pinOrder !== undefined && matches(s))
    .sort((a, b) => a.pinOrder! - b.pinOrder!);
  const active = shown
    .filter((s) => s.pinOrder === undefined && (s.active || s.id === activeId) && matches(s))
    .sort((a, b) => (b.active?.startedAt ?? Infinity) - (a.active?.startedAt ?? Infinity));
  // Sessions Vlens started or replied in lately. Their `claude -p` process exits
  // after each reply, so without this they'd vanish when you switch away.
  const recent = shown
    .filter((s) => s.pinOrder === undefined && !s.active && s.id !== activeId && s.recentAt && matches(s))
    .sort((a, b) => b.recentAt!.localeCompare(a.recentAt!));
  // Running ones first, then the ones Vlens touched lately: one list, by folder.
  const both = [...active, ...recent];
  // A fork shows under the session it came from, wherever that one is (Pinned or
  // Sessions), even when the fork itself is older than the Recent window.
  // (Worked out before the search filter, so a search still finds such a fork.)
  const inBar = new Set(shown.filter((s) => s.pinOrder !== undefined || s.active || s.id === activeId || s.recentAt).map((s) => s.id));
  for (let grew = true; grew; ) {
    grew = false;
    for (const s of shown)
      if (!inBar.has(s.id) && s.forkedFrom && inBar.has(s.forkedFrom) && s.pinOrder === undefined) {
        inBar.add(s.id);
        grew = true;
      }
  }
  const oldForks = shown.filter((s) => inBar.has(s.id) && !s.recentAt && !s.active && s.pinOrder === undefined && s.id !== activeId && matches(s));
  const listed = [...pinned, ...both, ...oldForks];
  const visible = new Set(listed.map((s) => s.id));
  const kids = new Map<string, SessionSummary[]>();
  for (const s of listed)
    if (s.forkedFrom && s.forkedFrom !== s.id && visible.has(s.forkedFrom) && s.pinOrder === undefined) kids.set(s.forkedFrom, [...(kids.get(s.forkedFrom) ?? []), s]);
  const nested = new Set([...kids.values()].flat().map((s) => s.id));
  const current = [...both, ...oldForks].filter((s) => !nested.has(s.id));
  // Sections you folded (remembered).
  const [folded, setFolded] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      setFolded(new Set(JSON.parse(localStorage.getItem(SECTIONS_KEY) || "[]")));
    } catch {}
  }, []);
  const toggleSection = (k: string) =>
    setFolded((f) => {
      const n = new Set(f);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      try {
        localStorage.setItem(SECTIONS_KEY, JSON.stringify([...n]));
      } catch {}
      return n;
    });
  // Sessions that need you (a question, a permission, a plan), for the jump button and ⌘].
  const waiting = shown.filter((x) => x.active?.waitingFor).sort((a, b) => (a.active!.startedAt ?? 0) - (b.active!.startedAt ?? 0));
  const jump = useCallback(() => {
    if (!waiting.length) return;
    const i = waiting.findIndex((x) => x.id === activeId);
    onSelect(waiting[(i + 1) % waiting.length].id);
  }, [waiting, activeId, onSelect]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "]") {
        e.preventDefault();
        jump();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [jump]);
  const archived = sessions.filter((s) => isArchived(s) && matches(s)).sort((a, b) => b.archivedAt!.localeCompare(a.archivedAt!));
  // Folded until you open it (remembered), or while you search or have one open.
  const [showArchived, setShowArchived] = useState(false);
  useEffect(() => {
    try {
      setShowArchived(localStorage.getItem(ARCHIVED_KEY) === "open");
    } catch {}
  }, []);
  const toggleArchived = () =>
    setShowArchived((v) => {
      try {
        localStorage.setItem(ARCHIVED_KEY, v ? "closed" : "open");
      } catch {}
      return !v;
    });
  const archivedOpen = showArchived || !!q || archived.some((s) => s.id === activeId);

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  // Group sessions by the folder they run in (remembered in this browser).
  const [grouped, setGrouped] = useState(true);
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      setGrouped(localStorage.getItem(GROUP_KEY) !== "flat");
      setFlipped(new Set(JSON.parse(localStorage.getItem(FLIPPED_KEY) || "[]")));
    } catch {}
  }, []);
  const toggleGrouped = () =>
    setGrouped((g) => {
      try {
        localStorage.setItem(GROUP_KEY, g ? "flat" : "grouped");
      } catch {}
      return !g;
    });
  // Forks sit under the session they came from; a parent's forks can be folded (remembered).
  const [foldedForks, setFoldedForks] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      setFoldedForks(new Set(JSON.parse(localStorage.getItem(FORKS_KEY) || "[]")));
    } catch {}
  }, []);
  const toggleForks = (id: string) =>
    setFoldedForks((f) => {
      const n = new Set(f);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      try {
        localStorage.setItem(FORKS_KEY, JSON.stringify([...n]));
      } catch {}
      return n;
    });
  const toggleFold = (key: string) =>
    setFlipped((f) => {
      const next = new Set(f);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        localStorage.setItem(FLIPPED_KEY, JSON.stringify([...next]));
      } catch {}
      return next;
    });

  // A section's sessions, either as they are or under folder headers. Folders
  // keep the order of their first session, so the most relevant stays on top.
  const list = (section: string, items: SessionSummary[]) => {
    if (!grouped) return <div className="space-y-0.5">{tree(items, false)}</div>;
    const groups = new Map<string, SessionSummary[]>();
    for (const s of items) {
      const k = s.cwd ?? s.projectDir;
      groups.set(k, [...(groups.get(k) ?? []), s]);
    }
    // Two folders with the same name (e.g. two "app" repos) show their parent too.
    const names = new Map<string, number>();
    for (const [, g] of groups) names.set(g[0].projectName, (names.get(g[0].projectName) ?? 0) + 1);
    const label = (k: string, g: SessionSummary[]) => {
      const n = g[0].projectName;
      if ((names.get(n) ?? 0) < 2 || !g[0].cwd) return n;
      return g[0].cwd.split("/").filter(Boolean).slice(-2).join("/");
    };
    return (
      <div className="space-y-1">
        {[...groups.entries()].map(([k, g]) => {
          const key = `${section}:${k}`;
          // Active folders start open, Pinned and Recent ones closed; a click flips that
          // (remembered). The folder of the session you have open always shows it.
          const open = (section === "sessions") !== flipped.has(key) || g.some((s) => s.id === activeId) || !!q;
          return (
            <div key={k}>
              <button
                onClick={() => toggleFold(key)}
                title={`${g[0].cwd ?? k}\n${open ? "Click to fold" : `${g.length} folded, click to show`}`}
                className="group/f flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs text-muted hover:text-ink"
              >
                <Folder size={12} className="shrink-0" />
                <span className="truncate font-medium">{label(k, g)}</span>
                {!open && <span className="ml-auto flex shrink-0 items-center gap-0.5 text-[0.65rem]">{g.length} <ChevronRight size={11} /></span>}
                {!open && g.some((s) => s.active?.status === "busy") && (
                  <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" title="Something in here is working" />
                )}
              </button>
              {open && <div className="space-y-0.5 pl-3">{tree(g, true)}</div>}
            </div>
          );
        })}
      </div>
    );
  };

  // Each session with its forks under it (see `kids`).
  const tree = (items: SessionSummary[], inFolder: boolean) => {
    const has = (s: SessionSummary, id: string | null | undefined): boolean => !!id && (kids.get(s.id) ?? []).some((c) => c.id === id || has(c, id));
    const node = (s: SessionSummary, seen: Set<string>): React.ReactNode => {
      const children = seen.has(s.id) ? [] : (kids.get(s.id) ?? []);
      const open = !foldedForks.has(s.id) || has(s, activeId) || !!q;
      const next = new Set(seen).add(s.id);
      return (
        <div key={s.id} className="space-y-0.5">
          {item(s, inFolder, children.length ? { count: children.length, open, onToggle: () => toggleForks(s.id) } : undefined)}
          {open && children.length > 0 && (
            <div className="space-y-0.5">
              {children.map((c, i) => (
                <div key={c.id} className="relative pl-5">
                  <span aria-hidden className={`pointer-events-none absolute -top-0.5 left-[13px] w-2 border-l border-muted/50 ${i === children.length - 1 ? "h-[18px] rounded-bl-md border-b" : "h-[calc(100%+2px)]"}`} />
                  {i < children.length - 1 && <span aria-hidden className="pointer-events-none absolute left-[13px] top-4 w-2 border-t border-muted/50" />}
                  {node(c, next)}
                </div>
              ))}
            </div>
          )}
        </div>
      );
    };
    return items.map((s) => node(s, new Set()));
  };

  const item = (s: SessionSummary, inFolder = false, forks?: Forks) => (
    <SessionItem
      key={s.id}
      s={s}
      inFolder={inFolder}
      forks={forks}
      selected={s.id === activeId}
      onSelect={() => {
        onSelect(s.id);
        onClose();
      }}
      actions={actions}
      run={run}
      onOpen={(id) => {
        onSelect(id);
        onClose();
      }}
    />
  );

  return (
    <>
      <div
        onClick={onClose}
        className={`fixed inset-0 z-30 bg-black/30 transition-opacity md:hidden ${open ? "opacity-100" : "pointer-events-none opacity-0"}`}
      />
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 shrink-0 flex-col border-r border-line bg-sunken lens-sidebar transition-transform md:relative md:translate-x-0 ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {/* Like a Mac window's title area: room for the traffic lights, what needs you, hide. */}
        <div data-drag className="flex h-[52px] shrink-0 items-center gap-1 px-3">
          {/* In PR Review this row is its title (Home is a Sessions page; the rail goes there). */}
          {tab === "review" ? (
            <ReviewSidebarTitle review={review} />
          ) : (
            <>
              <button
                onClick={() => {
                  onHome();
                  onClose();
                }}
                className="rounded-md p-1 text-muted hover:bg-panel hover:text-ink"
                title="Home (⇧⌘H)"
                aria-label="Home"
              >
                <HomeIcon size={15} />
              </button>
              <span className="flex-1" />
            </>
          )}
          {waiting.length > 0 && (
            <button
              onClick={jump}
              aria-label={`${waiting.length} session${waiting.length === 1 ? "" : "s"} need you. Jump to the next one (⌘])`}
              title="Jump to the next session that needs you (⌘])"
              className="relative rounded-md p-1 text-warning hover:bg-panel"
            >
              <BellRing size={15} />
              <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-amber-500 px-0.5 text-[0.55rem] font-semibold text-amber-950">{waiting.length}</span>
            </button>
          )}
          <button onClick={() => setCollapsed(true)} className="hidden rounded-md p-1 text-muted hover:bg-panel hover:text-ink md:block" aria-label="Hide sidebar" title="Hide the sidebar (⌘B)">
            <PanelLeftClose size={16} />
          </button>
          <button onClick={onClose} className="text-muted md:hidden" aria-label="Close sidebar">
            <X size={18} />
          </button>
        </div>

        {/* Sessions | PR Review */}
        <div className="mx-3 mb-2 flex rounded-lg bg-panel p-0.5 text-xs md:hidden">
          {(
            [
              ["sessions", "Sessions"],
              ["review", "PR Review"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => onTab(id)}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
                tab === id && !settingsOpen && !marketplaceOpen && !historyOpen ? "bg-sunken font-medium text-ink" : "text-muted hover:text-ink"
              }`}
            >
              {label}
              {id === "review" && needsYou > 0 && (
                <span className="rounded-full bg-amber-500 px-1.5 text-[0.65rem] font-medium leading-4 text-amber-950" title={`${needsYou} PR${needsYou === 1 ? "" : "s"} need your review`}>
                  {needsYou}
                </span>
              )}
            </button>
          ))}
        </div>

        {tab === "review" ? (
          <ReviewSidebar review={review} onDone={onClose} />
        ) : (
          <>
        <div className="px-3">
          <label className="flex items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-sm">
            <Search size={14} className="text-muted" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search sessions"
              className="w-full bg-transparent outline-none placeholder:text-muted"
            />
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event("lens:switcher"))}
              title="Search everything: sessions, PRs, actions"
              className="shrink-0 rounded border border-line px-1 text-[0.65rem] text-muted hover:border-accent hover:text-accent"
            >
              ⌘K
            </button>
          </label>
        </div>

        <nav className="mt-3 flex-1 overflow-y-auto px-2 pb-4 scroll-thin">
          <CrashedBanner actions={actions} run={run} />
          {pinned.length > 0 && (
            <>
              <Section first label="Pinned" count={pinned.length} open={!folded.has("pinned") || !!q} onToggle={() => toggleSection("pinned")} />
              {(!folded.has("pinned") || !!q) && <div className="mb-1">{list("pinned", pinned)}</div>}
            </>
          )}
          <Section
            first={pinned.length === 0}
            label="Sessions"
            count={current.length}
            open={!folded.has("sessions") || !!q}
            onToggle={() => toggleSection("sessions")}
            action={
              <button
                onClick={toggleGrouped}
                className="rounded p-0.5 text-muted hover:bg-panel hover:text-ink"
                title={grouped ? "Show as one list" : "Group by folder"}
                aria-label={grouped ? "Show as one list" : "Group by folder"}
              >
                {grouped ? <List size={12} /> : <FolderTree size={12} />}
              </button>
            }
          />
          {(!folded.has("sessions") || !!q) && (
            <>
              {list("sessions", current)}
              {current.length === 0 && <p className="px-3 py-4 text-center text-xs text-muted">{q ? "No matches" : "No sessions yet. Start one in a terminal or with New session."}</p>}
            </>
          )}
          {archived.length > 0 && (
            <>
              <Section label="Archived" count={archived.length} open={archivedOpen} onToggle={toggleArchived} />
              {archivedOpen && list("archived", archived)}
            </>
          )}
        </nav>
          </>
        )}

        {/* New session and History belong to Sessions; PR Review keeps them only on a narrow window. */}
        <div className={`items-center gap-1.5 border-t border-line px-3 py-2.5 ${tab === "review" ? "flex md:hidden" : "flex"}`}>
          <button
            onClick={() => {
              onNew();
              onClose();
            }}
            className="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-sm hover:border-accent hover:text-accent"
          >
            <Plus size={14} /> New session <span className="text-[0.7rem] text-muted">⌘N</span>
          </button>
          <button
            onClick={() => {
              onHistory();
              onClose();
            }}
            title="History (⌘Y)"
            aria-label="History"
            className={`rounded-lg p-2 ${historyOpen ? "bg-panel text-ink shadow-sm" : "text-muted hover:bg-panel/60 hover:text-ink"}`}
          >
            <History size={15} />
          </button>
          <button
            onClick={() => {
              onSettings();
              onClose();
            }}
            title="Settings (⌘,)"
            aria-label="Settings"
            className={`rounded-lg p-2 md:hidden ${settingsOpen ? "bg-panel text-ink shadow-sm" : "text-muted hover:bg-panel/60 hover:text-ink"}`}
          >
            <SettingsIcon size={15} />
          </button>
        </div>
        <button
          onClick={() => {
            onMarketplace();
            onClose();
          }}
          className={`md:hidden mx-2 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm ${
            marketplaceOpen ? "bg-panel text-ink shadow-sm" : "text-muted hover:bg-panel/60 hover:text-ink"
          }`}
        >
          <Store size={14} /> Marketplace
        </button>
        {/* On a wide window these live at the bottom of the left rail (SpaceRail). */}
        <div className="md:hidden">
          <PlanUsage limits={actions.limits} refreshing={actions.refreshingLimits} onRefresh={actions.refreshLimits} />
        </div>

        {error && (
          <div className="m-2 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-danger">
            <span className="flex-1">{error}</span>
            <button onClick={() => setError(null)} aria-label="Dismiss">
              <X size={13} />
            </button>
          </div>
        )}

        {/* Drag the right edge to make it wider or narrower; double-click for the default. */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          title="Drag to resize · double-click to reset"
          onPointerDown={(e) => {
            const left = e.currentTarget.parentElement!.getBoundingClientRect().left;
            let w = 0;
            startDrag(e, "col-resize", (x) => setSidebarWidth((w = x - left)), () => w && setSidebarWidth(w, true));
          }}
          onDoubleClick={() => setSidebarWidth(SIDEBAR_W.def, true)}
          className="absolute inset-y-0 -right-1 z-10 hidden w-2 cursor-col-resize after:absolute after:inset-y-0 after:left-[3px] after:w-0.5 after:transition-colors hover:after:bg-accent/50 md:block"
        />
      </aside>
    </>
  );
}

// Sessions whose process stopped unexpectedly (crash, reboot), with one-click restore.
function CrashedBanner({ actions, run }: { actions: Actions; run: (fn: () => Promise<void>) => Promise<void> }) {
  const { crashed, restoredNote } = actions;
  const [opening, setOpening] = useState<string | null>(null);
  const restore = async (key: string) => {
    setOpening(key);
    await run(() => actions.handleCrashed(key, "restore"));
    setOpening(null);
  };
  if (restoredNote.length)
    return (
      <div className="mb-3 flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
        <span className="flex-1">
          Reopened {restoredNote.length === 1 ? `“${restoredNote[0]}”` : `${restoredNote.length} sessions`} in a new terminal window.
        </span>
        <button onClick={actions.clearRestoredNote} aria-label="Dismiss">
          <X size={13} />
        </button>
      </div>
    );
  if (!crashed.length) return null;
  return (
    <div className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
      <div className="mb-1.5 flex items-center gap-1.5 font-medium text-warning">
        <AlertTriangle size={13} /> {crashed.length === 1 ? "A session" : `${crashed.length} sessions`} stopped unexpectedly
      </div>
      <ul className="mb-2 space-y-0.5">
        {crashed.slice(0, 4).map((c) => (
          <li key={c.key} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate" title={c.cwd}>
              {c.title}
            </span>
            <button className="text-accent hover:underline disabled:opacity-60" disabled={!!opening} onClick={() => restore(c.key)}>
              {opening === c.key || opening === "all" ? "Opening…" : "Restore"}
            </button>
          </li>
        ))}
      </ul>
      <div className="flex gap-3">
        {crashed.length > 1 && (
          <button className="font-medium text-accent hover:underline" disabled={!!opening} onClick={() => restore("all")}>
            Restore all
          </button>
        )}
        <button className="text-muted hover:underline" onClick={() => run(() => actions.handleCrashed("all", "dismiss"))}>
          Dismiss
        </button>
      </div>
    </div>
  );
}

const GROUP_KEY = "lens.sidebarGrouping";
const FORKS_KEY = "lens.foldedForks"; // sessions whose forks you folded
const FLIPPED_KEY = "lens.flippedFolders"; // folders flipped from their default (Active open, others closed)
const ARCHIVED_KEY = "lens.archivedOpen"; // the Archived list is folded or open
const SECTIONS_KEY = "lens.foldedSections"; // Pinned or Sessions folded

// A section's heading (Pinned, Sessions, Archived): small caps and a count pill, so it
// reads as a heading at a glance and not as one more folder row. Sections after the
// first sit under a thin line.
function Section({ label, count, open, onToggle, action, first }: { label: string; count: number; open: boolean; onToggle: () => void; action?: React.ReactNode; first?: boolean }) {
  return (
    <div className={`flex items-center gap-1 px-2 pb-1.5 ${first ? "" : "mt-2 border-t border-line/70 pt-3"}`}>
      <button onClick={onToggle} aria-expanded={open} className="group flex min-w-0 flex-1 items-center gap-1.5 text-left text-[0.68rem] font-bold uppercase tracking-[0.08em] text-ink/70 hover:text-ink">
        <ChevronRight size={12} className={`shrink-0 text-muted transition-transform group-hover:text-ink ${open ? "rotate-90" : ""}`} />
        {label}
        <span className="rounded-full bg-line/70 px-1.5 text-[0.65rem] font-semibold tracking-normal text-muted">{count}</span>
      </button>
      {action}
    </div>
  );
}

type Confirm = "end" | "delete" | null;

type Forks = { count: number; open: boolean; onToggle: () => void };

function SessionItem({
  s,
  inFolder,
  selected,
  onSelect,
  actions,
  run,
  onOpen,
  forks,
}: {
  s: SessionSummary;
  forks?: Forks; // it has forks shown under it
  inFolder?: boolean; // under a folder header, so the folder name is already shown
  selected: boolean;
  onSelect: () => void;
  actions: Actions;
  run: (fn: () => Promise<void>) => Promise<void>;
  onOpen: (id: string) => void; // open another session (its fork)
}) {
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(s.title);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // The menu is drawn in a portal at a fixed spot, so the scrolling list can't clip
  // it. Near the bottom of the window it opens upward instead.
  const [pos, setPos] = useState<{ right: number; top?: number; bottom?: number } | null>(null);
  const openMenu = () => {
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return;
    const right = window.innerWidth - r.right;
    setPos(r.bottom + 340 > window.innerHeight ? { right, bottom: window.innerHeight - r.top + 4 } : { right, top: r.bottom + 4 });
    setMenu(true);
    setConfirm(null);
  };

  // Close the menu on a click outside it, Escape, scrolling or resizing.
  useEffect(() => {
    if (!menu) return;
    const close = () => {
      setMenu(false);
      setConfirm(null);
    };
    const off = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !menuRef.current?.contains(t)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close();
      trigger.current?.focus();
    };
    const scroll = (e: Event) => !menuRef.current?.contains(e.target as Node) && close();
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", off);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    await run(fn);
    setBusy(false);
    setMenu(false);
    setConfirm(null);
  };

  const toTerminal = async () => {
    const res = await fetch(`/api/sessions/${s.id}/terminal`, { method: "POST" });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Couldn't open the terminal.");
  };

  const saveName = async () => {
    setRenaming(false);
    const t = name.trim();
    if (t && t !== s.title) await run(() => actions.renameSession(s.id, t));
    else setName(s.title);
  };

  // A desktop-app session can be ended while it's idle, not mid-reply (see endSession).
  const canEnd = s.active?.entrypoint === "cli" || s.active?.status === "idle";
  const menuItem = "flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-sunken disabled:opacity-40";

  return (
    <div ref={ref} className="group relative">
      {renaming ? (
        <div className="rounded-lg bg-panel px-2.5 py-2 shadow-sm">
          <input
            autoFocus
            onFocus={(e) => e.currentTarget.select()} // typing replaces the old name
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                setName(s.title);
                setRenaming(false);
              }
            }}
            className="w-full rounded border border-accent bg-bg px-1.5 py-0.5 text-sm outline-none"
          />
        </div>
      ) : (
        <button
          onClick={onSelect}
          title={s.cwd ? `${s.title}\n${s.cwd}` : s.title}
          aria-current={selected}
          className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 pr-8 text-left transition ${selected ? "bg-panel shadow-sm" : "hover:bg-panel/60"}`}
        >
          <span className="flex w-2 shrink-0 justify-center">
            <StatusDot s={s} />
          </span>
          <span className="min-w-0 flex-1 truncate text-sm">
            {s.title}
            {!inFolder && <span className="ml-1.5 text-[0.7rem] text-muted">{s.projectName}</span>}
          </span>
          {forks && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                forks.onToggle();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  forks.onToggle();
                }
              }}
              title={forks.open ? "Hide its forks" : `Show ${forks.count} fork${forks.count > 1 ? "s" : ""}`}
              aria-label={forks.open ? "Hide forks" : "Show forks"}
              aria-expanded={forks.open}
              className="flex shrink-0 items-center gap-0.5 rounded px-0.5 text-muted hover:bg-sunken hover:text-ink"
            >
              {!forks.open && <span className="text-[0.65rem]">{forks.count}</span>}
              <ChevronDown size={12} className={`transition-transform ${forks.open ? "" : "-rotate-90"}`} />
            </span>
          )}
          <Status s={s} />
        </button>
      )}

      {!renaming && (
        <button
          ref={trigger}
          onClick={() => {
            if (menu) {
              setMenu(false);
              setConfirm(null);
            } else openMenu();
          }}
          aria-label="Session actions"
          aria-haspopup="menu"
          aria-expanded={menu}
          className={`absolute right-1.5 top-1.5 rounded-md p-1 text-muted hover:bg-sunken hover:text-ink ${
            menu ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus:opacity-100"
          }`}
        >
          <MoreHorizontal size={15} />
        </button>
      )}

      {menu && pos && createPortal(
        <div
          ref={menuRef}
          role="menu"
          style={{ right: pos.right, top: pos.top, bottom: pos.bottom }}
          className="no-drag-overlay fixed z-[70] w-56 overflow-hidden rounded-lg border border-line bg-panel py-1 shadow-xl"
        >
          {confirm === "end" ? (
            <ConfirmBox
              text={
                s.active?.entrypoint === "desktop"
                  ? "Stop the desktop app's claude for this session? The conversation is kept; your next message in the app picks it up again."
                  : "End the running Claude process for this session? Whatever it's doing in that terminal stops."
              }
              action="End session"
              busy={busy}
              onYes={() => act(() => actions.endSession(s.id))}
              onNo={() => setConfirm(null)}
            />
          ) : confirm === "delete" ? (
            <ConfirmBox
              text="Delete this session? Its files move to Vlens's trash folder, so you can get them back."
              action="Delete"
              busy={busy}
              onYes={() => act(() => actions.deleteSession(s.id))}
              onNo={() => setConfirm(null)}
            />
          ) : (
            <>
              <button
                className={menuItem}
                onClick={() => {
                  setMenu(false);
                  setName(s.title);
                  setRenaming(true);
                }}
              >
                <Pencil size={13} /> Rename
              </button>
              <button
                className={menuItem}
                disabled={!s.messageCount}
                title="A copy with its whole history, in the same folder; the original stays as it is"
                onClick={() =>
                  act(async () => {
                    const r = await forkSession(s.id);
                    if (r.id) onOpen(r.id);
                  })
                }
              >
                <GitFork size={13} /> Fork
              </button>
              <button className={menuItem} disabled={!s.messageCount} title="claude --resume … --fork-session, in Terminal" onClick={() => act(() => forkSession(s.id, true).then(() => {}))}>
                <SquareTerminal size={13} /> Fork in Terminal
              </button>
              <button className={menuItem} onClick={() => act(() => actions.pinSession(s.id, s.pinOrder === undefined))}>
                {s.pinOrder !== undefined ? <PinOff size={13} /> : <Pin size={13} />}{" "}
                {s.pinOrder !== undefined ? "Unpin" : "Pin"}
              </button>
              {s.archivedAt ? (
                <button className={menuItem} onClick={() => act(() => actions.archiveSession(s.id, false))}>
                  <ArchiveRestore size={13} /> Unarchive
                </button>
              ) : (
                <button
                  className={menuItem}
                  disabled={!!s.active && !s.active.byLens}
                  title={
                    s.active && !s.active.byLens
                      ? "It's open in a terminal or the desktop app. End it there first."
                      : "Put it away in Archived. Open it from there any time; sending a message brings it back."
                  }
                  onClick={() => act(() => actions.archiveSession(s.id, true))}
                >
                  <Archive size={13} /> Archive
                </button>
              )}
              {s.recentAt && !s.active && s.pinOrder === undefined && !s.archivedAt && (
                <button className={menuItem} onClick={() => act(() => actions.forgetRecent(s.id))}>
                  <X size={13} /> Remove from Recent
                </button>
              )}
              {(!s.active || s.active.byLens) && (
                <button
                  className={menuItem}
                  disabled={s.active?.status === "busy" || !s.messageCount}
                  title={
                    s.active?.status === "busy"
                      ? "Wait for Claude to finish (or stop it) first"
                      : "Restart Claude on this conversation, so it re-reads CLAUDE.md, settings, skills, hooks and MCP servers"
                  }
                  onClick={() => act(() => actions.reloadSession(s.id))}
                >
                  <RotateCw size={13} /> Reload
                </button>
              )}
              {(!s.active || s.active.byLens) && (
                <button
                  className={menuItem}
                  disabled={!!s.active}
                  title={s.active ? "Wait for Vlens's reply to finish (or stop it) first" : "Opens claude --resume in Terminal or iTerm"}
                  onClick={() => act(toTerminal)}
                >
                  <SquareTerminal size={13} /> Continue in terminal
                </button>
              )}
              {s.active && (
                <button
                  className={menuItem}
                  disabled={!canEnd}
                  title={canEnd ? undefined : "Claude is working on this in the desktop app. Wait for it to finish first."}
                  onClick={() => setConfirm("end")}
                >
                  <Power size={13} /> End session
                </button>
              )}
              <button
                className={`${menuItem} text-danger`}
                disabled={!!s.active}
                title={s.active ? "End the session first" : undefined}
                onClick={() => setConfirm("delete")}
              >
                <Trash2 size={13} /> Delete
              </button>
            </>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}

function ConfirmBox(p: { text: string; action: string; busy: boolean; onYes: () => void; onNo: () => void }) {
  return (
    <div className="space-y-2 px-3 py-2 text-xs">
      <p className="text-muted">{p.text}</p>
      <div className="flex justify-end gap-1.5">
        <button onClick={p.onNo} className="rounded-md px-2 py-1 hover:bg-sunken">
          Cancel
        </button>
        <button
          onClick={p.onYes}
          disabled={p.busy}
          className="rounded-md bg-danger px-2 py-1 font-medium text-on-accent disabled:opacity-50"
        >
          {p.busy ? "…" : p.action}
        </button>
      </div>
    </div>
  );
}
