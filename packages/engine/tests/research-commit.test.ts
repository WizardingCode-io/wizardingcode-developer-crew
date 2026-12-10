// Item 2026-12-10-003 (finding 267), what stays as it is: a research item's "no code changed" reads
// the files changed and not committed, and two rules beside it keep reading a commit. A code item's
// change is still everything since its base commit, and a commit made during a research item is
// still seen by the Stop hook once no item is active.

import { expect, test } from "bun:test";
import { assess } from "../src/gates.ts";
import { onSessionStart } from "../src/hooks/session-start.ts";
import { onStop } from "../src/hooks/stop.ts";
import { DEFAULT_POLICY } from "../src/policy.ts";
import { ensureProfile } from "../src/profile.ts";
import { updateState } from "../src/state.ts";
import { createWork, saveWork } from "../src/work.ts";
import { git, hookContext, makeRepo, repoPaths, testEnv, write } from "./helpers.ts";

const ITEM = "2026-12-10-003";
const FILES = {
  "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
  "src/a.ts": "x",
};

test(`${ITEM} AC-3: a code item's change, read through assess, still names a watched file committed after its base commit`, () => {
  const root = makeRepo(FILES);
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "fix");
  expect(work.baseCommit).toBe(git(root, "rev-parse", "HEAD"));
  write(root, "src/a.ts", "y");
  git(root, "commit", "-q", "-am", "work");
  expect(git(root, "diff", "--name-only", "HEAD")).toBe("");
  expect(assess(paths, work, profile, DEFAULT_POLICY).changed).toEqual(["src/a.ts"]);
});

test(`${ITEM} AC-3: a watched file committed during a research item that no learned code item vouches for blocks the Stop after the learn, with the no-work-item text`, () => {
  const root = makeRepo(FILES);
  const ctx = hookContext({ session_id: "s", cwd: root }, testEnv());
  onSessionStart(ctx);
  // The state `crew learn` leaves, written here: the row is green before the item's change, when
  // the engine's own learn refused a research item with a committed watched file.
  const research = createWork(ctx.paths, "what does the page say");
  research.kind = "research";
  write(root, "src/a.ts", "written past the hook");
  git(root, "commit", "-q", "-am", "a commit during the research item");
  research.phase = "learn";
  research.learned = { at: new Date().toISOString(), entries: ["K-1"], confirmed: [] };
  saveWork(ctx.paths, research);
  updateState(ctx.paths, (state) => {
    state.active = null;
  });
  const response = onStop(ctx);
  expect(response.decision).toBe("block");
  expect(String(response.reason)).toContain('no work item: start one with crew start "<request>"');
});
