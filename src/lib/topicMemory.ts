import "server-only";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { addHook, listHooks, removeHook } from "./hooks";
import { jsonStore } from "./jsonStore";
import { DATA_DIR, PLUGIN_DIR } from "./paths";
import type { MemoryConfig, MemoryStatus } from "./types";

// Topic memory: keeps long-running work (10+ day sessions, many sessions per
// feature) in one file per topic, with every entry stamped with when and in which
// session it was discussed. It is three Claude Code hooks running one script
// (lens-plugin/scripts/topic-memory.py). They sit in ~/.claude/settings.json, so
// they apply to terminal sessions too, but the script does nothing outside the
// workspace folders you pick here.

const run = promisify(execFile);
const TAG = "# vlens-memory-hook"; // hooks.ts shows it as "managed by vlens-memory"
const MANAGED = "vlens-memory";
const EVENTS = ["SessionStart", "UserPromptSubmit", "PreCompact"] as const;
const CONFIG_FILE = path.join(DATA_DIR, "topic-memory.json");
// Copied out of the app, so the hooks keep working when Vlens moves or updates.
const SCRIPT = path.join(DATA_DIR, "hooks", "topic-memory.py");
const SOURCE = path.join(PLUGIN_DIR, "scripts", "topic-memory.py");

const DEFAULT: MemoryConfig = { enabled: false, roots: [], timestamps: true, checkpointOnCompact: true };
const store = jsonStore<Partial<MemoryConfig>>("topic-memory.json", () => ({}));

export async function getMemoryConfig(): Promise<MemoryConfig> {
  return { ...DEFAULT, ...(await store.load()) };
}

// How Claude Code names a folder's project directory under ~/.claude/projects.
const encode = (p: string) => p.replace(/[^A-Za-z0-9]/g, "-");
export const memoryDirFor = (root: string) => path.join(os.homedir(), ".claude", "projects", encode(root), "memory");

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const hookCommand = () => `python3 -I ${quote(SCRIPT)} ${quote(CONFIG_FILE)} ${TAG}`;

// The hooks run python3. On a Mac without the command line tools, /usr/bin/python3
// is a stub that opens an install dialog, which would pop up on every prompt. Running
// it to check would open that dialog too, so on a Mac look before running it.
async function pythonOk(): Promise<boolean> {
  if (process.platform === "darwin") {
    const where = await run("/bin/sh", ["-c", "command -v python3"], { timeout: 5000 }).then(
      (r) => r.stdout.trim(),
      () => "",
    );
    if (!where) return false;
    if (where === "/usr/bin/python3" && !(await run("xcode-select", ["-p"], { timeout: 5000 }).then(() => true, () => false)))
      return false;
  }
  try {
    await run("python3", ["-c", "print(1)"], { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

async function managedHooks() {
  return (await listHooks()).hooks.filter((h) => h.managedBy === MANAGED);
}

async function copyScript() {
  await fs.mkdir(path.dirname(SCRIPT), { recursive: true });
  await fs.copyFile(SOURCE, SCRIPT);
  await fs.chmod(SCRIPT, 0o755);
}

// The hooks run a copy of the script, so after a Vlens update the copy can be
// older than the app. Called when the app opens: refreshes the copy if it is
// installed and differs. Never installs it.
export async function refreshMemoryScript(): Promise<void> {
  try {
    const [have, want] = await Promise.all([fs.readFile(SCRIPT, "utf8"), fs.readFile(SOURCE, "utf8")]);
    if (have !== want) await copyScript();
  } catch {
    // Not installed, or the source is missing: nothing to refresh.
  }
}

async function install() {
  await copyScript();
  const cmd = hookCommand();
  const have = await managedHooks();
  // A hook from an older install (another path): replace it.
  for (const h of have) if (h.hook.command !== cmd) await removeHook(h.id);
  const current = new Set(have.filter((h) => h.hook.command === cmd).map((h) => h.event));
  for (const event of EVENTS)
    if (!current.has(event)) await addHook({ scope: "user", event, hook: { type: "command", command: cmd, timeout: 10 } });
}

async function uninstall() {
  for (const h of await managedHooks()) await removeHook(h.id);
}

export async function getMemoryStatus(): Promise<MemoryStatus> {
  const config = await getMemoryConfig();
  const hooks = await managedHooks();
  const roots = await Promise.all(
    config.roots.map(async (root) => {
      const memoryDir = memoryDirFor(root);
      const files = await fs.readdir(memoryDir).catch(() => [] as string[]);
      return {
        root,
        memoryDir,
        exists: await fs.stat(root).then((s) => s.isDirectory(), () => false),
        topics: files.filter((f) => /^topic-.+\.md$/.test(f)).length,
        hasIndex: files.includes("TOPICS.md"),
      };
    }),
  );
  return {
    config,
    installed: EVENTS.every((e) => hooks.some((h) => h.event === e && h.enabled)),
    paused: hooks.some((h) => !h.enabled),
    python: await pythonOk(),
    roots,
  };
}

// Saves what's valid in the patch, then adds or removes the hooks to match.
export async function updateMemoryConfig(patch: Partial<MemoryConfig>): Promise<MemoryStatus> {
  if (patch.roots !== undefined) {
    if (!Array.isArray(patch.roots) || patch.roots.some((r) => typeof r !== "string" || !path.isAbsolute(r)))
      throw new Error("Workspace folders must be full paths.");
    for (const r of patch.roots)
      if (!(await fs.stat(r).then((s) => s.isDirectory(), () => false))) throw new Error(`${r} isn't a folder on this Mac.`);
  }
  const next = { ...(await getMemoryConfig()) };
  if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
  // Stored with symlinks resolved: the hook script matches the session's real path
  // and names the memory folder after it, so the folder shown here must match.
  if (patch.roots) next.roots = [...new Set(await Promise.all(patch.roots.map((r) => fs.realpath(r))))];
  if (typeof patch.timestamps === "boolean") next.timestamps = patch.timestamps;
  if (typeof patch.checkpointOnCompact === "boolean") next.checkpointOnCompact = patch.checkpointOnCompact;

  const on = next.enabled && next.roots.length > 0;
  if (on && !(await pythonOk()))
    throw new Error("Topic memory needs python3. Install the Xcode command line tools (xcode-select --install), then try again.");

  await store.update((s) => Object.assign(s, next));
  if (on) await install();
  else await uninstall();
  return getMemoryStatus();
}
