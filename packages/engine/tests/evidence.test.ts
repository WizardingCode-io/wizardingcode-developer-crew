import { expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Origin } from "../src/analysis.ts";
import { NO_E2E_REASON, NO_ENVIRONMENT_REASON } from "../src/e2e.ts";
import {
  computeVerdict,
  countedNote,
  emptyEvidence,
  loadEvidence,
  renderReport,
  saveEvidence,
  updateEvidence,
} from "../src/evidence.ts";
import { addObjection, bindObjection, waiveObjection } from "../src/objections.ts";
import { workDir } from "../src/paths.ts";
import { DEFAULT_POLICY, standingState } from "../src/policy.ts";
import { addQuestion, answerQuestion } from "../src/questions.ts";
import { strategyReport } from "../src/strategy.ts";
import type {
  Evidence,
  GateRun,
  JudgementRecord,
  Message,
  ObjectionLedger,
  Policy,
  Profile,
  QuestionRecord,
  RunRecord,
  TaskRecord,
  WorkItem,
} from "../src/types.ts";
import type { UiEvidence } from "../src/ui.ts";
import {
  addCriterion,
  addDecision,
  addSkip,
  answerDecision,
  applyClassification,
  approve,
  closeDebate,
  createWork,
  isSkipped,
  openDebate,
  unansweredDecisions,
} from "../src/work.ts";
import { makeRepo, repoPaths, testEnv } from "./helpers.ts";
import { RESEARCH, STRATEGY } from "./strategy.test.ts";

/** A standing e2e skip state that never holds, for verdict rows that are not about it (finding 223). */
const NOT_STANDING = { eligible: false, why: "allowSkips does not list e2e" } as const;

const run: RunRecord = {
  command: "npm run test",
  exit: 0,
  at: "t",
  durationMs: 5,
  log: "logs/x",
  tail: "",
  timedOut: false,
};
function gate(
  gate: GateRun["gate"],
  status: GateRun["status"],
  extra: Partial<GateRun> = {},
): GateRun {
  return {
    gate,
    target: ".",
    command: "cmd",
    commandSource: "detected",
    confirmed: true,
    exit: status === "pass" ? 0 : 1,
    status,
    durationMs: 1,
    at: "t",
    log: null,
    tail: "",
    fingerprint: "f",
    ...extra,
  };
}
function workWith(paths: ReturnType<typeof repoPaths>): WorkItem {
  const work = createWork(paths, "fix");
  addCriterion(work, "x");
  return work;
}

test("SP2b: the gap round section says whether the debate opened, why, and whether it closed", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  const evidence: Evidence = { ...emptyEvidence(), fingerprint: "f" };
  expect(renderReport(work, evidence, DEFAULT_POLICY)).not.toContain("## Gap round");
  addDecision(work, "Erasure or deactivation?", "deactivation");
  expect(renderReport(work, evidence, DEFAULT_POLICY)).toContain("- Debate: none");
  openDebate(work, "erasure or deactivation changes what is deleted");
  expect(renderReport(work, evidence, DEFAULT_POLICY)).toContain(
    "- Debate: opened (erasure or deactivation changes what is deleted), open",
  );
  closeDebate(work, 5400);
  const report = renderReport(work, evidence, DEFAULT_POLICY);
  expect(report).toContain(
    "- Debate: opened (erasure or deactivation changes what is deleted), closed, 5400 tokens",
  );
  expect(report.indexOf("- D-1:")).toBeLessThan(report.indexOf("- Debate:"));
  // A debate with no decision recorded still shows the section.
  const other = workWith(paths);
  openDebate(other, "the user asked for it");
  expect(renderReport(other, evidence, DEFAULT_POLICY)).toContain("## Gap round");
});
const ruling = (
  gate: JudgementRecord["gate"],
  verdict: JudgementRecord["verdict"],
  extra: Partial<JudgementRecord> = {},
): JudgementRecord => ({ gate, verdict, findings: [], at: "t", fingerprint: "f", ...extra });

test("SP2b: a planned judgement gate is named until a current ruling proves it, and the report shows the rulings and their findings", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  const expectedJudgement = [
    { gate: "code-quality" as const, reason: "standard route" },
    { gate: "test-quality" as const, reason: "standard route" },
    { gate: "security" as const, reason: "risk area auth" },
    { gate: "ui-ux" as const, reason: "interface files: a.vue" },
  ];
  const base: Evidence = {
    ...emptyEvidence(),
    fingerprint: "f",
    tdd: [{ criterion: "AC-1", red: run, green: run }],
    runs: [gate("test", "pass")],
  };
  const input = {
    standing: NOT_STANDING,
    work,
    evidence: base,
    expected: [{ gate: "test" as const, target: "." }],
    expectedJudgement,
    currentFingerprint: "f",
    tampered: false,
    policy: DEFAULT_POLICY,
  };
  expect(computeVerdict(input).unproven).toEqual([
    "judgement gate code-quality not run",
    "judgement gate test-quality not run",
    "judgement gate security not run",
    "judgement gate ui-ux not run",
  ]);
  const defect = {
    file: "src/a.ts",
    line: 12,
    text: "two reasons to change",
    severity: "defect" as const,
  };
  const judged: Evidence = {
    ...base,
    judgement: [
      ruling("code-quality", "proven", { reviewer: "code-quality", judge: "judge", tokens: 1200 }),
      ruling("test-quality", "not-proven", {
        findings: [defect, { ...defect, file: "src/b.ts", severity: "advisory", outside: true }],
      }),
      ruling("security", "proven", { fingerprint: "old" }),
      ruling("ui-ux", "not-run", { reason: "no browser" }),
    ],
  };
  expect(computeVerdict({ ...input, evidence: judged }).unproven).toEqual([
    "judgement gate test-quality not proven (2 findings)",
    "judgement gate security not run on the current code",
    "judgement gate ui-ux not run: no browser",
  ]);
  // Code changed since the last gate run: that one reason stands for every ruling on older code.
  expect(computeVerdict({ ...input, evidence: judged, currentFingerprint: "g" }).unproven).toEqual([
    "code changed since the last gate run",
    "judgement gate test-quality not proven (2 findings)",
    "judgement gate ui-ux not run: no browser",
  ]);
  // A person's skip takes a gate out; a current proven ruling on the rest proves the item.
  addSkip(work, "gate:ui-ux", "no browser in this session");
  const fixed: Evidence = {
    ...judged,
    judgement: [
      ruling("code-quality", "proven"),
      ruling("test-quality", "proven", { findings: [{ ...defect, severity: "advisory" }] }),
      ruling("security", "proven"),
      ruling("ui-ux", "not-run", { reason: "no browser" }),
    ],
  };
  expect(computeVerdict({ ...input, evidence: fixed })).toEqual({
    verdict: "proven",
    unproven: [],
  });

  const report = renderReport(
    work,
    { ...judged, verdict: "unproven", unproven: [] },
    DEFAULT_POLICY,
  );
  expect(report).toContain("## Judgement gates");
  expect(report).toContain("| Gate | Verdict | Reviewer | Findings | Tokens |");
  expect(report).toContain("| code-quality | proven | code-quality | 0 | 1200 |");
  expect(report).toContain("| test-quality | not proven |  | 2 |  |");
  // A ruling on other code than the evidence's never reads as a proof of this code (review of SP2b, finding 7).
  expect(report).toContain("| security | proven (earlier code) |  | 0 |  |");
  expect(report).toContain("| ui-ux | not run: no browser |  | 0 |  |");
  expect(report).toContain("- test-quality: src/a.ts:12 two reasons to change (defect)");
  expect(report).toContain(
    "- test-quality: src/b.ts:12 two reasons to change (advisory, outside the change)",
  );
  expect(report.indexOf("## Gates")).toBeLessThan(report.indexOf("## Judgement gates"));
  expect(renderReport(work, base, DEFAULT_POLICY)).not.toContain("## Judgement gates");
});

test("evidence loads empty and round-trips", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  expect(loadEvidence(paths, work.id)).toEqual({ evidence: emptyEvidence(), tampered: false });
  const evidence: Evidence = { ...emptyEvidence(), fingerprint: "f" };
  saveEvidence(paths, work.id, evidence);
  expect(loadEvidence(paths, work.id).evidence.fingerprint).toBe("f");
});

test("the verdict names every reason the work is not proven", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  const expected = [
    { gate: "secrets" as const, target: "." },
    { gate: "test" as const, target: "." },
    { gate: "lint" as const, target: "." },
  ];
  const evidence: Evidence = {
    fingerprint: "old",
    tdd: [],
    runs: [
      gate("secrets", "pass"),
      gate("test", "fail"),
      gate("lint", "unavailable", { reason: "no command" }),
    ],
    verdict: "unproven",
    unproven: [],
  };
  expect(
    computeVerdict({
      standing: NOT_STANDING,
      work,
      evidence,
      expected,
      currentFingerprint: "new",
      tampered: true,
      policy: DEFAULT_POLICY,
    }),
  ).toEqual({
    verdict: "unproven",
    unproven: [
      "state changed outside the engine",
      "code changed since the last gate run",
      "gate test failing",
      "gate lint unavailable: no command",
      "test-first record missing for AC-1",
    ],
  });
});

