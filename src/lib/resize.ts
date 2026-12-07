"use client";

import { useSyncExternalStore } from "react";
import { SIDEBAR_W_KEY } from "./themeScript";

// Drag-to-resize for the sidebar and the terminal, and where the terminal sits.
// Sizes are plain numbers in localStorage; a missing or broken one means "default".

export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function readNum(key: string): number | null {
  try {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function writeNum(key: string, n: number | null) {
  try {
    if (n === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(Math.round(n)));
  } catch {}
}

// Follows the pointer from a mousedown on a drag handle until it's let go.
// onMove gets the pointer position; the cursor stays the same everywhere while
// dragging, and text doesn't get selected. Iframes/xterm can't swallow moves
// because a cover sits over the whole page while dragging.
export function startDrag(e: React.PointerEvent, cursor: "col-resize" | "row-resize", onMove: (x: number, y: number) => void, onEnd?: () => void) {
  if (e.button !== 0) return;
  e.preventDefault();
  // Added on the first move, not on press, so a double-click still reaches the handle.
  let cover: HTMLDivElement | null = null;
  const move = (ev: PointerEvent) => {
    if (!cover) {
      cover = document.createElement("div");
      cover.style.cssText = `position:fixed;inset:0;z-index:9999;cursor:${cursor}`;
      document.body.appendChild(cover);
    }
    onMove(ev.clientX, ev.clientY);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("blur", up);
    if (!cover) return; // a plain click: nothing moved
    cover.remove();
    onEnd?.();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("blur", up);
}

// ---- Sidebar width ----
// Kept in a CSS variable on <html> (globals.css reads it), so dragging doesn't
// re-render the app. The boot script sets it before the first paint.
export const SIDEBAR_W = { min: 220, max: 480, def: 288 };

export function setSidebarWidth(px: number, save = false) {
  const w = clamp(px, SIDEBAR_W.min, SIDEBAR_W.max);
  document.documentElement.style.setProperty("--sidebar-w", `${w}px`);
  if (save) writeNum(SIDEBAR_W_KEY, w === SIDEBAR_W.def ? null : w);
}

// ---- Terminal dock ----
export type Dock = "right" | "bottom";
const DOCK_KEY = "lens.terminalDock";
export const TERM_W_KEY = "lens.terminalWidth"; // when on the right (the side panel's width)
export const TERM_H_KEY = "lens.terminalHeight"; // when at the bottom

const dockListeners = new Set<() => void>();
// Under the chat unless you moved it to the right.
const readDock = (): Dock => {
  try {
    return localStorage.getItem(DOCK_KEY) === "right" ? "right" : "bottom";
  } catch {
    return "bottom";
  }
};

export function setDock(d: Dock) {
  try {
    if (d === "right") localStorage.setItem(DOCK_KEY, d);
    else localStorage.removeItem(DOCK_KEY);
  } catch {}
  for (const l of dockListeners) l();
}

export function useDock(): Dock {
  return useSyncExternalStore(
    (l) => {
      dockListeners.add(l);
      // Another window changed it.
      const onStorage = (e: StorageEvent) => e.key === DOCK_KEY && l();
      window.addEventListener("storage", onStorage);
      return () => {
        dockListeners.delete(l);
        window.removeEventListener("storage", onStorage);
      };
    },
    readDock,
    () => "bottom",
  );
}
