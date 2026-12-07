#!/usr/bin/env python3
"""Vlens topic memory: one Claude Code hook script for long-running work.

Installed by Vlens (Settings > Topic memory) into ~/.claude/settings.json as
SessionStart, UserPromptSubmit and PreCompact hooks, tagged "# vlens-memory-hook".
argv[1] is the config file Vlens writes:
  { "enabled": true, "roots": ["/abs/workspace", ...], "timestamps": true, "checkpointOnCompact": true }

Outside the configured workspace roots it prints nothing and exits 0, so other
sessions are not touched. Inside a root:
  SessionStart      -> the topic-memory rules, the current time and session id,
                       the root's MEMORY.md index when started in a subfolder,
                       and a checkpoint request right after a compaction.
  UserPromptSubmit  -> the current time, so entries in sessions that run for
                       days are stamped with the real time.
  PreCompact        -> what the compaction summary must keep.
"""
import json
import os
import re
import sys
from datetime import datetime

RULES = """Topic memory is on for this workspace (set up by Vlens).
- A topic is a piece of work with a goal that spans sessions (a feature, an investigation, an agent). Tickets live inside a topic.
- Topic files are `topic-<short-kebab-name>.md` in {memory}. `MEMORY.md` there is the index only: one line per topic, grouped Active / Waiting / Done.
- At the start, match the user's first message to a topic in the index and read that file. Unclear or two matches: ask "Continue <topic> or start a new topic?". No match: ask before creating one.
- Topic file sections: Status (current state, next step, blocked on what), Decisions (+ why), Findings (+ evidence), Open questions, Tickets & PRs, Sessions.
- Update the topic file right away, not at the end: after a decision, a confirmed finding, an opened PR or ticket, results a subagent returns, and before switching topics. Distilled facts only, no chat logs. Mark unconfirmed items "assumption".
- If the work drifts to another topic, say so and switch files.
- Before acting on a Status entry older than 3 days, re-check it (gh, Jira) and update it."""

STAMP_RULE = (
    "Start every Status, Decision, Finding and Open-question entry with [YYYY-MM-DD HH:MM TZ · <session-id-8>], "
    "taken from the latest '[topic-memory] Now:' line (never guess the time). When updating an entry keep the old "
    "stamp and add '→ updated <new stamp>'. Add the session id to the topic's Sessions list the first time."
)


def encode(path):
    # How Claude Code names a folder's project directory under ~/.claude/projects.
    return re.sub(r"[^A-Za-z0-9]", "-", path)


def load_config(file):
    try:
        with open(file, encoding="utf-8") as f:
            c = json.load(f)
        return c if isinstance(c, dict) else {}
    except Exception:
        return {}


def find_root(cwd, roots):
    best = None
    for r in roots:
        if not isinstance(r, str) or not r:
            continue
        r = os.path.realpath(r)
        if (cwd == r or cwd.startswith(r + os.sep)) and (best is None or len(r) > len(best)):
            best = r
    return best


def context(event, text):
    print(json.dumps({"hookSpecificOutput": {"hookEventName": event, "additionalContext": text}}))


def main():
    try:
        data = json.load(sys.stdin)
    except Exception:
        return
    cfg = load_config(sys.argv[1]) if len(sys.argv) > 1 else {}
    if not cfg.get("enabled"):
        return
    cwd = os.path.realpath(data.get("cwd") or os.getcwd())
    root = find_root(cwd, cfg.get("roots") or [])
    if not root:
        return

    event = data.get("hook_event_name", "")
    stamps = cfg.get("timestamps", True)
    checkpoint = cfg.get("checkpointOnCompact", True)
    sid = (data.get("session_id") or "")[:8]
    now = f"{datetime.now().astimezone().strftime('%Y-%m-%d %H:%M %Z')} · session {sid}"
    memory = os.path.join(os.path.expanduser("~"), ".claude", "projects", encode(root), "memory")

    if event == "SessionStart":
        parts = [RULES.format(memory=memory + "/")]
        if stamps:
            parts += [STAMP_RULE, f"[topic-memory] Now: {now}"]
        index = os.path.join(memory, "MEMORY.md")
        # In the root itself Claude Code loads this index already; in a subfolder it doesn't.
        if cwd != root and os.path.isfile(index):
            with open(index, encoding="utf-8") as f:
                parts.append(f"Started in a subfolder of {root}, so here is its memory index:\n{f.read()}")
        if checkpoint and data.get("source") == "compact":
            parts.append(
                "Context was just compacted. Before going on, write any decision, finding or status from the "
                "summary that is not in the active topic file yet."
            )
        context("SessionStart", "\n\n".join(parts))
    elif event == "UserPromptSubmit" and stamps:
        context("UserPromptSubmit", f"[topic-memory] Now: {now}")
    elif event == "PreCompact" and checkpoint:
        print(
            "When summarizing, keep: (1) the active topic file name, (2) every decision, finding and status change "
            "from this session with its timestamp, marking which ones are not yet written to the topic file, "
            "(3) open questions and the next step."
        )


if __name__ == "__main__":
    main()
