// Item 2026-12-22-003: after a round that found a defect, only the reviewers with an open defect
// repeat; the others see the final code once, and the full test gate runs last.

import { expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { computeVerdict, emptyEvidence } from "../src/evidence.ts";
import { onStop } from "../src/hooks/stop.ts";
import {
  notRunRecord,
  recordJudgement,
  reviewDir,
  stampRuling,
  writeReviewInputs,
} from "../src/judgement.ts";
import { DEFAULT_POLICY } from "../src/policy.ts";
import { type ReviewTurn, reviewsNow, reviewTurn } from "../src/review-turn.ts";
import type { Evidence, GateRun, JudgementGateName, PlannedJudgement } from "../src/types.ts";
import { addCriterion, addSkip, createWork, loadWork, saveWork } from "../src/work.ts";
import {
  cliIo,
  filedRuling,
  hookContext,
  makeRepo,
  seeded,
  tempDir,
  testEnv,
  write,
} from "./helpers.ts";

const ITEM = "2026-12-22-003";
const TEAM: JudgementGateName[] = [
  "code-quality",
  "test-quality",
  "security",
  "risk",
  "architecture",
];

const DEFECT = "- F-1 · defect · src/a.ts:1 · it breaks";
const ADVISORY = "- F-2 · advisory · src/a.ts:1 · a longer name reads better";
const findings = (...lines: string[]) =>
  `# findings\nreviewer: r\n\n## Findings\n${lines.join("\n")}\n\n## Outside the change\n- none\n\n## Not answerable\n- none\n`;

function setup(team: readonly JudgementGateName[]) {
  const paths = hookContext(
    { session_id: "s", cwd: makeRepo({ "src/a.ts": "x" }) },
    testEnv(),
  ).paths;
  const work = createWork(paths, "x");
  work.route = "standard";
  addCriterion(work, "x");
  addSkip(work, "tdd:AC-1", "the row is about the reviews");
  const evidence: Evidence = emptyEvidence();
  const planned: PlannedJudgement[] = team.map((gate) => ({ gate, reason: "standard route" }));
  const dir = reviewDir(paths, work.id);
  const file = (gate: string, text: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${gate}.findings.md`), text);
  };
  const cut = (code: string) =>
    writeReviewInputs(paths, work, ["src/a.ts"], code, { judged: evidence.judgement });
  const of = (code: string) =>
    [
      paths,
      work,
      evidence,
      planned,
      [{ gate: "test", target: "." }],
      code,
      DEFAULT_POLICY,
    ] as Parameters<typeof reviewTurn>;
  const turn = (code: string) => reviewTurn(...of(code));
  const said = (code: string) => reviewsNow(...of(code));
  const rule = (
    gate: JudgementGateName,
    code: string,
    verdict: "proven" | "not-proven" = "proven",
  ) => {
    const ruling = { gate, verdict, findings: [] };
    recordJudgement(evidence, stampRuling(ruling, code, ["src/a.ts"], work.id));
  };
  const tested = (code: string) => {
    evidence.fingerprint = code;
    evidence.runs = [
      { gate: "test", target: ".", status: "pass", confirmed: true, fingerprint: code } as GateRun,
    ];
  };
  const proven = (code: string) =>
    computeVerdict({
      work,
      evidence,
      expected: [{ gate: "test", target: "." }],
      expectedJudgement: planned,
      policy: DEFAULT_POLICY,
      ledger: { objections: [] },
      currentFingerprint: code,
      tampered: false,
      standing: {},
    } as unknown as Parameters<typeof computeVerdict>[0]).verdict === "proven";
  return { file, cut, turn, said, rule, tested, proven, dir, work, evidence };
}

/** A named case, its difference printed as the contract's counterexample. */
function same(name: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) !== JSON.stringify(want))
    console.log(`\n${ITEM} AC-1 counterexample: ${name}: got ${JSON.stringify(got)}`);
  expect(got, name).toEqual(want);
}

/** One item played round by round against a model of the contract; the first difference, or null. */
function play(seed: number): string | null {
  const next = seeded(seed);
  const team = TEAM.filter(() => next() < 0.7);
  if (team.length < 2) return null;
  const p = setup(team);
  const last = new Map<JudgementGateName, "defect" | "clean" | "unread">();
  const log: string[] = [];
  let found = false;
  for (let round = 0; round < 12; round++) {
    const code = `c${round}`;
    if (round && found) {
      const stale = p.turn(code);
      if (stale?.step !== "cut") return `${log.join(" ")} changed: ${JSON.stringify(stale)}`;
    }
    p.cut(code);
    // As in a real item, the full tests may pass on this code before any review of it.
    const tested = next() < 0.5;
    if (tested) p.tested(code);
    const seen = new Set<JudgementGateName>();
    const ruled = new Set<JudgementGateName>();
    log.push(`[${code}`);
    for (;;) {
      const unseen = team.filter((g) => !seen.has(g));
      const due = unseen.filter((g) => last.get(g) !== "clean");
      const bad = team.filter((g) => seen.has(g) && last.get(g) === "defect");
      let want: ReviewTurn | null;
      if (due.length)
        want = { step: "review", gates: due, waiting: unseen.filter((g) => !due.includes(g)) };
      else if (bad.length) want = { step: "fix", gates: bad, waiting: unseen };
      else if (unseen.length) want = { step: "review", gates: unseen, waiting: [] };
      else {
        const left = team.filter((g) => !ruled.has(g));
        want = left.length
          ? { step: "judge", gates: left, waiting: [] }
          : tested
            ? null
            : { step: "tests", gates: [], waiting: [] };
      }
      const got = p.turn(code);
      if (JSON.stringify(got) !== JSON.stringify(found ? want : null))
        return `${log.join(" ")} wanted ${JSON.stringify(found ? want : null)} got ${JSON.stringify(got)}`;
      // The words never say that no defect is open while one is, or while a fix waits for its review.
      const open = bad.length > 0 || due.some((g) => last.get(g) === "defect");
      if (open && /no defect is open/.test(p.said(code) ?? ""))
        return `${log.join(" ")} said: ${p.said(code)}`;
      if (p.proven(code) !== (want === null))
        return `${log.join(" ")} proven: ${p.proven(code)} at the step ${want?.step}`;
      if (!want) return null;
      if (want.step === "review") {
        // One reviewer answers at a time, in any order.
        const gate = want.gates[Math.floor(next() * want.gates.length)] as JudgementGateName;
        // An answer cut short is no review: the reviewer is still due.
        if (next() < 0.15) {
          p.file(gate, "the answer was cut short");
          last.set(gate, "unread");
          log.push(`${gate}:unread`);
          continue;
        }
        const outcome = next() < 0.6 / (round + 1) ? "defect" : "clean";
        const lines = [
          ...(next() < 0.5 ? [ADVISORY] : []),
          ...(outcome === "defect" ? [DEFECT] : []),
        ];
        p.file(gate, findings(...(lines.length ? lines : ["- none"])));
        last.set(gate, outcome);
        seen.add(gate);
        if (outcome === "defect") found = true;
        log.push(`${gate}:${outcome}`);
      } else if (want.step === "fix") {
        // The defect is fixed, which is other code, or the judge lowers it.
        const gate = want.gates[0] as JudgementGateName;
        // What the judge ruled against is fixed: the judge never rules the same code twice.
        if (ruled.has(gate) || next() < 0.7) break;
        p.rule(gate, code);
        last.set(gate, "clean");
        ruled.add(gate);
        log.push(`${gate}:lowered`);
      } else if (want.step === "judge") {
        // A late edit sends the closing round back to everyone.
        if (next() < 0.2) break;
        const gate = want.gates[0] as JudgementGateName;
        const against = next() < 0.15;
        p.rule(gate, code, against ? "not-proven" : "proven");
        ruled.add(gate);
        if (against) {
          last.set(gate, "defect");
          found = true;
        }
        log.push(`${gate}:ruled${against ? " against" : ""}`);
      } else {
        p.tested(code);
        if (!p.proven(code)) return `${log.join(" ")} not proven at the end`;
        return found && p.turn(code) !== null ? `${log.join(" ")} a step after the proof` : null;
      }
    }
    log.push("]");
  }
  return null;
}

test(`${ITEM} AC-1: whatever the team and what each reviewer finds, the crew names who has a defect open, then who has not seen the final code, then the judge and the full test gate, and nothing is proven before`, () => {
  for (let seed = 1; seed <= 80; seed++) {
    const wrong = play(seed);
    if (wrong) console.log(`\n${ITEM} AC-1 counterexample: seed ${seed}: ${wrong}`);
    expect(wrong).toBeNull();
  }
}, 60_000);

test(`${ITEM} AC-1: an answer the engine cannot read as clean never lets its reviewer wait`, () => {
  for (const [text, name] of [
    ["the review was cut short", "no findings section"],
    [findings(""), "an empty section"],
    [findings("- F-1 · src/a.ts:1 · no severity"), "a finding with no severity"],
    [findings("- none").replace(/- none\n$/, "- all · no diff\n"), "nothing could be answered"],
    [findings(ADVISORY, "F-1 · defect · src/a.ts:1 · no bullet"), "a defect with no bullet"],
    [findings(ADVISORY, "  - F-1 · defect · src/a.ts:1 · nested"), "a nested defect"],
    [findings(ADVISORY, "- it also breaks on an empty list"), "a bullet that says no severity"],
    [findings(ADVISORY, "1. F-1 (defect) src/a.ts:1 breaks"), "a numbered line"],
    [findings("- None of the earlier fixes holds"), "a sentence that opens with none"],
    [
      `${findings("- none")}\n## Clarifications\n- F-1 · defect · src/a.ts:1 · seen again\n`,
      "a defect in a later answer",
    ],
    [
      `${findings("- none")}\n## Clarifications\n- ${findings(DEFECT).replace(/\n/g, "\n  ")}\n`,
      "a whole later answer with a defect",
    ],
  ] as const) {
    const p = setup(["code-quality", "security"]);
    p.cut("c0");
    p.file("code-quality", findings(DEFECT));
    p.file("security", text);
    p.cut("c1");
    same(name, p.turn("c1"), {
      step: "review",
      gates: ["code-quality", "security"],
      waiting: [],
    });
  }
  // The reviewer who found nothing waits, whatever the case and the list's mark.
  for (const none of [
    "- none",
    "none",
    "* None.",
    "- None found.",
    "(none)",
    "- none\nF-1 from round 1 is closed.",
    `${ADVISORY}\n  - the same in src/b.ts`,
    "- F-2 · advisory · src/a.ts:1 · a word like · defect · in its text",
  ]) {
    const p = setup(["code-quality", "security"]);
    p.cut("c0");
    p.file("code-quality", findings(DEFECT));
    p.file("security", findings(none));
    p.cut("c1");
    same(none, p.turn("c1"), {
      step: "review",
      gates: ["code-quality"],
      waiting: ["security"],
    });
    // The record of the reviews is gone: everyone is named.
    rmSync(join(p.dir, "inputs.json"));
    p.cut("c1");
    expect(p.turn("c1")).toBeNull();
  }
});