test("skips, unconfirmed commands and a matching fingerprint", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  addSkip(work, "gate:lint", "legacy code");
  addSkip(work, "tdd:AC-1", "manual");
  const expected = [
    { gate: "test" as const, target: "." },
    { gate: "lint" as const, target: "." },
  ];
  const evidence: Evidence = {
    fingerprint: "f",
    tdd: [],
    runs: [gate("test", "pass", { confirmed: false, commandSource: "proposed" })],
    verdict: "unproven",
    unproven: [],
  };
  expect(
    computeVerdict({
      standing: NOT_STANDING,
      work,
      evidence,
      expected,
      currentFingerprint: "f",
      tampered: false,
      policy: DEFAULT_POLICY,
    }).unproven,
  ).toEqual(["gate test ran an unconfirmed command (crew profile confirm)"]);
  const confirmed: Evidence = {
    ...evidence,
    runs: [gate("test", "pass")],
    tdd: [{ criterion: "AC-1", red: run, green: run }],
  };
  expect(
    computeVerdict({
      standing: NOT_STANDING,
      work,
      evidence: confirmed,
      expected,
      currentFingerprint: "f",
      tampered: false,
      policy: DEFAULT_POLICY,
    }),
  ).toEqual({ verdict: "proven", unproven: [] });
});

test("the report says what was proven and what was not", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  addSkip(work, "gate:lint", "legacy code");
  const evidence: Evidence = {
    fingerprint: "f",
    tdd: [{ criterion: "AC-1", red: { ...run, exit: 1 }, green: run }],
    runs: [gate("test", "pass"), gate("deps", "fail")],
    verdict: "unproven",
    unproven: ["gate deps failing"],
  };
  const report = renderReport(work, evidence, DEFAULT_POLICY);
  expect(report).toContain("# Report: fix");
  expect(report).toContain("**Not proven**");
  expect(report).toContain("gate deps failing");
  expect(report).toContain("| AC-1 | behavior | x | red then green |");
  expect(report).toContain("| test | . | pass |");
  expect(report).toContain("gate:lint");
  expect(report).toContain("legacy code");
});

test("a gate skipped by the agent is still expected unless the policy counts unattended decisions", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  addSkip(work, "gate:test", "slow", { by: "agent", mode: "auto" });
  const expected = [{ gate: "test" as const, target: "." }];
  const evidence: Evidence = {
    fingerprint: "f",
    tdd: [{ criterion: "AC-1", red: run, green: run }],
    runs: [],
    verdict: "unproven",
    unproven: [],
  };
  const input = {
    work,
    evidence,
    expected,
    currentFingerprint: "f",
    tampered: false,
    standing: NOT_STANDING,
  };
  expect(computeVerdict({ ...input, policy: DEFAULT_POLICY }).unproven).toEqual([
    "gate test not run",
  ]);
  expect(
    computeVerdict({ ...input, policy: { ...DEFAULT_POLICY, unattendedDecisions: "count" } })
      .verdict,
  ).toBe("proven");
});

test("the report says who took each decision, in which mode, and whether it counted", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  approve(work, "spec");
  approve(work, "spec", { by: "agent", mode: "auto" });
  addSkip(work, "gate:lint", "legacy");
  addSkip(work, "gate:deps", "offline", { by: "agent", mode: "bypassPermissions" });
  const evidence: Evidence = { ...emptyEvidence(), fingerprint: "f" };

  const waiting = renderReport(work, evidence, DEFAULT_POLICY);
  expect(waiting).toContain("## Decisions");
  expect(waiting).not.toContain("Skipped by the user");
  expect(waiting).toContain("- spec approved by the user (");
  expect(waiting).toContain("- spec approved by the agent in auto mode (");
  expect(waiting).toContain("- `gate:lint` skipped by the user: legacy (");
  expect(waiting).toContain(
    "- `gate:deps` skipped by the agent in bypassPermissions mode: offline (",
  );
  expect(
    waiting.match(
      /\): not counted, the policy waits for a person \(it counts when the person answers in their own words; the session asks in words, names no command, and records the answer itself\)/g,
    ),
  ).toHaveLength(2);
  expect(waiting).not.toContain("counted by policy");

  const counting = renderReport(work, evidence, {
    ...DEFAULT_POLICY,
    unattendedDecisions: "count",
  });
  expect(counting.match(/\): counted by policy/g)).toHaveLength(2);
  expect(counting).not.toContain("not counted");
});

test("the report says when the item started in a checkout shared with an open item (finding 9)", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  const evidence: Evidence = { ...emptyEvidence(), fingerprint: "f" };
  expect(renderReport(work, evidence, DEFAULT_POLICY)).not.toContain("## Decisions");
  work.sharedCheckout = {
    with: ["2026-10-13-001-lane-a", "2026-10-13-002-lane-b"],
    paths: ["src/a.ts", "src/b.ts"],
    at: "2026-10-14T10:00:00.000Z",
  };
  const report = renderReport(work, evidence, DEFAULT_POLICY);
  // The note is a fact of the start, not a decision (finding 124): its own section, the open
  // items by id and the count of uncommitted files; the paths stay in work.json, never in a
  // report that may be pasted elsewhere.
  expect(report).toContain("## Checkout");
  expect(report).toContain(
    "- started in a checkout shared with 2026-10-13-001-lane-a, 2026-10-13-002-lane-b: 2 uncommitted files at the start, listed in work.json (sharedCheckout.paths) (2026-10-14T10:00:00.000Z)",
  );
  expect(report).not.toContain("src/a.ts");
  expect(report).not.toContain("## Decisions");
  work.sharedCheckout = { ...work.sharedCheckout, paths: ["src/a.ts"] };
  expect(renderReport(work, evidence, DEFAULT_POLICY)).toContain(
    ": 1 uncommitted file at the start, listed in work.json (sharedCheckout.paths) (",
  );
});

test("AC-1 (finding 123): the report lists every pause under Waits by its kind, and the Decisions section holds decisions alone", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  const evidence: Evidence = { ...emptyEvidence(), fingerprint: "f" };
  work.pauses = [
    { at: "2026-10-21T09:06:05.180Z", reason: "gates have not run", kind: "role" },
    { at: "2026-10-21T09:52:15.899Z", reason: "gates have not run", kind: "user" },
    {
      at: "2026-10-21T10:13:36.105Z",
      reason: "judgement gate code-quality not run",
      kind: "mail",
    },
    // A record older than SP2c has no kind: the only wait then was the user's.
    { at: "2026-10-21T10:25:05.227Z", reason: "gates have not run" },
  ];
  const report = renderReport(work, evidence, DEFAULT_POLICY);
  expect(report).toContain("## Waits");
  expect(report).toContain(
    "- for the roles (2026-10-21T09:06:05.180Z), not proven: gates have not run",
  );
  expect(report).toContain(
    "- for the user (2026-10-21T09:52:15.899Z), not proven: gates have not run",
  );
  expect(report).toContain(
    "- for a reply (2026-10-21T10:13:36.105Z), not proven: judgement gate code-quality not run",
  );
  expect(report).toContain(
    "- for the user (2026-10-21T10:25:05.227Z), not proven: gates have not run",
  );
  expect(report).not.toContain("paused for the user");
  // Pauses alone open no Decisions section: that section holds decisions.
  expect(report).not.toContain("## Decisions");
  approve(work, "spec");
  const withDecision = renderReport(work, evidence, DEFAULT_POLICY);
  expect(withDecision).toContain("## Decisions");
  expect(withDecision.indexOf("## Decisions")).toBeLessThan(withDecision.indexOf("## Waits"));
  expect(withDecision.split("## Decisions")[1]?.split("## Waits")[0]).not.toContain("not proven:");
});

test("SP2a: the report lists the gap round's decisions and who took each", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  const evidence: Evidence = { ...emptyEvidence(), fingerprint: "f" };
  addDecision(work, "Erasure or deactivation?", "deactivation");
  addDecision(work, "Delete the provider profile too?");
  answerDecision(
    work,
    "D-1",
    undefined,
    {
      by: "validator",
      mode: "dontAsk",
      rule: "stated-default",
    },
    DEFAULT_POLICY,
  );
  answerDecision(work, "D-2", "yes", { by: "user" }, DEFAULT_POLICY);
  const report = renderReport(work, evidence, {
    ...DEFAULT_POLICY,
    unattendedDecisions: "validator",
  });
  expect(report).toContain("## Gap round");
  expect(report).toContain(
    "- D-1: Erasure or deactivation? → deactivation, by the validator (rule: stated-default): counted by policy",
  );
  expect(report).toContain("- D-2: Delete the provider profile too? → yes, by the user");
});

