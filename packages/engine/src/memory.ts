// The project's memory (item 2026-11-30-010; the researchers' definition,
// docs/specs/2026-11-15-researchers-team-design.md:212-213): which known memory plugin Claude Code's
// record shows installed for a project, and the line crew learn and crew detect end with. The engine
// writes to no memory itself: a memory is reached through its tools, which only a session calls.

import {
  claudeConfigFolder,
  installedPlugin,
  PLUGIN_SCOPES,
  readInstalledPlugins,
} from "./claude-plugins.ts";
import { HARNESS_LESSON } from "./knowledge.ts";
import type { KnowledgeEntry } from "./types.ts";

/** The memories the engine knows, in the order it names them. */
export const MEMORY_PLUGINS = [
  "wizardingcode-mem",
  "claude-mem",
  "basic-memory",
  "honcho",
] as const;

/** The install is the person's to choose (ADR 0025): the tip asks, never installs. */
export const MEMORY_TIP =
  "tip: wizardingcode-mem keeps a project's memory on this machine; ask the person before installing it: claude plugin marketplace add WizardingCode-io/wizardingcode-plugins, then claude plugin install wizardingcode-mem@wizardingcode-plugins";

/**
 * The known memories Claude Code's record shows installed for the project at `root`, at any scope,
 * by a key of the record that starts with `<name>@`; null where the record cannot be read. Only these
 * names ever leave this function, never a key or a value of the record.
 */
export function projectMemories(env: NodeJS.ProcessEnv, root: string): string[] | null {
  const record = readInstalledPlugins(claudeConfigFolder(env));
  if (record === "unread") return null;
  const keys = Object.keys(record.plugins);
  return MEMORY_PLUGINS.filter((name) =>
    keys.some(
      (key) =>
        key.startsWith(`${name}@`) &&
        PLUGIN_SCOPES.some((scope) => installedPlugin(record, key, scope, root) !== "absent"),
    ),
  );
}

/**
 * The line crew learn ends with, or null where it wrote no entry. Only an unmarked entry is named for
 * the memory: a memory installed at user scope serves every project on the machine, and rule 13 keeps
 * a marked entry, and a harness lesson, where `visibleTo` keeps it (security lead's R-1).
 */
export function memoryLine(
  memories: readonly string[] | null,
  entries: readonly KnowledgeEntry[],
): string | null {
  if (entries.length === 0) return null;
  if (!memories?.includes("wizardingcode-mem")) return MEMORY_TIP;
  const kept = (e: KnowledgeEntry) => e.confidential !== false || e.kind === HARNESS_LESSON;
  const save = entries.filter((e) => !kept(e)).map((e) => e.id);
  const marked = entries.filter(kept).map((e) => e.id);
  const parts = [
    ...(save.length ? [`save ${save.join(", ")} there too (its memory_save tool)`] : []),
    ...(marked.length ? [`marked ${marked.join(", ")} stay in the base alone`] : []),
  ];
  return `memory: wizardingcode-mem is installed: ${parts.join("; ")}`;
}

/** The line crew detect ends with: the tip where wizardingcode-mem is not installed or the record is unread. */
export function detectMemoryLine(memories: readonly string[] | null): string | null {
  return memories?.includes("wizardingcode-mem") ? null : MEMORY_TIP;
}
