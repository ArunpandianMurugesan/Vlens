/* eslint-disable @typescript-eslint/no-explicit-any -- reads untyped CLI JSON */
import "server-only";
import os from "node:os";
import path from "node:path";
import { jsonStore } from "./jsonStore";
import { getLimits, probe } from "./limits";
import { listSkills } from "./skills";
import type { Skill, SlashCommand } from "./types";

// Short descriptions for the CLI's own commands (skills bring their own).
const BUILT_IN: Record<string, string> = {
  clear: "Start the conversation fresh",
  compact: "Summarize the conversation to free up context",
  context: "Show what's using the context window",
  usage: "Show plan usage and limits",
  model: "Show or switch the model",
  effort: "Set how hard the model thinks",
  fast: "Toggle fast mode",
  init: "Create a CLAUDE.md for this project",
  "security-review": "Review pending changes for security issues",
  "code-review": "Review the current changes for bugs",
  simplify: "Clean up the changed code",
  rename: "Rename this session",
  recap: "Summarize the session so far",
  mcp: "Show MCP server status",
  agents: "Manage sub-agents",
  config: "Show settings",
  "output-style": "Change the output style",
  insights: "Insights about your sessions",
  goal: "Set a goal for the session",
  loop: "Run a prompt on a repeating interval",
  schedule: "Schedule a recurring cloud agent",
  "reload-skills": "Reload skills from disk",
  resume: "Open another session",
  memory: "Open the CLAUDE.md files Claude reads",
  status: "Session, model, folder and account",
  hooks: "Manage hooks",
  permissions: "Permission rules",
  reload: "Restart Claude on this conversation (re-reads CLAUDE.md, settings, skills, MCP)",
};

// Vlens shows its own menu or screen for these (lib/slash.ts), so offer them
// even when the CLI leaves them out of its list.
const OWN = ["model", "effort", "output-style", "config", "resume", "memory", "status", "mcp", "hooks", "permissions", "reload"];

const probing = new Map<string, number>(); // folder -> when we last fetched its list

// The CLI's command names for a folder, or the last list we have.
async function cliNames(folder: string): Promise<string[]> {
  const { commands = {} } = await getLimits();
  return commands[folder] ?? Object.values(commands).at(-1) ?? [];
}

// What the CLI says about each command when a Claude starts (its reply to
// "initialize", as the SDK asks): the descriptions, argument hints and aliases
// the terminal's "/" menu shows. Kept by name; a folder's own list (limits.ts)
// says which ones it has.
interface CommandInfo {
  name: string;
  description: string;
  argumentHint?: string;
  aliases?: string[];
  builtin?: boolean;
}
const infoStore = jsonStore<Record<string, CommandInfo>>("commands.json", () => ({}));
let lastInfo = "";

export function recordCommandInfo(cmds: unknown) {
  if (!Array.isArray(cmds) || !cmds.length) return;
  const key = JSON.stringify(cmds);
  if (key === lastInfo) return; // every Claude reports it; write only when it changes
  lastInfo = key;
  void infoStore.update((s) => {
    for (const c of cmds as any[]) {
      if (typeof c?.name !== "string") continue;
      s[c.name] = {
        name: c.name,
        description: String(c.description ?? "").slice(0, 300), // the menu shows one line
        ...(c.argumentHint ? { argumentHint: String(c.argumentHint) } : {}),
        ...(Array.isArray(c.aliases) && c.aliases.length ? { aliases: c.aliases.filter((a: unknown) => typeof a === "string") } : {}),
        ...(c.builtin ? { builtin: true } : {}),
      };
    }
  });
}

// Command info by name and by each alias: a folder's list can name a command
// by its alias ("compound-engineering:ce-plan" for "compound-engineering:ce:plan").
async function commandInfo(): Promise<Map<string, CommandInfo>> {
  const out = new Map<string, CommandInfo>();
  for (const c of Object.values(await infoStore.load())) for (const n of [c.name, ...(c.aliases ?? [])]) if (!out.has(n)) out.set(n, c);
  return out;
}