test("SP2a: a blocking objection keeps the item unproven until resolved or waived, and the report says so", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  const ledger: ObjectionLedger = { objections: [] };
  const o1 = addObjection(
    ledger,
    "the sync would re-subscribe everyone",
    "fault-finder",
    "blocking",
  );
  const o2 = addObjection(ledger, "erasure, not deactivation?", "gap-round", "blocking");
  const evidence: Evidence = {
    ...emptyEvidence(),
    fingerprint: "f",
    tdd: [{ criterion: "AC-1", red: run, green: run }],
    runs: [gate("secrets", "pass"), gate("test", "pass")],
  };
  const input = {
    standing: NOT_STANDING,
    work,
    evidence,
    expected: [
      { gate: "secrets" as const, target: "." },
      { gate: "test" as const, target: "." },
    ],
    currentFingerprint: "f",
    tampered: false,
    policy: DEFAULT_POLICY,
  };
  expect(computeVerdict({ ...input, ledger }).unproven).toEqual([
    "blocking objection O-1 open: the sync would re-subscribe everyone",
    "blocking objection O-2 open: erasure, not deactivation?",
  ]);
  bindObjection(ledger, work, o1.id, "AC-1");
  waiveObjection(ledger, o2.id, "soft delete chosen knowingly", { by: "user" });
  expect(computeVerdict({ ...input, ledger }).verdict).toBe("proven");
  const report = renderReport(work, { ...evidence, verdict: "proven" }, DEFAULT_POLICY, { ledger });
  expect(report).toContain("- Verdict: **Proven**, with 1 objection waived by the user");
  expect(report).toContain("## Objections");
  expect(report).toContain(
    "- O-1 (blocking, raised by fault-finder) resolved by AC-1: the sync would re-subscribe everyone",
  );
  expect(report).toContain(
    "- O-2 (blocking, raised by gap-round) waived by the user: soft delete chosen knowingly (",
  );
});

test("ADR 0005: a relayed decision reads by the user, relayed by the agent, everywhere, and counts as a person's", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  const relayed = { by: "user" as const, relayed: true };
  approve(work, "spec", relayed);
  addSkip(work, "gate:lint", "legacy", relayed);
  addDecision(work, "Which?");
  answerDecision(work, "D-1", "this", relayed, DEFAULT_POLICY);
  const ledger: ObjectionLedger = { objections: [] };
  const o1 = addObjection(ledger, "re-subscribes everyone", "fault-finder", "blocking");
  waiveObjection(ledger, o1.id, "chosen knowingly", relayed);
  expect(ledger.objections[0]?.waived).toMatchObject({ by: "user", relayed: true });
  const evidence: Evidence = {
    ...emptyEvidence(),
    fingerprint: "f",
    verdict: "proven",
    unproven: [],
  };
  const report = renderReport(work, evidence, DEFAULT_POLICY, { ledger });
  expect(report).toContain(
    "- Verdict: **Proven**, with 1 objection waived by the user, relayed by the agent\n",
  );
  expect(report).toContain("- spec approved by the user, relayed by the agent (");
  expect(report).toContain("- `gate:lint` skipped by the user, relayed by the agent: legacy (");
  expect(report).toContain("- D-1: Which? → this, by the user, relayed by the agent");
  expect(report).toContain(
    "- O-1 (blocking, raised by fault-finder) waived by the user, relayed by the agent: chosen knowingly (",
  );
  expect(report).not.toContain("counted");
  // A relayed decision is a person's: it holds under every unattended setting.
  for (const u of ["wait", "count", "validator"] as const) {
    const policy = { ...DEFAULT_POLICY, unattendedDecisions: u };
    expect(isSkipped(work, "gate:lint", policy)).toBe(true);
    expect(unansweredDecisions(work, policy)).toEqual([]);
  }
});

test("SP2a: the report names the validator's approval and whether the policy counted it", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  approve(work, "spec", { by: "validator", mode: "dontAsk", rule: "complete-gap-round" });
  const evidence: Evidence = { ...emptyEvidence(), fingerprint: "f" };
  const waiting = renderReport(work, evidence, DEFAULT_POLICY);
  expect(waiting).toContain("- spec approved by the validator (rule: complete-gap-round) (");
  expect(waiting).toContain(
    "): not counted, the policy waits for a person (it counts when the person answers in their own words; the session asks in words, names no command, and records the answer itself)",
  );
  expect(
    renderReport(work, evidence, { ...DEFAULT_POLICY, unattendedDecisions: "validator" }),
  ).toContain("): counted by policy");
});

test("SP2a review: the verdict line names who waived, and a not-counted waiver reads as open with who recorded it", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  const ledger: ObjectionLedger = { objections: [] };
  const o1 = addObjection(ledger, "re-subscribes everyone", "fault-finder", "blocking");
  waiveObjection(ledger, o1.id, "no time", { by: "agent", mode: "dontAsk" });
  const evidence: Evidence = { ...emptyEvidence(), fingerprint: "f" };
  const waiting = renderReport(work, evidence, DEFAULT_POLICY, { ledger });
  expect(waiting).toContain("- Verdict: **Not proven**\n");
  expect(waiting).not.toContain("waived by the user");
  expect(waiting).toContain(
    "- O-1 (blocking, raised by fault-finder) open (waiver by the agent in dontAsk mode not counted): re-subscribes everyone",
  );
  const counting = renderReport(
    work,
    { ...evidence, verdict: "proven" },
    { ...DEFAULT_POLICY, unattendedDecisions: "count" },
    { ledger },
  );
  expect(counting).toContain(
    "- Verdict: **Proven**, with 1 objection waived by the agent in dontAsk mode (counted by policy)",
  );
  expect(counting).not.toContain("waived by the user");
});

test("an item with no criteria is never proven, whatever the gates say", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "fix");
  const expected = [{ gate: "test" as const, target: "." }];
  const evidence: Evidence = {
    fingerprint: "f",
    tdd: [],
    runs: [gate("test", "pass")],
    verdict: "unproven",
    unproven: [],
  };
  expect(
    computeVerdict({
      standing: NOT_STANDING,
      work,
      evidence,
      expected,
      currentFingerprint: "f",
      tampered: false,
      policy: DEFAULT_POLICY,
    }),
  ).toEqual({
    verdict: "unproven",
    unproven: ['no acceptance criteria (crew criteria <id> add "...")'],
  });
});

test("finding 8: a gate expected for a stack is matched and named by that stack", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  addSkip(work, "tdd:AC-1", "manual");
  const expected = [
    { gate: "test" as const, target: ".", stack: "node" as const },
    { gate: "test" as const, target: ".", stack: "php" as const },
    { gate: "lint" as const, target: "apps/api", stack: "php" as const },
  ];
  const evidence: Evidence = {
    fingerprint: "f",
    tdd: [],
    runs: [gate("test", "pass", { stack: "node" }), gate("test", "pass")],
    verdict: "unproven",
    unproven: [],
  };
  const input = {
    work,
    evidence,
    expected,
    currentFingerprint: "f",
    tampered: false,
    standing: NOT_STANDING,
  };
  expect(computeVerdict({ ...input, policy: DEFAULT_POLICY }).unproven).toEqual([
    "gate test (php) not run",
    "gate lint (apps/api, php) not run",
  ]);
  const complete: Evidence = {
    ...evidence,
    runs: [
      gate("test", "pass", { stack: "node" }),
      gate("test", "pass", { stack: "php" }),
      gate("lint", "pass", { target: "apps/api", stack: "php" }),
    ],
  };
  expect(computeVerdict({ ...input, evidence: complete, policy: DEFAULT_POLICY }).verdict).toBe(
    "proven",
  );
});

test("SP2c: the report's Roles section lists each role's end with its tokens and the file the engine saved", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "fix");
  const evidence: Evidence = {
    ...emptyEvidence(),
    roles: [
      {
        agent: "review-code-quality",
        agentId: "a1",
        at: "2026-10-15T11:20:00.000Z",
        tokens: 39912,
        tokensFrom: "transcript",
        file: "review/code-quality.findings.md",
      },
      {
        agent: "judge",
        at: "2026-10-15T11:25:00.000Z",
        tokens: 0,
        tokensFrom: "none",
        file: "review/ruling.json",
      },
      // SP7a: a debate role carries the lens it argued from, shown in its own column.
      {
        agent: "expert-1",
        agentId: "e1",
        at: "2026-10-15T11:10:00.000Z",
        tokens: 5000,
        tokensFrom: "transcript",
        file: "conclave/expert-1.md",
        personality: "creative",
      },
    ],
  };
  const report = renderReport(work, evidence, DEFAULT_POLICY);
  // The Filed by column since SP6 Task 4: a record without the field is the hook's.
  expect(report).toContain(
    "## Roles\n\n| Role | Model | Personality | At | Tokens | Answer | Filed by |\n| :- | :- | :- | :- | -: | :- | :- |\n",
  );
  expect(report).toContain(
    "| review-code-quality | - | - | 2026-10-15T11:20:00.000Z | 39912 | review/code-quality.findings.md | hook |",
  );
  expect(report).toContain(
    "| judge | - | - | 2026-10-15T11:25:00.000Z | not read | review/ruling.json | hook |",
  );
  expect(report).toContain(
    "| expert-1 | - | creative | 2026-10-15T11:10:00.000Z | 5000 | conclave/expert-1.md | hook |",
  );
});

