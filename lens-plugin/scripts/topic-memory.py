#!/usr/bin/env python3
"""Vlens topic memory: one Claude Code hook script for long-running work.

Installed by Vlens (Settings > Topic memory) into ~/.claude/settings.json as
SessionStart, UserPromptSubmit and PreCompact hooks, tagged "# vlens-memory-hook".
argv[1] is the config file Vlens writes:
  { "enabled": true, "roots": ["/abs/workspace", ...], "timestamps": true, "checkpointOnCompact": true }

Outside the configured workspace roots it prints nothing and exits 0, so other
sessions are not touched. Inside a root:
  SessionStart      -> the topic-memory rules, the current time and session id,
                       the root's TOPICS.md index, and a checkpoint request
                       right after a compaction.

The index is TOPICS.md, not MEMORY.md: MEMORY.md belongs to Claude Code's own
auto memory (keyed on the git repo, so a repo below the root has its own), and
two systems writing one file in two formats would drift apart.
  UserPromptSubmit  -> the current time, so entries in sessions that run for
                       days are stamped with the real time.
  PreCompact        -> what the compaction summary must keep.
"""
import json
import os
import re
import sys
from datetime import datetime

RULES = """Topic memory is on for this workspace {root} (set up by Vlens).
- A topic is a piece of work with a goal that spans sessions (a feature, an investigation, an agent). Tickets live inside a topic.
- Topic files are `topic-<short-kebab-name>.md` in {memory}. `TOPICS.md` there is their index only: one line per topic, grouped Active / Waiting / Done. Always use this folder, even when the session runs in a repo below the workspace.
- Who owns what: decisions, findings, status and open questions of long-running work go in topic files, not in auto memory. Auto memory (`MEMORY.md` and its files) keeps facts about the user, their feedback and references. Never list topic files in `MEMORY.md`, and never edit `MEMORY.md` as part of topic memory.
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


INDEX_LIMIT = 8000  # characters of TOPICS.md passed in, so a long index cannot flood the session start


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
        parts = [RULES.format(root=root, memory=memory + "/")]
        if stamps:
            parts += [STAMP_RULE, f"[topic-memory] Now: {now}"]
        index = os.path.join(memory, "TOPICS.md")
        try:
            with open(index, encoding="utf-8") as f:
                text = f.read(INDEX_LIMIT + 1)
        except OSError:
            text = None
        if text is None:
            parts.append("No TOPICS.md yet: no topics in this workspace so far.")
        else:
            if len(text) > INDEX_LIMIT:
                text = text[:INDEX_LIMIT] + "\n[cut here: TOPICS.md is long; move Done topics to the end or trim them]"
            parts.append(f"Topic index ({index}):\n{text}")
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