// The CLI names a plugin skill by its folder ("compound-engineering:ce-plan"),
// though its SKILL.md may call it something else ("ce:plan").
const cliName = (s: Skill) => (s.plugin ? `${s.plugin}:${path.basename(s.path)}` : s.name);

// Short names the terminal takes for a "plugin:skill" command, mapped to the
// name `claude -p` (what Vlens runs) knows it by. The terminal takes "/ce:plan"
// or "/ce-plan" for "compound-engineering:ce-plan", but `claude -p` reads those
// as plain text. Each command's SKILL.md name comes first, for the menu. A
// short name two commands share, or that is a command of its own, is left out.
function shortNames(names: string[], info: Map<string, CommandInfo>, skills: Skill[]): Map<string, string> {
  const taken = new Map<string, string>(); // bare names the CLI knows -> their command
  for (const full of names) for (const n of [full, info.get(full)?.name, ...(info.get(full)?.aliases ?? [])]) if (n && !n.includes(":")) taken.set(n, full);
  for (const n of OWN) taken.set(n, n);
  const out = new Map<string, string | null>();
  const add = (short: string, full: string) => {
    if (!short || (taken.has(short) && taken.get(short) !== full)) return;
    out.set(short, out.has(short) && out.get(short) !== full ? null : full);
  };
  const after = (n: string) => n.slice(n.indexOf(":") + 1);
  for (const full of names) {
    const i = info.get(full);
    if (i?.name.includes(":")) add(after(i.name), full);
    for (const s of skills) if (s.plugin && cliName(s) === full) add(s.name.slice(s.plugin.length + 1), full);
    for (const n of [full, ...(i?.aliases ?? [])]) if (n.includes(":")) add(after(n), full);
  }
  return new Map([...out].filter((e): e is [string, string] => e[1] !== null));
}

// "/ce:plan add login" -> "/compound-engineering:ce-plan add login", so a skill
// typed the way the terminal takes it runs here too. Anything else is unchanged.
export async function cliCommand(prompt: string, cwd: string | null | undefined): Promise<string> {
  const m = /^\/([^\s/]+)(?=\s|$)/.exec(prompt);
  if (!m) return prompt;
  const names = await cliNames(cwd ?? os.homedir());
  if (names.includes(m[1])) return prompt;
  const full = shortNames(names, await commandInfo(), await listSkills(cwd ?? undefined).catch(() => [])).get(m[1]);
  return full ? `/${full}${prompt.slice(m[0].length)}` : prompt;
}

export async function slashCommands(cwd?: string): Promise<SlashCommand[]> {
  const folder = cwd ?? os.homedir();
  const { commands = {}, skills: skillList } = await getLimits();
  if (!commands[folder] && Date.now() - (probing.get(folder) ?? 0) > 10 * 60_000) {
    // Not seen this folder yet: show the last list we have now, and fetch this
    // folder's own (it can add project commands) in the background.
    probing.set(folder, Date.now());
    void probe(undefined, folder);
  }
  let names = await cliNames(folder);

  const skills = await listSkills(cwd).catch(() => []);
  const desc = new Map<string, string>();
  for (const s of skills) {
    desc.set(cliName(s), s.description);
    desc.set(s.name, s.description);
    desc.set(s.name.split(":").pop()!, s.description); // synced skills show up as "plugin:name"
  }
  const info = await commandInfo();
  const skillNames = new Set(skillList ?? []);
  // Each command's short name (its SKILL.md name first), so typing "/ce:plan" finds it in the menu.
  const alias = new Map<string, string>();
  for (const [short, full] of shortNames(names, info, skills)) if (!alias.has(full)) alias.set(full, short);
  names = [...names, ...OWN.filter((n) => !names.includes(n))];
  return names.map((name) => {
    const i = info.get(name);
    const d = desc.get(name) ?? desc.get(name.split(":").pop()!);
    return {
      name,
      // The CLI's own words first, as the terminal shows them.
      description: i?.description || d || BUILT_IN[name] || "",
      kind: skillNames.has(name) || (i ? !i.builtin : !!d) ? "skill" : "command",
      ...(alias.has(name) ? { alias: alias.get(name) } : {}),
      ...(i?.argumentHint ? { hint: i.argumentHint } : {}),
    };
  });
}