test("SP7b AC-3: the report's Mail table carries the priority and prints a 0.6.0 status mapped", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "fix");
  const message: Message = {
    id: "M-2026-10-18-001-storefront",
    at: "2026-10-18T10:00:00.000Z",
    from: { workspace: "w", project: "storefront", item: work.id, agent: "session" },
    to: { workspace: "w", project: "crm", item: null, agent: "session" },
    type: "change-request",
    subject: "Add the field",
    body: "Add the field",
    replyTo: null,
    hops: 0,
    status: "waiting-for-person",
    opened: null,
    priority: "high",
    priorityDecision: {
      proposed: "high",
      confirmed: "normal",
      by: "session",
      reason: "later",
      at: "2026-10-18T10:01:00.000Z",
    },
  };
  const report = renderReport(work, emptyEvidence(), DEFAULT_POLICY, {
    mail: { box: { version: 1, messages: [message] }, tampered: false },
    selfName: "storefront",
  });
  expect(report).toContain(
    "| Message | Thread | At | Direction | With | Type | Priority | Subject | Status | Contracts |",
  );
  expect(report).toContain(
    "| M-2026-10-18-001-storefront | - | 2026-10-18T10:00:00.000Z | sent | crm | change-request | normal (proposed high) | Add the field | blocked | - |",
  );
});

test("SP7b-T2 AC-4: the report's Mail table carries the thread and the contracts, one row each whatever a party wrote", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "fix");
  const base = {
    at: "2026-10-18T10:00:00.000Z",
    from: { workspace: "w", project: "storefront", item: work.id, agent: "session" },
    to: { workspace: "w", project: "crm", item: null, agent: "session" },
    type: "change-request" as const,
    subject: "Add the field",
    body: "x",
    replyTo: null,
    hops: 0,
    status: "sent" as const,
    opened: null,
  };
  const root: Message = { ...base, id: "M-2026-10-18-001-storefront" };
  const answer: Message = {
    ...base,
    id: "M-2026-10-18-001-crm",
    at: "2026-10-18T10:05:00.000Z",
    from: { workspace: "w", project: "crm", item: null, agent: "session" },
    to: { workspace: "w", project: "storefront", item: work.id, agent: "session" },
    replyTo: root.id,
    thread: root.id,
    subject: "Re: Add the field",
    contracts: [
      { kind: "types", path: "src/types.ts", hash: "a".repeat(64), summary: "the field" },
      { kind: "clause", path: null, hash: null, summary: "no breaking change" },
    ],
  };
  const forged: Message = {
    ...answer,
    id: "M-2026-10-18-002-crm",
    at: "2026-10-18T10:06:00.000Z",
    contracts: [
      { kind: "schema", path: "docs/a|b.yaml", hash: "b".repeat(64), summary: "first\nsecond" },
    ],
  };
  const report = renderReport(work, emptyEvidence(), DEFAULT_POLICY, {
    mail: { box: { version: 1, messages: [root, answer, forged] }, tampered: false },
    selfName: "storefront",
  });
  expect(report).toContain(
    "| Message | Thread | At | Direction | With | Type | Priority | Subject | Status | Contracts |",
  );
  expect(report).toContain(
    "| M-2026-10-18-001-storefront | - | 2026-10-18T10:00:00.000Z | sent | crm | change-request | normal | Add the field | sent | - |",
  );
  expect(report).toContain(
    "| M-2026-10-18-001-crm | M-2026-10-18-001-storefront | 2026-10-18T10:05:00.000Z | received | crm | change-request | normal | Re: Add the field | sent | types src/types.ts, clause |",
  );
  const row = report.split("\n").find((l) => l.startsWith("| M-2026-10-18-002-crm |")) as string;
  expect(row).toContain("schema docs/a\\|b.yaml");
  expect(row.split(/(?<!\\)\|/).length - 2).toBe(10);
});

test("SP3-T1 AC-2 (finding 81): updateEvidence re-reads under the work folder's lock and merges; a busy lock and a file rewritten by hand are refused with nothing saved", () => {
  const root = makeRepo();
  const paths = repoPaths(root, testEnv());
  const work = createWork(paths, "x");
  saveEvidence(paths, work.id, emptyEvidence());
  const first = updateEvidence(paths, work.id, (e) => {
    e.tdd.push({ criterion: "AC-1", observed: run, reason: "one" });
  });
  expect("saved" in first && first.saved.tdd.map((t) => t.criterion)).toEqual(["AC-1"]);
  const second = updateEvidence(paths, work.id, (e) => {
    e.tdd.push({ criterion: "AC-2", observed: run, reason: "two" });
  });
  expect("saved" in second && second.saved.tdd.map((t) => t.criterion)).toEqual(["AC-1", "AC-2"]);
  expect(loadEvidence(paths, work.id).evidence.tdd.map((t) => t.criterion)).toEqual([
    "AC-1",
    "AC-2",
  ]);
  // A fresh lock another command holds: refused, nothing written, the lock left in place.
  const lock = join(workDir(paths, work.id), ".lock");
  mkdirSync(lock);
  const busy = updateEvidence(paths, work.id, (e) => {
    e.tdd = [];
  });
  expect(busy).toEqual({
    refused: `the work folder of ${work.id} is busy (another crew command holds it); nothing recorded: run the command again`,
  });
  expect(existsSync(lock)).toBe(true);
  rmdirSync(lock);
  expect(loadEvidence(paths, work.id).evidence.tdd.length).toBe(2);
  // A file rewritten by hand: never applied, never re-sealed as the engine's own.
  const file = join(workDir(paths, work.id), "evidence.json");
  writeFileSync(file, '{"hand":true}');
  const tampered = updateEvidence(paths, work.id, (e) => {
    e.tdd = [];
  });
  expect(tampered).toEqual({
    refused: `evidence.json of ${work.id} changed outside the engine (crew accept ${work.id}); nothing recorded`,
  });
  expect(readFileSync(file, "utf8")).toBe('{"hand":true}');
  expect(loadEvidence(paths, work.id).tampered).toBe(true);
}, 30_000);

test("SP3-T1 AC-2 (finding 81): saveEvidence is called only from evidence.ts and the SubagentStop hook; every other saver goes through updateEvidence", () => {
  const src = join(import.meta.dir, "..", "src");
  const callers = readdirSync(src, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith(".ts"))
    .filter((f) => readFileSync(join(src, f), "utf8").includes("saveEvidence("))
    .sort();
  expect(callers).toEqual(["evidence.ts", "hooks/subagent-stop.ts"]);
});

test("SP3-T2 AC-3: the report names the kind and its derivation; a record without a kind reads as feature", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "a bug");
  work.type = "fix";
  work.kind = "issue";
  work.kindFrom = "work_type fix";
  expect(renderReport(work, emptyEvidence(), DEFAULT_POLICY)).toContain(
    "- Type: fix. Kind: issue (from work_type fix). Route: standard",
  );
  const older = createWork(paths, "an older item");
  expect(renderReport(older, emptyEvidence(), DEFAULT_POLICY)).toContain(
    "- Type: feature. Kind: feature. Route: standard",
  );
});

test("SP3-T4 AC-3: the report's Questions table names each channel's state, the answer with who and when, escapes pipes, and is absent without questions", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "a doubt");
  expect(renderReport(work, emptyEvidence(), DEFAULT_POLICY)).not.toContain("## Questions");
  const q1 = addQuestion(work, "Gold | silver?", [
    { kind: "cli", posted: true, ref: null },
    { kind: "ticket", posted: false, ref: "86c1" },
    { kind: "document", posted: true, ref: "docs/x.md.questions.md" },
    { kind: "mail", posted: true, ref: "M-1" },
  ]);
  const q2 = addQuestion(work, "Colour?", []);
  const answered = answerQuestion(work, "Q-1", "Gold | nothing", "the user") as QuestionRecord;
  const report = renderReport(work, emptyEvidence(), DEFAULT_POLICY);
  expect(report).toContain(
    `## Questions\n\n| Question | Asked | Text | Channels | Answer | By | At |\n| :- | :- | :- | :- | :- | :- | :- |\n| Q-1 | ${q1.askedAt} | Gold \\| silver? | cli (posted), ticket 86c1 (to post), document docs/x.md.questions.md (posted), mail M-1 (posted) | Gold \\| nothing | the user | ${answered.answeredAt} |\n| Q-2 | ${q2.askedAt} | Colour? | none | - | - | - |\n`,
  );
  // The section sits after the gap round and before the mail.
  expect(report.indexOf("## Questions")).toBeGreaterThan(report.indexOf("## Gap round"));
});