test(`${ITEM} AC-1: one reading with a defect counts for its gate, a gate the person skipped or that could not run is never named, and the ui-ux captures are asked for by name`, () => {
  // A first answer cut short, then a whole one joined by the resumed reviewer.
  const joined = setup(["code-quality", "security"]);
  joined.cut("c0");
  joined.file("code-quality", findings(DEFECT));
  joined.file(
    "security",
    `cut short\n\n## Clarifications\n- ${findings("- none").replace(/\n/g, "\n  ")}\n`,
  );
  same("joined", joined.turn("c0"), { step: "fix", gates: ["code-quality"], waiting: [] });

  // A reading cut short beside one with no defect: the gate is still due, in any order.
  for (const [short, whole] of [
    ["ui-ux", "ui-ux.reading-2"],
    ["ui-ux.reading-2", "ui-ux"],
  ] as const) {
    const cut = setup(["code-quality", "ui-ux"]);
    cut.cut("c0");
    cut.file("code-quality", findings(DEFECT));
    cut.file(short, "cut short");
    cut.file(whole, findings("- none"));
    same(`${short} cut short`, cut.turn("c0"), { step: "review", gates: ["ui-ux"], waiting: [] });
  }

  // The person skipped the test gate: the judge's step asks for no test run.
  const skipped = setup(["code-quality"]);
  skipped.cut("c0");
  skipped.file("code-quality", findings(DEFECT));
  skipped.cut("c1");
  skipped.file("code-quality", findings("- none"));
  same("tests asked for", /--only test/.test(skipped.said("c1") ?? ""), true);
  addSkip(skipped.work, "gate:test", "the person's word");
  same("tests skipped", /--only test/.test(skipped.said("c1") ?? ""), false);

  // The fix left no reviewed file in the change: no review is planned, so no step is named.
  const p0 = setup([]);
  p0.cut("c0");
  p0.file("ui-ux", findings(DEFECT));
  same("no gate planned", p0.turn("c1"), null);

  // Either reading may be the one with the defect, and the folder lists them in any order.
  for (const [bad, good] of [
    ["ui-ux", "ui-ux.reading-2"],
    ["ui-ux.reading-2", "ui-ux"],
  ] as const) {
    const readings = setup(["code-quality", "ui-ux"]);
    readings.cut("c0");
    readings.file("code-quality", findings("- none"));
    readings.file(bad, findings(DEFECT));
    readings.file(good, findings("- none"));
    same(`a defect in ${bad}`, readings.turn("c0"), { step: "fix", gates: ["ui-ux"], waiting: [] });
    same("captures", /--only ([a-z,-]*)/.exec(readings.said("c0") ?? "")?.[1], "ui-ux");
  }

  const p = setup(["code-quality", "test-quality", "security"]);
  addSkip(p.work, "gate:security", "the person's word");
  p.cut("c0");
  recordJudgement(p.evidence, notRunRecord("test-quality", "no answer", "c0"));
  same("no defect yet", p.turn("c0"), null);
  p.file("code-quality", findings(DEFECT));
  same("skipped and not run", p.turn("c0"), { step: "fix", gates: ["code-quality"], waiting: [] });
  same("no captures", /--only ([a-z,-]*)/.exec(p.said("c0") ?? "")?.[1], "");
});

