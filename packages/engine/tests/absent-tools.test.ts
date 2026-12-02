// Item 2026-12-01-006: a gate does not pass because its tool is absent (the security and ETL
// definitions; the user's decision of 2026-12-01; the spec review's round 1 fixes: configured is the
// steps' own run rule, the check stands down when the e2e command failed, a whole step counts).

import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { absentToolCheck, GITLEAKS_ABSENT } from "../src/absent-tools.ts";
import { ensureProfile } from "../src/profile.ts";
import { scanSecrets } from "../src/secrets.ts";
import type { GateCommand, Profile } from "../src/types.ts";
import { makeRepo, repoPaths, testEnv } from "./helpers.ts";

const cmd = (source: GateCommand["source"], command = "tool"): GateCommand => ({
  command,
  source,
});
const profileWith = (browser?: Profile["browser"]): Profile =>
  ({ targets: [], ...(browser ? { browser } : {}) }) as unknown as Profile;
const notCaptured = { status: "not captured", reason: "start exited 127" };
const passed = true;

test("2026-12-01-006 AC-5: axe not captured is the gate's offence when the e2e command passed, and none when it failed", () => {
  expect(absentToolCheck(profileWith(), { axe: "not captured" }, null, null, passed).offence).toBe(
    "axe: not captured; the e2e gate's accessibility check did not run",
  );
  expect(absentToolCheck(profileWith(), { axe: "clean" }, null, null, passed).offence).toBeNull();
  expect(
    absentToolCheck(profileWith(), { axe: "violations" }, null, null, passed).offence,
  ).toBeNull();
  expect(absentToolCheck(profileWith(), null, null, null, passed).offence).toBeNull();
  // A failed or timed-out e2e command: the run's own reason stands.
  const confirmed = profileWith({ devtools: cmd("confirmed"), lighthouse: cmd("confirmed") });
  expect(
    absentToolCheck(confirmed, { axe: "not captured" }, notCaptured, notCaptured, false).offence,
  ).toBeNull();
});

test("2026-12-01-006 AC-6: a confirmed DevTools or Lighthouse whose whole step is not captured is the offence; a page-level reason is not; axe comes first", () => {
  const both = profileWith({ devtools: cmd("confirmed"), lighthouse: cmd("confirmed") });
  expect(absentToolCheck(both, { axe: "clean" }, notCaptured, null, passed).offence).toBe(
    "devtools: configured but not captured (start exited 127)",
  );
  expect(
    absentToolCheck(both, { axe: "clean" }, { status: "captured" }, notCaptured, passed).offence,
  ).toBe("lighthouse: configured but not captured (start exited 127)");
  expect(
    absentToolCheck(
      both,
      { axe: "clean" },
      { status: "captured" },
      { status: "captured", pages: [{ reason: null }, { reason: "time budget" }] },
      passed,
    ).offence,
  ).toBeNull();
  expect(
    absentToolCheck(both, { axe: "not captured" }, notCaptured, notCaptured, passed).offence,
  ).toBe("axe: not captured; the e2e gate's accessibility check did not run");
  expect(
    absentToolCheck(both, { axe: "clean" }, { status: "captured" }, { status: "captured" }, passed)
      .offence,
  ).toBeNull();
});

test("2026-12-01-006 AC-7: an absent, proposed, detected or empty DevTools or Lighthouse is named and fails nothing", () => {
  for (const browser of [
    undefined,
    { devtools: cmd("proposed"), lighthouse: cmd("proposed") },
    { devtools: cmd("detected"), lighthouse: cmd("detected") },
    { devtools: cmd("confirmed", "  "), lighthouse: cmd("confirmed", "") },
  ]) {
    const check = absentToolCheck(
      profileWith(browser),
      { axe: "clean" },
      notCaptured,
      notCaptured,
      passed,
    );
    expect([browser, check]).toEqual([
      browser,
      {
        offence: null,
        lines: [
          "devtools: not configured, not part of this gate",
          "lighthouse: not configured, not part of this gate",
        ],
      },
    ]);
  }
  expect(
    absentToolCheck(
      profileWith({ devtools: cmd("confirmed") }),
      { axe: "clean" },
      { status: "captured" },
      null,
      passed,
    ).lines,
  ).toEqual(["lighthouse: not configured, not part of this gate"]);
});

test("2026-12-01-006 AC-8: the secrets gate says gitleaks did not finish a scan right after its verdict, and its status is the built-in scan's both ways", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const profile = ensureProfile(repoPaths(root, testEnv())).profile;
  const saved = process.env.PATH;
  // git where the system keeps it, no gitleaks: the scan reads the change and gitleaks cannot start.
  process.env.PATH = "/usr/bin:/bin";
  try {
    const clean = await scanSecrets(root, profile);
    expect(clean.status).toBe("pass");
    expect(clean.usedGitleaks).toBe(false);
    expect(clean.tail.split("\n").slice(0, 2)).toEqual([
      "no secrets found in the change",
      GITLEAKS_ABSENT,
    ]);
    // A secret still fails the gate with gitleaks absent.
    writeFileSync(
      join(root, "src", "key.ts"),
      `export const k = "${["AKIA", "ABCDEFGHIJKLMNOP"].join("")}";\n`,
    );
    const leaked = await scanSecrets(root, profile);
    expect(leaked.status).toBe("fail");
    expect(leaked.tail).toContain(GITLEAKS_ABSENT);
  } finally {
    process.env.PATH = saved;
  }
  expect(GITLEAKS_ABSENT).toBe(
    "gitleaks: did not finish a scan (not on PATH, no stdin command, or it failed); the built-in scan decides",
  );
});