test("SP3-T5 AC-2: the report's Analysis section lists the paths with their commit counts and the items with their summaries (a gone item as not in the records, a title on one line with its pipes escaped), or the note; the tampered line; absent without an origin; after the verdict and before the criteria", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "Totals wrong");
  expect(renderReport(work, emptyEvidence(), DEFAULT_POLICY)).not.toContain("## Analysis");
  const commit = (sha: string, lines: number, items: string[]) => ({
    sha: sha.repeat(40),
    at: "2026-10-18T10:00:00.000Z",
    author: "x",
    lines,
    items,
  });
  const origin: Origin = {
    at: "2026-10-19T10:00:00.000Z",
    paths: [
      {
        path: "src/a.mjs",
        commits: [commit("a", 3, ["2026-10-18-004-delete"]), commit("b", 0, [])],
      },
      { path: "src/index.mjs", commits: [commit("a", 1, ["2026-10-18-004-delete"])] },
    ],
    items: [
      {
        id: "2026-10-18-004-delete",
        title: "Delete | accounts\nnow",
        kind: "issue",
        roles: ["review-code-quality", "judge"],
        tasks: ["T-1"],
        decisions: 3,
        mail: 2,
      },
      {
        id: "2026-10-01-001-gone",
        title: null,
        kind: null,
        roles: [],
        tasks: [],
        decisions: 0,
        mail: 0,
      },
      {
        id: "2026-10-02-001-quiet",
        title: "Quiet",
        kind: "feature",
        roles: [],
        tasks: [],
        decisions: 0,
        mail: 0,
      },
    ],
  };
  const render = (o: { origin: Origin | null; tampered: boolean }) =>
    renderReport(work, emptyEvidence(), DEFAULT_POLICY, { analysis: o });
  const report = render({ origin, tampered: false });
  expect(report).toContain(
    '## Analysis\n\n- Paths: src/a.mjs (2 commits), src/index.mjs (1 commit)\n- Items: 2026-10-18-004-delete "Delete \\| accounts now" (issue; roles review-code-quality, judge; tasks T-1; decisions 3; mail 2); 2026-10-01-001-gone (not in the records); 2026-10-02-001-quiet "Quiet" (feature; roles none; tasks none; decisions 0; mail 0)\n',
  );
  // A full origin carries no note line (finding 88): the line appears with a note alone.
  expect(report).not.toContain("- Note:");
  expect(report.indexOf("## Analysis")).toBeGreaterThan(report.indexOf("- Verdict"));
  expect(report.indexOf("## Analysis")).toBeLessThan(report.indexOf("## Acceptance criteria"));
  const empty: Origin = {
    at: "2026-10-19T10:00:00.000Z",
    paths: [],
    items: [],
    note: "no git repository",
  };
  expect(render({ origin: empty, tampered: false })).toContain(
    "## Analysis\n\n- Paths: none\n- Items: none in the records\n- Note: no git repository\n",
  );
  expect(render({ origin: null, tampered: true })).toContain(
    `## Analysis\n\nanalysis/origin.json changed outside the engine; the user accepts it with crew accept ${work.id}.\n`,
  );
});

test("SP3-T6 AC-2: the report marks each judged finding (verified by Jev, disputed by Jev, unverified with its reason) and lists the Verifications with the answers in words, pipes escaped", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "Jev");
  const evidence: Evidence = {
    ...emptyEvidence(),
    judgement: [
      {
        gate: "code-quality",
        verdict: "not-proven",
        at: "2026-10-19T10:00:00.000Z",
        fingerprint: emptyEvidence().fingerprint ?? "",
        findings: [
          {
            file: "src/a.ts",
            line: 1,
            text: "a copy",
            severity: "defect",
            verification: { status: "verified", confidence: 0.93 },
          },
          {
            file: "src/a.ts",
            line: 2,
            text: "dead | code",
            severity: "defect",
            verification: { status: "disputed", confidence: 0.95 },
          },
          {
            file: "src/a.ts",
            text: "no line",
            severity: "defect",
            verification: { status: "unverified", reason: "no line" },
          },
        ],
      },
    ],
    verifications: [
      {
        what: "defect",
        ref: "code-quality src/a.ts:1",
        question: "q",
        answer: { type: "noul", noul: 0.93 },
        confidence: 0.93,
        model: "jev-1.13.0",
        at: "2026-10-19T10:00:00.000Z",
      },
      {
        what: "fact",
        ref: "F-1",
        question: "q",
        answer: {
          type: "choice",
          choice: "contradicts",
          probabilities: { contradicts: 0.95 },
          confidence: 0.95,
        },
        confidence: 0.95,
        model: "file",
        at: "2026-10-19T10:01:00.000Z",
      },
      {
        what: "validator",
        ref: "complete-gap-round v2 | x",
        question: "q",
        answer: { type: "noul", noul: 0.03 },
        confidence: 0.97,
        model: "file",
        at: "2026-10-19T10:02:00.000Z",
      },
    ],
  };
  const report = renderReport(work, evidence, DEFAULT_POLICY);
  expect(report).toContain("- code-quality: src/a.ts:1 a copy (defect, verified by Jev (0.93))\n");
  expect(report).toContain(
    "- code-quality: src/a.ts:2 dead \\| code (defect, disputed by Jev (0.95))\n",
  );
  expect(report).toContain("- code-quality: src/a.ts no line (defect, unverified: no line)\n");
  expect(report).toContain(
    "## Verifications\n\n| What | Ref | Answer | Confidence | Model | At |\n| :- | :- | :- | -: | :- | :- |\n| defect | code-quality src/a.ts:1 | yes 0.93 | 0.93 | jev-1.13.0 | 2026-10-19T10:00:00.000Z |\n| fact | F-1 | contradicts 0.95 | 0.95 | file | 2026-10-19T10:01:00.000Z |\n| validator | complete-gap-round v2 \\| x | no 0.97 | 0.97 | file | 2026-10-19T10:02:00.000Z |\n",
  );
  expect(renderReport(work, emptyEvidence(), DEFAULT_POLICY)).not.toContain("## Verifications");
});

test("SP8-T3 AC-4: the report's Strategy section says the strategy is from the research alone, counts the claims and the rows, and names the ruling's state or the faults", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "a new product");
  work.kind = "new-project";
  const report = (text: string, ruling: Evidence["judgement"]) =>
    renderReport(work, { ...emptyEvidence(), judgement: ruling }, DEFAULT_POLICY, {
      strategy: strategyReport(text, RESEARCH, { judgement: ruling }),
    });
  const none = report(STRATEGY, []);
  expect(none).toContain(
    "## Strategy\n\n- From the research and the base.\n- Claims: Viability 1, Cost 1, Time 1, Stack 1; scaling rows: 1.\n- Ruling: none.\n",
  );
  expect(none.indexOf("## Strategy")).toBeLessThan(none.indexOf("## Acceptance criteria"));
  const stale = report(STRATEGY, [
    {
      gate: "strategy",
      verdict: "not-proven",
      reviewer: "cto",
      judge: "judge",
      findings: [{ file: "strategy.md", line: 4, text: "x", severity: "defect" }],
      at: "2026-10-19T10:00:00.000Z",
      fingerprint: "other",
    },
  ]);
  expect(stale).toContain(
    "- Ruling: not proven (reviewer cto, 1 finding), stale: the files changed after it.\n",
  );
  const faulty = report(
    STRATEGY.replace("- One service serves the need [R3]", "- One service serves the need"),
    [],
  );
  expect(faulty).toContain('- Faults: no mark on "One service serves the need" in Viability');
  expect(renderReport(work, emptyEvidence(), DEFAULT_POLICY)).not.toContain("## Strategy");
});

test("SP8-T5 AC-3: an audit's verdict is proven on the run at HEAD, a current report and a person's signature alone", () => {
  const root = makeRepo({ "src/a.ts": "x" });
  const paths = repoPaths(root, testEnv());
  const work = createWork(paths, "Audit this project");
  applyClassification(
    work,
    "audit",
    { route: "full", reasons: [], riskAreas: [] },
    { kind: "audit", from: "work_type audit" },
  );
  const input = {
    standing: NOT_STANDING,
    work,
    evidence: emptyEvidence(),
    expected: [],
    currentFingerprint: "f",
    tampered: false,
    policy: DEFAULT_POLICY,
  };
  const audit = { run: true, runAtHead: false, report: true, reportCurrent: false };
  expect(computeVerdict({ ...input, audit }).unproven).toEqual([
    "the audit run predates HEAD: run again (crew audit <id> run)",
    "the audit report is stale: its inputs changed after it (crew audit <id> report)",
    "the audit's signature (crew approve <id> audit)",
  ]);
  expect(
    computeVerdict({ ...input, audit: { ...audit, run: false, report: false } }).unproven,
  ).toEqual([
    "audit run not recorded (crew audit <id> run)",
    "audit report not rendered (crew audit <id> report)",
    "the audit's signature (crew approve <id> audit)",
  ]);
  approve(work, "audit", { by: "user", relayed: true });
  const current = { run: true, runAtHead: true, report: true, reportCurrent: true };
  expect(computeVerdict({ ...input, audit: current })).toEqual({ verdict: "proven", unproven: [] });
});

test("SP4-T3 AC-5: the report's Knowledge section carries the file's bullets, or none", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "a login change");
  expect(renderReport(work, emptyEvidence(), DEFAULT_POLICY)).toContain("## Knowledge\n\n- none\n");
  const text = '# Knowledge for x\n\n- K-4 · general · "Login" · acme · word login · likely 0.91\n';
  const report = renderReport(work, emptyEvidence(), DEFAULT_POLICY, { knowledge: text });
  expect(report).toContain(
    '## Knowledge\n\n- K-4 · general · "Login" · acme · word login · likely 0.91\n',
  );
  expect(report).not.toContain("# Knowledge for x");
});

