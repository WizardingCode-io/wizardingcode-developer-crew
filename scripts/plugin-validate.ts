// The plugin check's validation of one plugin folder (item 2026-12-04-003). It runs
// `claude plugin validate <folder> --json` and makes every warning an error but one: the bin/
// folder that claude.ai refuses and Claude Code loads, which the user chose to keep on 2026-12-04.
// The validator runs without --strict so its own verdict (`success`) stays readable beside that
// warning; this script is what fails on a warning.

import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

/** The start of the one warning the check accepts, as Claude Code 2.1.336 words it. */
const BIN_WARNING = "claude.ai refuses a plugin with files in its bin/ folder";
export const ACCEPTED_HEADING =
  "accepted (the user's decision of 2026-12-04, plugins/core/bin stays):";
const NOT_A_REPORT = "the validator's output is not a report";
const UNEXPLAINED = "the validator failed and its report names no warning or error";
const USAGE = "usage: bun scripts/plugin-validate.ts <plugin folder>";
/** The report of a whole plugin, with room to spare: spawnSync's default cuts at 1 MiB. */
const MAX_REPORT_BYTES = 64 * 1024 * 1024;

export interface Verdict {
  ok: boolean;
  accepted: string[];
  refused: string[];
}
/** What a run of the validator gave: `status` is null when a signal ended it, `error` set when it did not start. */
export interface Ran {
  status: number | null;
  stdout: string;
  error?: string;
}
export type Runner = (command: string, args: string[]) => Ran;

interface Issue {
  path: string;
  message: string;
}
interface Entry {
  file: string;
  type: string;
  errors: Issue[];
  warnings: Issue[];
}
interface Report {
  success: boolean;
  entries: Entry[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function issuesOf(value: unknown): Issue[] | null {
  if (!Array.isArray(value)) return null;
  const issues: Issue[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.path !== "string" || typeof item.message !== "string")
      return null;
    issues.push({ path: item.path, message: item.message });
  }
  return issues;
}

function entryOf(value: unknown): Entry | null {
  if (!isRecord(value) || typeof value.file !== "string" || typeof value.type !== "string")
    return null;
  const errors = issuesOf(value.errors);
  const warnings = issuesOf(value.warnings);
  return errors && warnings ? { file: value.file, type: value.type, errors, warnings } : null;
}

/** The validator's report, or null when the output is not one. */
function reportOf(output: string): Report | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || typeof parsed.success !== "boolean" || !Array.isArray(parsed.contents))
    return null;
  const entries: Entry[] = [];
  for (const value of [parsed.manifest, ...parsed.contents]) {
    const entry = entryOf(value);
    if (!entry) return null;
    entries.push(entry);
  }
  return { success: parsed.success, entries };
}

const lineOf = (entry: Entry, issue: Issue) => `${entry.file} · ${issue.path} · ${issue.message}`;

/** Reads the validator's report for `folder`: everything is refused but the bin/ warning of that folder, once. */
export function validationVerdict(output: string, folder: string): Verdict {
  const report = reportOf(output);
  if (!report) return { ok: false, accepted: [], refused: [NOT_A_REPORT] };
  const bin = resolve(folder, "bin");
  const accepted: string[] = [];
  const refused: string[] = [];
  for (const entry of report.entries) {
    for (const error of entry.errors) refused.push(lineOf(entry, error));
    for (const warning of entry.warnings) {
      const isTheBinWarning =
        warning.path === "bin" &&
        entry.type === "plugin" &&
        entry.file === bin &&
        warning.message.startsWith(BIN_WARNING);
      const list = isTheBinWarning && accepted.length === 0 ? accepted : refused;
      list.push(lineOf(entry, warning));
    }
  }
  if (!report.success && refused.length === 0) refused.push(UNEXPLAINED);
  return { ok: refused.length === 0, accepted, refused };
}

/** Runs the validator on `folder` through `run` and gives the exit status and the lines to print. */
export function runValidation(
  folder: string | undefined,
  run: Runner,
): { status: number; lines: string[] } {
  if (!folder || folder.startsWith("-")) return { status: 1, lines: [USAGE] };
  const ran = run("claude", ["plugin", "validate", folder, "--json"]);
  if (ran.error !== undefined)
    return { status: 1, lines: [`the validator did not start: ${ran.error}`] };
  const lines: string[] = [];
  if (ran.status === null) lines.push("the validator was ended by a signal");
  else if (ran.status !== 0) lines.push(`the validator exited ${ran.status}`);
  const verdict = validationVerdict(ran.stdout, folder);
  if (verdict.refused.length > 0)
    lines.push("refused:", ...verdict.refused.map((line) => `  ${line}`));
  if (verdict.accepted.length > 0)
    lines.push(ACCEPTED_HEADING, ...verdict.accepted.map((line) => `  ${line}`));
  return { status: ran.status === 0 && verdict.ok ? 0 : 1, lines };
}

/** The validator as a process: the command and its argument list, never a shell. */
const spawned: Runner = (command, args) => {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: MAX_REPORT_BYTES });
  return { status: result.status, stdout: result.stdout ?? "", error: result.error?.message };
};

if (import.meta.main) {
  const folder = process.argv[2];
  const { status, lines } = runValidation(folder, spawned);
  for (const line of lines) console.log(line);
  console.log(`${status === 0 ? "passed" : "failed"}: the validation of ${folder ?? "no folder"}`);
  process.exit(status);
}