test(`${ITEM} AC-1: the words say no defect is open only when none is, with answers that land together or are cut short`, () => {
  const none = /no defect is open/;
  // The closing round: one reviewer finds a defect while the other's answer is cut short.
  const p = setup(["code-quality", "security"]);
  p.cut("c0");
  p.file("code-quality", findings(DEFECT));
  p.cut("c1");
  p.file("code-quality", findings("- none"));
  p.file("security", findings("- none"));
  p.cut("c2");
  same("closing round", none.test(p.said("c2") ?? ""), true);
  p.file("code-quality", findings(DEFECT));
  p.file("security", "cut short");
  same("due beside a defect", p.turn("c2"), { step: "review", gates: ["security"], waiting: [] });
  same("said beside a defect", none.test(p.said("c2") ?? ""), false);

  // A fix nobody has seen yet: the reviewer who found the defect answers, and is cut short.
  const q = setup(["code-quality"]);
  q.cut("c0");
  q.file("code-quality", findings(DEFECT));
  q.cut("c1");
  q.file("code-quality", "cut short");
  same("said of an unseen fix", none.test(q.said("c1") ?? ""), false);
});

test(`${ITEM} AC-1: the gate run, the status and the Stop hook say the step, with the commands to run`, async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0", lint: "exit 0" } }),
    "src/a.ts": "x",
  });
  const env = testEnv();
  const run = cliIo(root, env);
  const ctx = hookContext({ session_id: "s", cwd: root }, env);
  const work = createWork(ctx.paths, "x");
  work.route = "standard";
  work.phase = "build";
  addCriterion(work, "x");
  addSkip(work, "tdd:AC-1", "the row is about the reviews");
  saveWork(ctx.paths, work);
  const id = work.id;
  const file = (gate: string, text: string) =>
    write(root, `.crew/work/${id}/review/${gate}.findings.md`, text);
  const stop = () => {
    const at = loadWork(ctx.paths, id).work;
    if (at?.awaiting) throw new Error("the item waits");
    return String(onStop(hookContext({ session_id: "s", cwd: root }, env)).reason);
  };
  write(root, "src/a.ts", "1");
  const first = (await run("gate", "run", id)).out;
  expect(first).toContain(
    "Judgement gates to run: code-quality (standard route), test-quality (standard route); inputs in",
  );
  expect(first).not.toContain("Reviews now:");
  expect((await run("status", id)).out).not.toContain("Reviews now:");
  expect(stop()).toContain(`Run crew gate run ${id} and fix what fails`);

  file("code-quality", findings(DEFECT));
  file("test-quality", findings("- none"));
  const fix =
    /Reviews now: fix what code-quality found[^\n]*, then crew gate run \S+ --only ([a-z,-]+): the full test gate runs last/;
  const said = fix.exec((await run("status", id)).out);
  expect(said?.[1]?.split(",")).toContain("lint");
  expect(said?.[1]?.split(",")).not.toContain("test");
  const blocked = stop();
  expect(blocked).toMatch(fix);
  expect(blocked).not.toContain("and fix what fails");
  // The same code run again: the step stays the fix, and nobody is launched.
  const same = (await run("gate", "run", id, "--only", "lint")).out;
  expect(same).toMatch(fix);
  expect(same).not.toContain("Judgement gates to run");

  write(root, "src/a.ts", "2");
  expect((await run("status", id)).out).toMatch(
    /Reviews now: the code changed since the reviews: crew gate run \S+ --only [a-z,-]+: the full test gate runs last/,
  );
  const second = (await run("gate", "run", id, "--only", said?.[1] ?? "")).out;
  expect(second).toContain("Judgement gates to run: code-quality (standard route); inputs in");
  const only =
    "Reviews now: launch code-quality; test-quality found no defect and waits for the final code";
  expect(second).toContain(only);
  expect(stop()).toContain(only);

  file("code-quality", findings(ADVISORY));
  expect((await run("status", id)).out).toContain(
    "Reviews now: no defect is open: launch test-quality, who has not seen the final code",
  );
  file("test-quality", findings("- none"));
  expect((await run("status", id)).out).toContain(
    `Reviews now: every reviewer has seen the final code and no defect is open: launch the judge, record its ruling with crew judgement ${id} record --ruling .crew/work/${id}/review/ruling.json, then crew gate run ${id} --only test`,
  );
  const ruling = ["code-quality", "test-quality"].map((gate) => ({
    gate,
    verdict: "proven",
    findings: [],
  }));
  const source = join(tempDir(), "ruling.json");
  writeFileSync(source, JSON.stringify({ rulings: ruling }));
  const recorded = await run(
    "judgement",
    id,
    "record",
    "--ruling",
    filedRuling(env, root, id, source),
  );
  expect(recorded.err).toBe("");
  expect(recorded.out).toContain("Not proven: gate test not run on the current code");
  expect(recorded.out).toContain(
    `Reviews now: the reviews are done: the full test gate is left: crew gate run ${id} --only test`,
  );
  const last = (await run("gate", "run", id, "--only", "test")).out;
  expect(last).toContain(`Proven: ${id}`);
  expect(last).not.toContain("Reviews now:");
}, 60_000);