test("SP4-T4 AC-5: the report's Knowledge section ends with what was learned, or not yet", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "a login change");
  expect(renderReport(work, emptyEvidence(), DEFAULT_POLICY)).toContain(
    "## Knowledge\n\n- none\n- Learned: not yet\n",
  );
  work.learned = { at: "2026-10-20T00:00:00.000Z", entries: ["K-7", "K-8"], confirmed: ["K-4"] };
  expect(renderReport(work, emptyEvidence(), DEFAULT_POLICY)).toContain(
    "- Learned: K-7, K-8; confirmed K-4\n",
  );
  work.learned = { at: "2026-10-20T00:00:00.000Z", entries: [], confirmed: [] };
  expect(renderReport(work, emptyEvidence(), DEFAULT_POLICY)).toContain("- Learned: none\n");
});

test("SP4-T5 AC-5: the report links the latest CTO plan after the Type line, or says none", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  const evidence: Evidence = { ...emptyEvidence(), fingerprint: "f" };
  const plan = {
    path: "/home/u/.wizardingcode/crew/cto/acme/2026-10-20-plan.md",
    date: "2026-10-20",
  };
  expect(renderReport(work, evidence, DEFAULT_POLICY, { ctoPlan: plan })).toMatch(
    /\n- Type: [^\n]*\n- CTO plan: \/home\/u\/\.wizardingcode\/crew\/cto\/acme\/2026-10-20-plan\.md \(2026-10-20\)\n/,
  );
  expect(renderReport(work, evidence, DEFAULT_POLICY)).toMatch(
    /\n- Type: [^\n]*\n- CTO plan: none\n/,
  );
  expect(renderReport(work, evidence, DEFAULT_POLICY, { ctoPlan: null })).toContain(
    "\n- CTO plan: none\n",
  );
});

test("SP6-T2 AC-6: the report's Packs line names the packs the item used after the CTO plan line, or none", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "a laravel change");
  expect(renderReport(work, emptyEvidence(), DEFAULT_POLICY)).toContain(
    "\n- CTO plan: none\n- Packs: none\n",
  );
  work.packs = ["wizardingcode-pack-laravel 0.1.0", "wizardingcode-pack-agentic-os 0.1.0"];
  expect(renderReport(work, emptyEvidence(), DEFAULT_POLICY)).toContain(
    "\n- Packs: wizardingcode-pack-laravel 0.1.0, wizardingcode-pack-agentic-os 0.1.0\n",
  );
});

test("AC-1 (finding 118): the report names each knowledge file by its pack and the path inside it, never by a machine's path; a record without labels prints the paths as before", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  const evidence: Evidence = { ...emptyEvidence(), fingerprint: "f" };
  work.knowledgeFiles = ["/home/someone/.wizardingcode/crew/packs/laravel/knowledge/laravel.md"];
  work.knowledgeLabels = ["wizardingcode-pack-laravel:knowledge/laravel.md"];
  const labelled = renderReport(work, evidence, DEFAULT_POLICY);
  expect(labelled).toContain(
    "- Knowledge files for the expert: wizardingcode-pack-laravel:knowledge/laravel.md\n",
  );
  expect(labelled).not.toContain("/home/someone");
  // An older record carries the paths alone: printed as before.
  delete work.knowledgeLabels;
  expect(renderReport(work, evidence, DEFAULT_POLICY)).toContain(
    "- Knowledge files for the expert: /home/someone/.wizardingcode/crew/packs/laravel/knowledge/laravel.md\n",
  );
});

test("AC-6 (finding 152): the report's Roles table shows the model each role ran on, a dash where none was read", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "Model column");
  const evidence: Evidence = {
    ...emptyEvidence(),
    roles: [
      {
        agent: "judge",
        at: "2026-10-24T12:00:00.000Z",
        tokens: 900,
        tokensFrom: "transcript" as const,
        file: "review/ruling.json",
        model: "claude-opus-5-5",
      },
      {
        agent: "review-code-quality",
        at: "2026-10-24T11:50:00.000Z",
        tokens: 400,
        tokensFrom: "transcript" as const,
        file: "review/code-quality.findings.md",
      },
    ],
  };
  const report = renderReport(work, evidence, DEFAULT_POLICY);
  expect(report).toContain(
    "| Role | Model | Personality | At | Tokens | Answer | Filed by |\n| :- | :- | :- | :- | -: | :- | :- |\n",
  );
  expect(report).toContain(
    "| judge | claude-opus-5-5 | - | 2026-10-24T12:00:00.000Z | 900 | review/ruling.json | hook |",
  );
  expect(report).toContain(
    "| review-code-quality | - | - | 2026-10-24T11:50:00.000Z | 400 | review/code-quality.findings.md | hook |",
  );
});

test("AC-9 (finding 61): an item with parts gains a reason per part until its todo is noted, gated and briefed, on top of every other reason", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  const base: Evidence = {
    ...emptyEvidence(),
    fingerprint: "f",
    tdd: [{ criterion: "AC-1", red: run, green: run }],
    runs: [gate("test", "pass")],
  };
  const input = {
    standing: NOT_STANDING,
    work,
    evidence: base,
    expected: [{ gate: "test" as const, target: "." }],
    currentFingerprint: "f",
    tampered: false,
    policy: DEFAULT_POLICY,
  };
  // No parts: unchanged
  expect(computeVerdict(input)).toEqual({ verdict: "proven", unproven: [] });
  work.parts = [
    { id: "P-1", text: "deactivate" },
    { id: "P-2", text: "list" },
  ];
  const todo = (task: string, part: string, extra: Partial<TaskRecord> = {}): TaskRecord => ({
    task,
    part,
    message: "",
    criteria: ["AC-1"],
    text: part,
    branch: "",
    worktree: "",
    openedAt: "t",
    inline: true,
    scope: ["src/a.ts"],
    state: "merged",
    ...extra,
  });
  const NOTE = (p: string) =>
    `part ${p} has no todo: crew task ${work.id} note T-n --part ${p} --criteria AC-j --scope <path>`;
  // On top of a failing gate's reason, never in its place
  const failing = { ...input, evidence: { ...base, runs: [gate("test", "fail")] } };
  expect(computeVerdict(failing).unproven).toEqual(["gate test failing", NOTE("P-1"), NOTE("P-2")]);
  // A todo in open, handed or merged keeps "not gated"; gated without a brief keeps "has no brief"
  for (const state of ["open", "handed", "merged"] as const) {
    work.tasks = [todo("T-1", "P-1", { state }), todo("T-2", "P-2", { state: "gated" })];
    expect(computeVerdict(input).unproven).toEqual([
      `todo T-1 of P-1 not gated: crew task ${work.id} gate T-1`,
      `todo T-2 of P-2 has no brief: crew task ${work.id} brief T-2`,
    ]);
  }
  // Every part's todo briefed and the rest proven: proven
  work.tasks = [
    todo("T-1", "P-1", { state: "briefed", brief: "tasks/T-1.brief.md" }),
    todo("T-2", "P-2", { state: "briefed", brief: "tasks/T-2.brief.md" }),
  ];
  expect(computeVerdict(input)).toEqual({ verdict: "proven", unproven: [] });
});

// SP9 Task 5: the report's primary team line.

test("SP9-T5 AC-6: the report's primary team line says the lead validates for a team whose lead does (frontend) and not for the backend", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "feature");
  addCriterion(work, "x");
  const evidence: Evidence = {
    fingerprint: "f1",
    tdd: [],
    runs: [],
    verdict: "unproven",
    unproven: [],
    judgement: [],
  };
  // The Team section renders with a seat planned, as a gate run leaves it.
  work.seats = [
    { role: "researcher", team: "researchers", kind: "debate", reason: "standard route" },
  ];
  work.primaryTeam = "frontend";
  expect(renderReport(work, evidence, DEFAULT_POLICY)).toContain(
    "- Primary team: frontend (the session; its lead validates)",
  );
  work.primaryTeam = "backend";
  expect(renderReport(work, evidence, DEFAULT_POLICY)).toContain(
    "- Primary team: backend (the session)",
  );
});

// SP9 Task 7: the audit's line in the report's UI evidence section.

test("SP9-T7 AC-6: the report's UI evidence section says the audit's status and reason from the manifest", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "feature");
  addCriterion(work, "x");
  const evidence: Evidence = {
    fingerprint: "f1",
    tdd: [],
    runs: [],
    verdict: "unproven",
    unproven: [],
    judgement: [],
  };
  const manifest: UiEvidence = {
    id: work.id,
    at: "2026-10-26T10:00:00.000Z",
    plan: { viewports: [{ name: "mobile", width: 360, height: 800 }], colorSchemes: ["light"] },
    screens: [],
    interactions: [],
    unreadable: [],
    summary: { captures: 0, captured: 0, expected: 0, missing: [], extra: [], offence: null },
    audit: { status: "not captured", reason: "no environment.url", pages: [] },
  };
  const report = renderReport(work, evidence, DEFAULT_POLICY, { uiEvidence: manifest });
  expect(report).toContain("Audit: not captured (no environment.url)");
  const captured = renderReport(work, evidence, DEFAULT_POLICY, {
    uiEvidence: {
      ...manifest,
      audit: { status: "captured", reason: null, pages: ["http://localhost:3000/", "http://a|b/"] },
    },
  });
  expect(captured).toContain("Audit: captured (2 pages: http://localhost:3000/, http://a\\|b/)");
});

