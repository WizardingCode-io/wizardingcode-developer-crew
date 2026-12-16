// Item 2026-12-04-003: the plugin check accepts one warning of `claude plugin validate`, the bin/
// folder that claude.ai refuses and Claude Code loads, for the one folder it is given, and fails on
// every other warning or error (the user's decision of 2026-12-04).

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ACCEPTED_HEADING,
  type Ran,
  runValidation,
  validationVerdict,
} from "../../../scripts/plugin-validate.ts";

const ITEM = "2026-12-04-003";
const FOLDER = "plugins/core";
const ROOT = resolve(FOLDER);
const BIN =
  "claude.ai refuses a plugin with files in its bin/ folder, though Claude Code loads it. To publish there, move the files to another folder and run them by path.";
const NOT_A_REPORT = "the validator's output is not a report";

interface Issue {
  path: string;
  message: string;
  code: null;
}
interface Entry {
  file: string;
  type: string;
  errors: Issue[];
  warnings: Issue[];
}

const issue = (path: string, message: string): Issue => ({ path, message, code: null });
const entry = (
  file: string,
  type: string,
  warnings: Issue[] = [],
  errors: Issue[] = [],
): Entry => ({
  file,
  type,
  errors,
  warnings,
});
const binEntry = (warnings: Issue[] = [issue("bin", BIN)], errors: Issue[] = []) =>
  entry(`${ROOT}/bin`, "plugin", warnings, errors);
/** The report in the validator's shape, as it gave it on this tree without --strict. */
const report = (contents: Entry[], changes: Record<string, unknown> = {}) =>
  JSON.stringify({
    success: true,
    strict: false,
    target: `${ROOT}/.claude-plugin/plugin.json`,
    manifest: entry(`${ROOT}/.claude-plugin/plugin.json`, "plugin"),
    contents: [entry(`${ROOT}/hooks/hooks.json`, "hooks"), ...contents],
    provides: {},
    ...changes,
  });
const BIN_ALONE = report([binEntry()]);
const answering =
  (ran: Ran, calls: string[][] = []) =>
  (command: string, args: string[]): Ran => {
    calls.push([command, ...args]);
    return ran;
  };

test(`${ITEM} AC-1: a report whose only warning is the bin/ folder's passes, and the warning is named as accepted`, () => {
  const verdict = validationVerdict(BIN_ALONE, FOLDER);
  expect(verdict.ok).toBe(true);
  expect(verdict.refused).toEqual([]);
  expect(verdict.accepted).toHaveLength(1);
  expect(verdict.accepted[0]).toContain(`${ROOT}/bin`);
  expect(verdict.accepted[0]).toContain(BIN);
  expect(validationVerdict(report([]), FOLDER)).toEqual({ ok: true, accepted: [], refused: [] });
});

test(`${ITEM} AC-4: every other warning, every error, the bin/ warning elsewhere or twice, a report that is not a success and text that is no report fail`, () => {
  const refusedOf = (output: string) => {
    const verdict = validationVerdict(output, FOLDER);
    expect(verdict.ok).toBe(false);
    return verdict;
  };
  const other = issue("skills/x/SKILL.md", "description is missing");

  const beside = refusedOf(report([binEntry(), entry(`${ROOT}/skills`, "skills", [other])]));
  expect(beside.accepted).toHaveLength(1);
  expect(beside.refused).toHaveLength(1);
  expect(beside.refused[0]).toContain("description is missing");

  const inManifest = refusedOf(
    report([], { manifest: entry(`${ROOT}/.claude-plugin/plugin.json`, "plugin", [other]) }),
  );
  expect(inManifest.refused[0]).toContain("description is missing");

  const withError = refusedOf(
    report([binEntry([issue("bin", BIN)], [issue("bin/crew", "not executable")])]),
  );
  expect(withError.refused[0]).toContain("not executable");

  for (const elsewhere of [
    entry(`${ROOT}/skills/x/bin`, "plugin", [issue("bin", BIN)]),
    entry(`${ROOT}/bin`, "hooks", [issue("bin", BIN)]),
    entry(`${ROOT}/bin`, "plugin", [issue("bin/crew", BIN)]),
    entry(`${ROOT}/bin`, "plugin", [
      issue("bin", "claude.ai refuses this plugin for its bin folder"),
    ]),
  ]) {
    const verdict = refusedOf(report([elsewhere]));
    expect(verdict.accepted).toEqual([]);
    expect(verdict.refused).toHaveLength(1);
  }

  const twice = refusedOf(report([binEntry([issue("bin", BIN), issue("bin", BIN)])]));
  expect(twice.accepted).toHaveLength(1);
  expect(twice.refused).toHaveLength(1);

  expect(refusedOf(report([binEntry()], { success: false })).refused).toEqual([
    "the validator failed and its report names no warning or error",
  ]);
  expect(refusedOf(report([], { success: false })).refused).toEqual([
    "the validator failed and its report names no warning or error",
  ]);

  for (const text of [
    "",
    "Validating plugin manifest",
    "[]",
    "null",
    report([binEntry()], { success: "true" }),
    report([binEntry()], { success: undefined }),
    report([], { contents: {} }),
    report([], { manifest: null }),
    report([], { contents: [{ file: `${ROOT}/bin`, type: "plugin", errors: [] }] }),
    report([], { contents: [entry(`${ROOT}/bin`, "plugin", [{ path: "bin" } as Issue])] }),
  ]) {
    expect(refusedOf(text).refused, text.slice(0, 60)).toEqual([NOT_A_REPORT]);
  }
});

