// What Claude Code says it installed: its own record of installed plugins, read and never written
// (ADR 0025, the amendment of item 2026-11-28-002). The file is Claude Code's and no documented
// interface, so every value is held to a shape before it is given, and anything else is said.

import { realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { readRegular } from "./fs.ts";

/** The scopes Claude Code installs a plugin at. */
export type PluginScope = "user" | "project" | "local";
export const PLUGIN_SCOPES: readonly PluginScope[] = ["user", "project", "local"];

/** A version as the engine prints it: no space, no control character, at most 64 characters. */
export const PLUGIN_VERSION = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,63}$/;
/** A commit as Claude Code writes it: a git object name of SHA-1 or SHA-256. */
export const PLUGIN_COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

const RECORD_MAX_BYTES = 1024 * 1024;
const RECORD_VERSION = 2;

/** Claude Code's record as read: its `plugins` object, or `unread` for anything else there. */
export type InstalledPlugins = { plugins: Record<string, unknown> } | "unread";

/** What the record holds of one plugin for a project at a scope. */
export type InstalledPlugin = { version: string; commit: string | null } | "absent" | "odd";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The configuration folder Claude Code keeps its record in: `CLAUDE_CONFIG_DIR` where it is set,
 * else `HOME`'s `.claude`; null where the one that names it is no absolute path, since the engine
 * and Claude Code would resolve a relative one against different folders.
 */
export function claudeConfigFolder(env: NodeJS.ProcessEnv): string | null {
  const config = env.CLAUDE_CONFIG_DIR;
  if (config !== undefined && config !== "") return isAbsolute(config) ? config : null;
  const home = env.HOME;
  return home !== undefined && isAbsolute(home) ? join(home, ".claude") : null;
}

/** Claude Code's record of installed plugins in a configuration folder: a regular file under its cap, of version 2 with a `plugins` object. */
export function readInstalledPlugins(folder: string | null): InstalledPlugins {
  if (folder === null) return "unread";
  const bytes = readRegular(join(folder, "plugins", "installed_plugins.json"), RECORD_MAX_BYTES);
  if (!(bytes instanceof Buffer)) return "unread";
  let data: unknown;
  try {
    data = JSON.parse(bytes.toString("utf8"));
  } catch {
    return "unread";
  }
  if (!isObject(data) || data.version !== RECORD_VERSION || !isObject(data.plugins))
    return "unread";
  return { plugins: data.plugins };
}

/** The folder a path names, through its links; null where it names none. */
function folderOf(path: unknown): string | null {
  if (typeof path !== "string") return null;
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/**
 * What the record holds of a plugin at a scope for the project at `root`: the first entry of the
 * plugin's own at that scope and, at the project's scopes, for that folder. Its version and commit
 * where each has its shape, `odd` where one has another, `absent` where no entry matches.
 */
export function installedPlugin(
  record: { plugins: Record<string, unknown> },
  plugin: string,
  scope: PluginScope,
  root: string,
): InstalledPlugin {
  const entries = Object.hasOwn(record.plugins, plugin) ? record.plugins[plugin] : undefined;
  if (!Array.isArray(entries)) return "absent";
  const here = folderOf(root);
  const entry = entries.find(
    (candidate): candidate is Record<string, unknown> =>
      isObject(candidate) &&
      candidate.scope === scope &&
      (scope === "user" || (here !== null && folderOf(candidate.projectPath) === here)),
  );
  if (entry === undefined) return "absent";
  const { version, gitCommitSha } = entry;
  if (typeof version !== "string" || !PLUGIN_VERSION.test(version)) return "odd";
  if (gitCommitSha === undefined) return { version, commit: null };
  if (typeof gitCommitSha !== "string" || !PLUGIN_COMMIT.test(gitCommitSha)) return "odd";
  return { version, commit: gitCommitSha };
}