// SP9 Task 4: the report's UI evidence section.

test("SP9-T4 AC-4, AC-8: the report renders the UI evidence between the Gates and the Judgement gates from the manifest, escapes every cell, and shows nothing without one", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "feature");
  addCriterion(work, "x");
  const evidence: Evidence = {
    fingerprint: "f1",
    tdd: [],
    runs: [],
    verdict: "unproven",
    unproven: [],
    judgement: [ruling("code-quality", "proven")],
  };
  const uiEvidence: UiEvidence = {
    id: work.id,
    at: "2026-10-26T10:00:00.000Z",
    plan: { viewports: [{ name: "mobile", width: 360, height: 800 }], colorSchemes: ["light"] },
    screens: [
      {
        page: "a|b",
        state: "error",
        criteria: ["AC-1"],
        declared: true,
        by: "fixture",
        captured: { light: [360, 1280], dark: [1280] },
        console: "clean",
        axe: "violations",
        vitals: { cls: 0.02, lcpMs: 820, inpMs: null },
        reducedMotion: "clean",
      },
      {
        page: "checkout",
        state: "empty",
        criteria: ["AC-1"],
        declared: true,
        by: null,
        captured: null,
        console: "not captured",
        axe: "not captured",
        vitals: null,
        reducedMotion: "not captured",
      },
      {
        page: "home",
        state: "default",
        criteria: [],
        declared: false,
        by: "session",
        captured: { light: [], dark: [] },
        console: "not captured",
        axe: "not captured",
        vitals: null,
        reducedMotion: "not captured",
      },
    ],
    interactions: [
      {
        page: "checkout",
        interaction: "open",
        strip: true,
        animations: 2,
        over50ms: 1,
        reducedMotion: "clean",
      },
    ],
    unreadable: ["x\n## Judgement gates"],
    summary: {
      captures: 2,
      captured: 1,
      expected: 2,
      missing: ["checkout-empty", "a|b-c"],
      extra: ["home-default"],
      offence: "ui: screen checkout-empty declared by AC-1 not captured",
    },
  };
  const report = renderReport(work, evidence, DEFAULT_POLICY, { uiEvidence });
  expect(report).toContain("## UI evidence");
  expect(report.indexOf("## Gates")).toBeLessThan(report.indexOf("## UI evidence"));
  expect(report.indexOf("## UI evidence")).toBeLessThan(report.indexOf("## Judgement gates"));
  expect(report).toContain(
    "| Page | State | Declared | Widths | Dark | Console | Axe | CLS | Reduced motion | By |",
  );
  expect(report).toContain(
    "| a\\|b | error | yes | 360, 1280 | 1280 | clean | violations | 0.02 | clean | fixture |",
  );
  expect(report).toContain(
    "| checkout | empty | yes | none | none | not captured | not captured |  | not captured |  |",
  );
  expect(report).toContain(
    "| home | default | extra | none | none | not captured | not captured |  | not captured | session |",
  );
  expect(report).toContain(
    "| Page | Interaction | Strip | Animations | Frames over 50 ms | Reduced motion |",
  );
  expect(report).toContain("| checkout | open | yes | 2 | 1 | clean |");
  expect(report).toContain("Missing: checkout-empty, a\\|b-c");
  // Every cell of a row goes through the escape, not the page alone.
  const first = uiEvidence.screens[0];
  if (!first) throw new Error("no screen");
  const forged: UiEvidence = {
    ...uiEvidence,
    screens: [
      {
        ...first,
        // A backslash before a bar would undo the bar's escape; an ampersand would start an entity.
        state: "e\\|r",
        console: "c|d" as "clean",
        by: "f|x" as "fixture",
        page: "p`q[r<s\\&",
      },
    ],
  };
  const row = renderReport(work, evidence, DEFAULT_POLICY, { uiEvidence: forged })
    .split("\n")
    .find((l) => l.startsWith("| p\\`q"));
  expect(row).toBe(
    "| p\\`q\\[r\\<s\\\\\\& | e\\\\\\|r | yes | 360, 1280 | 1280 | c\\|d | violations | 0.02 | clean | f\\|x |",
  );
  expect(report).toContain("Unreadable: x");
  expect(report.match(/^## Judgement gates$/gm)?.length).toBe(1);
  expect(renderReport(work, evidence, DEFAULT_POLICY)).not.toContain("## UI evidence");
});

test("F179 AC-1, AC-5: the Test-first cell says a preserve pair's counts, counts not recorded for the old shape, and how many times a step was recorded", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  addCriterion(work, "keep", "preserve");
  const counted = (passed: number): RunRecord => ({ ...run, passed });
  const red = { ...run, exit: 1 };
  const evidence: Evidence = {
    ...emptyEvidence(),
    fingerprint: "f",
    tdd: [
      { criterion: "AC-1", red, reds: [red, red], green: run },
      { criterion: "AC-2", before: counted(334), after: counted(338), afters: [counted(336)] },
    ],
    runs: [gate("test", "pass")],
  };
  const report = renderReport(work, evidence, DEFAULT_POLICY);
  expect(report).toContain(
    "| AC-1 | behavior | x | red then green; the red recorded 3 times (the latest decides) |",
  );
  expect(report).toContain(
    "| AC-2 | preserve | keep | passing before and after (334 → 338 pass); the after recorded 2 times (the latest decides) |",
  );
  // The old shape (no count on either run) and one count missing: said as not recorded, the pair proven.
  const expected = [{ gate: "test" as const, target: "." }];
  const old: Evidence = {
    ...evidence,
    tdd: [
      { criterion: "AC-1", red, green: run },
      { criterion: "AC-2", before: run, after: run },
    ],
  };
  expect(renderReport(work, old, DEFAULT_POLICY)).toContain(
    "| AC-2 | preserve | keep | passing before and after (counts not recorded) |",
  );
  expect(
    computeVerdict({
      standing: NOT_STANDING,
      work,
      evidence: old,
      expected,
      currentFingerprint: "f",
      tampered: false,
      policy: DEFAULT_POLICY,
    }),
  ).toEqual({ verdict: "proven", unproven: [] });
  for (const pair of [
    { before: counted(334), after: run },
    { before: run, after: counted(338) },
  ]) {
    const half: Evidence = {
      ...old,
      tdd: [
        { criterion: "AC-1", red, green: run },
        { criterion: "AC-2", ...pair },
      ],
    };
    expect(renderReport(work, half, DEFAULT_POLICY)).toContain(
      "| AC-2 | preserve | keep | passing before and after (counts not recorded) |",
    );
  }
  // Every step's label in the note, each with its own count: green, before, after and observed.
  addCriterion(work, "seen", "observed");
  const labelled: Evidence = {
    ...old,
    tdd: [
      { criterion: "AC-1", red, green: run, greens: [run] },
      { criterion: "AC-2", before: run, befores: [run], after: run, afters: [run, run] },
      { criterion: "AC-3", observed: run, observeds: [run], reason: "a measurement" },
    ],
  };
  const labels = renderReport(work, labelled, DEFAULT_POLICY);
  expect(labels).toContain(
    "| AC-1 | behavior | x | red then green; the green recorded 2 times (the latest decides) |",
  );
  expect(labels).toContain(
    "| AC-2 | preserve | keep | passing before and after (counts not recorded); the before recorded 2 times (the latest decides); the after recorded 3 times (the latest decides) |",
  );
  expect(labels).toContain(
    "| AC-3 | observed | seen | observed: passes after (a measurement); the observed recorded 2 times (the latest decides) |",
  );
});

test("SP9-T13 AC-19 (finding 195): an uncounted decision's note names how it counts, the validator's with its own policy word; a counted or a person's decision is unchanged", () => {
  expect(countedNote(DEFAULT_POLICY, { by: "agent", mode: "dontAsk" })).toBe(
    ": not counted, the policy waits for a person (it counts when the person answers in their own words; the session asks in words, names no command, and records the answer itself)",
  );
  expect(
    countedNote(DEFAULT_POLICY, { by: "validator", mode: "dontAsk", rule: "stated-default" }),
  ).toBe(
    ": not counted, the policy waits for a person (it counts when the person answers in their own words; the session asks in words, names no command, and records the answer itself)",
  );
  expect(
    countedNote(
      { ...DEFAULT_POLICY, unattendedDecisions: "count" },
      { by: "agent", mode: "dontAsk" },
    ),
  ).toBe(": counted by policy");
  expect(countedNote(DEFAULT_POLICY, { by: "user" })).toBe("");
});