test(`${ITEM} AC-5: the script's run exits by the verdict and prints what it accepted and what it refused, and fails on a validator it cannot trust`, () => {
  const calls: string[][] = [];
  const passed = runValidation(FOLDER, answering({ status: 0, stdout: BIN_ALONE }, calls));
  expect(calls).toEqual([["claude", "plugin", "validate", FOLDER, "--json"]]);
  expect(passed.status).toBe(0);
  const heading = passed.lines.indexOf(ACCEPTED_HEADING);
  expect(heading).toBeGreaterThanOrEqual(0);
  expect(passed.lines[heading + 1]).toContain(BIN);
  expect(passed.lines).not.toContain("refused:");

  const another = report([
    binEntry(),
    entry(`${ROOT}/skills`, "skills", [issue("skills/x", "a new warning")]),
  ]);
  const failed = runValidation(FOLDER, answering({ status: 0, stdout: another }));
  expect(failed.status).toBe(1);
  expect(failed.lines[failed.lines.indexOf("refused:") + 1]).toContain("a new warning");

  const notStarted = runValidation(
    FOLDER,
    answering({ status: null, stdout: "", error: "spawnSync claude ENOENT" }),
  );
  expect(notStarted.status).toBe(1);
  expect(notStarted.lines.join("\n")).toContain("spawnSync claude ENOENT");

  const exited = runValidation(FOLDER, answering({ status: 2, stdout: BIN_ALONE }));
  expect(exited.status).toBe(1);
  expect(exited.lines.join("\n")).toContain("exited 2");

  const exitedWithMore = runValidation(FOLDER, answering({ status: 1, stdout: another }));
  expect(exitedWithMore.status).toBe(1);
  expect(exitedWithMore.lines.join("\n")).toContain("a new warning");

  const signalled = runValidation(FOLDER, answering({ status: null, stdout: BIN_ALONE }));
  expect(signalled.status).toBe(1);
  expect(signalled.lines.join("\n")).toContain("signal");

  for (const folder of [undefined, "", "--strict", "-h"]) {
    const none: string[][] = [];
    const refused = runValidation(folder, answering({ status: 0, stdout: BIN_ALONE }, none));
    expect(refused.status).toBe(1);
    expect(none).toEqual([]);
  }
});

test(`${ITEM} AC-6: plugin:check runs the core through the script and the packs with --strict, as before`, () => {
  const scripts = JSON.parse(readFileSync(resolve("package.json"), "utf8")).scripts as Record<
    string,
    string
  >;
  expect(scripts["plugin:check"]).toBe(
    [
      "bun scripts/plugin-validate.ts plugins/core",
      // Item 2026-12-16-002 edits this list: the rust pack is the sixth.
      ...["laravel", "agentic-os", "frontend", "nuxt", "next", "rust"].map(
        (pack) => `claude plugin validate packs/${pack} --strict`,
      ),
      "claude plugin test plugins/core",
    ].join(" && "),
  );
});
