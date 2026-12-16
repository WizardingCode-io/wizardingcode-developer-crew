import { expect, test } from "bun:test";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { runGates } from "../src/gates.ts";
import { DEFAULT_POLICY } from "../src/policy.ts";
import { ensureProfile } from "../src/profile.ts";
import { createWork } from "../src/work.ts";
import { childEnv, makeRepo, repoPaths, tempDir, testEnv, write } from "./helpers.ts";

const ITEM = "2026-12-16-001";
const GHSA = "GHSA-new0-0000-0000";
const REPORT = JSON.stringify({
  vulnerabilities: { a: { via: [{ source: 1, url: `https://github.com/advisories/${GHSA}` }] } },
});

/** A fake npm whose audit report is the lockfile itself, failing when the lockfile names an advisory. */
function fakeNpm(): string {
  const bin = tempDir("bin-");
  write(
    bin,
    "npm",
    "#!/bin/sh\ncat package-lock.json\ngrep -q GHSA package-lock.json && exit 1\nexit 0\n",
  );
  chmodSync(join(bin, "npm"), 0o755);
  return bin;
}

async function depsLine(baseLock: string, treeLock: string) {
  const root = makeRepo({
    "package.json": JSON.stringify({ name: "x", scripts: { test: "exit 0" } }),
    "package-lock.json": baseLock,
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "chore");
  work.route = "full";
  write(root, "package-lock.json", treeLock);
  const outcome = await runGates(paths, work, profile, DEFAULT_POLICY, {
    only: ["deps"],
    env: { ...childEnv(), PATH: `${fakeNpm()}:${process.env.PATH}` },
  });
  return outcome.evidence.runs.find((r) => r.gate === "deps");
}

test(`${ITEM} AC-38: for npm, a baseline that cannot be read still counts every advisory and fails, and a current report that cannot be read is still judged by its exit code`, async () => {
  // The base commit's lockfile makes the fake print text that is no JSON: the base cannot be audited.
  const unbased = await depsLine("not json\n", REPORT);
  expect(unbased).toMatchObject({
    status: "fail",
    advisories: { current: 1, known: 0, fresh: [GHSA], baselined: false },
  });
  expect(unbased?.reason).toBe(
    `1 new: ${GHSA}; the base commit could not be audited, so every advisory counts`,
  );
  // The tree's lockfile is no JSON and names an advisory: exit 1, no report.
  const unreadable = await depsLine(REPORT, "GHSA garbage\n");
  expect(unreadable).toMatchObject({
    status: "fail",
    exit: 1,
    reason: "audit report unreadable; judged by exit code",
  });
  expect(unreadable?.advisories).toBeUndefined();
}, 60_000);