test("2026-11-04-001 AC-38: a gate's run recorded skipped with no decision on record is unproven", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "fix");
  const evidence = { ...emptyEvidence(), fingerprint: "f" };
  evidence.runs.push({
    gate: "lint",
    target: ".",
    command: null,
    commandSource: null,
    confirmed: true,
    exit: null,
    status: "skipped",
    durationMs: 0,
    at: "2026-11-04T18:00:00.000Z",
    log: null,
    tail: "",
    fingerprint: "f",
  });
  const verdict = computeVerdict({
    standing: NOT_STANDING,
    work,
    evidence,
    expected: [{ gate: "lint", target: "." }],
    currentFingerprint: "f",
    tampered: false,
    policy: DEFAULT_POLICY,
  });
  expect(verdict.unproven).toContain(
    `gate lint skipped with no decision on record: run crew gate run ${work.id} again`,
  );
});

test("2026-11-04-001 AC-44: an unavailable e2e gate gets its own line offering the standing decision, only where the project is eligible and holds none", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "fix");
  const noE2e: Profile = { version: 1, detectedAt: "", targets: [], watch: { exclude: [] } };
  const withE2e: Profile = {
    ...noE2e,
    targets: [
      {
        path: ".",
        stack: "node",
        manifests: [],
        gates: { e2e: { command: "npx playwright test", source: "confirmed" } },
      } as unknown as Profile["targets"][number],
    ],
  };
  const line = (reason: string, policy: Policy, profile: Profile) => {
    const evidence = { ...emptyEvidence(), fingerprint: "f" };
    evidence.runs.push({
      gate: "e2e",
      target: ".",
      command: null,
      commandSource: null,
      confirmed: true,
      exit: null,
      status: "unavailable",
      durationMs: 0,
      at: "2026-11-04T18:00:00.000Z",
      log: null,
      tail: "",
      reason,
      fingerprint: "f",
    });
    return computeVerdict({
      standing: standingState(policy, profile),
      work,
      evidence,
      expected: [{ gate: "e2e", target: "." }],
      currentFingerprint: "f",
      tampered: false,
      policy,
    }).unproven.filter((l) => l.startsWith("gate e2e"));
  };
  const offer =
    'gate e2e: this project has no e2e suite: skip it for the project with crew policy set standingE2eSkip --reason "<why>"';
  for (const reason of [NO_ENVIRONMENT_REASON, NO_E2E_REASON])
    expect(line(reason, DEFAULT_POLICY, noE2e)).toEqual([`gate e2e unavailable: ${reason}`, offer]);
  expect(line(NO_E2E_REASON, { ...DEFAULT_POLICY, allowSkips: [] }, noE2e)).toEqual([
    `gate e2e unavailable: ${NO_E2E_REASON}`,
  ]);
  expect(line(NO_E2E_REASON, { ...DEFAULT_POLICY, requiredGates: ["e2e"] }, noE2e)).toEqual([
    `gate e2e unavailable: ${NO_E2E_REASON}`,
  ]);
  expect(line(NO_ENVIRONMENT_REASON, DEFAULT_POLICY, withE2e)).toEqual([
    `gate e2e unavailable: ${NO_ENVIRONMENT_REASON}`,
  ]);
  const held: Policy = {
    ...DEFAULT_POLICY,
    standingE2eSkip: { reason: "no suite", at: "2026-11-04T18:00:00.000Z", by: "user" },
  };
  expect(line(NO_E2E_REASON, held, noE2e)).toEqual([`gate e2e unavailable: ${NO_E2E_REASON}`]);
});

test("2026-11-12-001 AC-15: the report marks the new decision at once and the superseded one only once the new one's answer counts", async () => {
  const { addDecision, answerDecision } = await import("../src/work.ts");
  const paths = repoPaths(makeRepo(), testEnv());
  const evidence: Evidence = { ...emptyEvidence(), fingerprint: "f" };
  const lineOf = (work: WorkItem, id: string) =>
    renderReport(work, evidence, DEFAULT_POLICY)
      .split("\n")
      .find((l) => l.startsWith(`- ${id}:`)) ?? "";
  const work = workWith(paths);
  addDecision(work, "Name the kept branch in status?", "yes");
  answerDecision(work, "D-1", "yes", { by: "user" }, DEFAULT_POLICY);
  // A record with no supersedes prints as before.
  const asBefore = lineOf(work, "D-1");
  expect(asBefore).toBe("- D-1: Name the kept branch in status? → yes, by the user");
  addDecision(work, "Name it in the notification alone?", "yes", "D-1");
  // The new one says what it supersedes from the add; the old one reads as before while it has no answer.
  expect(lineOf(work, "D-2")).toBe(
    "- D-2: Name it in the notification alone? → no answer yet · supersedes D-1",
  );
  expect(lineOf(work, "D-1")).toBe(asBefore);
  // An answer that does not count (the agent's, where nobody watches, under the default policy) marks nothing.
  answerDecision(work, "D-2", "yes", { by: "agent", mode: "dontAsk" }, DEFAULT_POLICY);
  expect(lineOf(work, "D-2")).toContain(" · supersedes D-1");
  expect(lineOf(work, "D-1")).toBe(asBefore);
  // The same answer counted by the policy, and a person's answer, mark it.
  const counting = { ...DEFAULT_POLICY, unattendedDecisions: "count" as const };
  expect(
    renderReport(work, evidence, counting)
      .split("\n")
      .find((l) => l.startsWith("- D-1:")),
  ).toBe(`${asBefore} · superseded by D-2`);
  const other = workWith(paths);
  addDecision(other, "Name the kept branch in status?", "yes");
  answerDecision(other, "D-1", "yes", { by: "user" }, DEFAULT_POLICY);
  addDecision(other, "Name it in the notification alone?", "yes", "D-1");
  answerDecision(other, "D-2", "yes", { by: "user", relayed: true }, DEFAULT_POLICY);
  expect(lineOf(other, "D-1")).toBe(`${asBefore} · superseded by D-2`);
  expect(lineOf(other, "D-2")).toContain(" · supersedes D-1");
});

test("2026-12-18-002 AC-19: the report prints the turns that ended unproven at the cap after the waits, and no such section with none", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  const evidence: Evidence = { ...emptyEvidence(), fingerprint: "f" };
  expect(renderReport(work, evidence, DEFAULT_POLICY)).not.toContain(
    "## Turns that ended unproven",
  );
  work.pauses = [{ at: "2026-12-18T09:00:00.000Z", reason: "gates have not run", kind: "user" }];
  work.unprovenEnds = [{ at: "2026-12-18T10:00:00.000Z", reason: "gates have not run" }];
  const report = renderReport(work, evidence, DEFAULT_POLICY);
  expect(report).toContain(
    "## Turns that ended unproven\n\n- at the cap of blocks (2026-12-18T10:00:00.000Z): gates have not run",
  );
  expect(report.indexOf("## Waits")).toBeLessThan(report.indexOf("## Turns that ended unproven"));
});

test("2026-12-18-001 AC-28: the report's Persistent mode section holds the exits, each round's root cause and solution or noSolution reasons, and the agent's decisions with their reasons", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = workWith(paths);
  work.persistent = {
    on: false,
    owner: "s1",
    runtime: "claude-code",
    startedAt: "2026-12-20T10:00:00.000Z",
    until: "2026-12-20T12:00:00.000Z",
    tokens: { sum: 4200 },
    hashes: {},
    branch: "crew/x",
    engine: "1.0.5",
    holds: 7,
    idle: { ticks: 0, free: 0, minMissing: 0, seen: [] },
    rounds: [
      {
        n: 1,
        openedAt: "2026-12-20T10:30:00.000Z",
        missing: ["AC-1 red"],
        personalities: ["a"],
        ruling: {
          at: "2026-12-20T10:40:00.000Z",
          rootCause: "a stale mock",
          solution: "rebuild it",
        },
      },
      {
        n: 2,
        openedAt: "2026-12-20T11:00:00.000Z",
        missing: ["AC-1 red"],
        personalities: ["a"],
        ruling: { at: "2026-12-20T11:10:00.000Z", noSolution: "the API refuses the call" },
      },
    ],
    exits: [{ at: "2026-12-20T11:30:00.000Z", kind: "done", reason: "proven and committed" }],
    endedAt: "2026-12-20T11:30:00.000Z",
  };
  work.decisions = [
    {
      id: "D-1",
      question: "which port?",
      answer: "8080",
      at: "2026-12-20T10:50:00.000Z",
      by: "agent",
      persistent: true,
      reason: "the config names it",
    },
  ];
  const report = renderReport(work, { ...emptyEvidence(), fingerprint: "f" }, DEFAULT_POLICY);
  const section = report.slice(report.indexOf("## Persistent mode"));
  expect(section).toContain("## Persistent mode");
  expect(section).toContain("- off since 2026-12-20T11:30:00.000Z");
  expect(section).toContain("- done (2026-12-20T11:30:00.000Z): proven and committed");
  expect(section).toContain("- round 1: root cause a stale mock; solution rebuild it");
  expect(section).toContain("- round 2: no solution: the API refuses the call");
  expect(section).toContain("- D-1 answered by the agent: 8080, because the config names it");
  expect(renderReport(workWith(paths), emptyEvidence(), DEFAULT_POLICY)).not.toContain(
    "## Persistent mode",
  );
});