test(`${ITEM} AC-1: a defect the judge lowered calls nobody back alone after the next edit`, async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const env = testEnv();
  const run = cliIo(root, env);
  const ctx = hookContext({ session_id: "s", cwd: root }, env);
  const work = createWork(ctx.paths, "x");
  work.route = "standard";
  work.phase = "build";
  addCriterion(work, "x");
  addSkip(work, "tdd:AC-1", "the row is about the reviews");
  saveWork(ctx.paths, work);
  write(root, "src/a.ts", "1");
  await run("gate", "run", work.id);
  write(root, `.crew/work/${work.id}/review/code-quality.findings.md`, findings(DEFECT));
  write(root, `.crew/work/${work.id}/review/test-quality.findings.md`, findings(DEFECT));
  const source = join(tempDir(), "ruling.json");
  const lowered = [{ file: "src/a.ts", line: 1, text: "minor", severity: "advisory" }];
  writeFileSync(
    source,
    JSON.stringify({ rulings: [{ gate: "code-quality", verdict: "proven", findings: lowered }] }),
  );
  const ruling = filedRuling(env, root, work.id, source);
  expect((await run("judgement", work.id, "record", "--ruling", ruling)).err).toBe("");
  write(root, "src/a.ts", "2");
  expect((await run("gate", "run", work.id, "--only", "secrets")).out).toContain(
    "Reviews now: launch test-quality; code-quality found no defect and waits for the final code",
  );
}, 60_000);
