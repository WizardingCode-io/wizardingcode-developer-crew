import { type PlannedGate, runMatches } from "./evidence.ts";
import { filedOutcomes, judgementRows, readReviewInputs, reviewDir } from "./judgement.ts";
import type { CrewPaths } from "./paths.ts";
import type { Evidence, JudgementGateName, PlannedJudgement, Policy, WorkItem } from "./types.ts";
import { lineSkip } from "./work.ts";

/**
 * The next step of an item's reviews once a round found a defect (ADR 0041): `cut` the new code
 * for review, `review` it, `fix` what was found, have the `judge` rule, or run the full `tests`.
 */
export interface ReviewTurn {
  step: "cut" | "review" | "fix" | "judge" | "tests";
  /** Who the step is about: the reviewers to launch, those with a defect open, the gates to rule. */
  gates: JudgementGateName[];
  /** The reviewers held back until no defect is open: their last review found none. */
  waiting: JudgementGateName[];
}

/** Whether a planned test run is missing on this code, and the person did not skip the gate. */
function testsLeft(
  work: WorkItem,
  evidence: Evidence,
  expected: readonly PlannedGate[],
  code: string,
  policy: Policy,
): boolean {
  return expected.some(
    (line) =>
      line.gate === "test" &&
      !lineSkip(work, line, policy) &&
      !evidence.runs.some((run) => runMatches(run, line) && run.fingerprint === code),
  );
}

/**
 * Who reviews now. It says an order and decides no verdict: the item is proven by every ruling and
 * the full test gate on the final code, whatever this answers. Null while no review found a defect,
 * once a fix left no review planned, and when nothing is left.
 */
export function reviewTurn(...of: Parameters<typeof readTurn>): ReviewTurn | null {
  return readTurn(...of)?.turn ?? null;
}

/** The step, and whether no defect is open: none filed on this code, none waiting for its fix to be seen. */
function readTurn(
  paths: CrewPaths,
  work: WorkItem,
  evidence: Evidence,
  planned: readonly PlannedJudgement[],
  expected: readonly PlannedGate[],
  code: string,
  policy: Policy,
): { turn: ReviewTurn; noneOpen: boolean } | null {
  const inputs = readReviewInputs(paths, work.id);
  if (!inputs || !planned.length) return null;
  const filed = filedOutcomes(reviewDir(paths, work.id));
  const against = (evidence.judgement ?? []).some(
    (ruling) => ruling.verdict === "not-proven" && ruling.fingerprint === inputs.fingerprint,
  );
  if (!inputs.defectFound && !against && !Object.values(filed).includes("defect")) return null;
  if (inputs.fingerprint !== code)
    return { turn: { step: "cut", gates: [], waiting: [] }, noneOpen: false };
  const open: JudgementGateName[] = [];
  const unseen: JudgementGateName[] = [];
  const unruled: JudgementGateName[] = [];
  for (const { gate, status } of judgementRows(work, evidence, planned, code, policy)) {
    if (status === "proven" || status === "skipped" || status === "not-run") continue;
    if (status === "not-proven" || filed[gate] === "defect") open.push(gate);
    else if (filed[gate] === "clean") unruled.push(gate);
    else unseen.push(gate);
  }
  // Only a last review with no defect lets a reviewer wait: one whose answer cannot be read counts as open.
  const due = unseen.filter((gate) => inputs.earlier?.[gate] !== "clean" || filed[gate]);
  const noneOpen = !open.length && due.every((gate) => inputs.earlier?.[gate] === "clean");
  const step = (
    name: ReviewTurn["step"],
    gates: JudgementGateName[],
    waiting = [] as typeof gates,
  ) => ({
    turn: { step: name, gates, waiting },
    noneOpen,
  });
  if (due.length)
    return step(
      "review",
      due,
      unseen.filter((gate) => !due.includes(gate)),
    );
  if (open.length) return step("fix", open, unseen);
  if (unseen.length) return step("review", unseen);
  if (unruled.length) return step("judge", unruled);
  return testsLeft(work, evidence, expected, code, policy) ? step("tests", []) : null;
}

/** The step in words, with the command it asks for; null where `reviewTurn` has none. */
export function reviewsNow(...of: Parameters<typeof reviewTurn>): string | null {
  const read = readTurn(...of);
  if (!read) return null;
  const { turn, noneOpen } = read;
  const [, work, evidence, planned, expected, code, policy] = of;
  const run = `crew gate run ${work.id} --only`;
  // Every planned gate but the full tests; ui-ux by name, since its captures are taken only then.
  const quick = [
    ...new Set(expected.map((e) => e.gate).filter((gate) => gate !== "test")),
    ...(planned.some((p) => p.gate === "ui-ux") ? ["ui-ux"] : []),
  ].join(",");
  const gates = turn.gates.join(", ");
  const text = () => {
    switch (turn.step) {
      case "cut":
        return `the code changed since the reviews: ${run} ${quick}: the full test gate runs last`;
      case "fix":
        return `fix what ${gates} found (a finding you dispute is the judge's to rule), then ${run} ${quick}: the full test gate runs last`;
      case "judge":
        return `every reviewer has seen the final code and no defect is open: launch the judge, record its ruling with crew judgement ${work.id} record --ruling .crew/work/${work.id}/review/ruling.json${testsLeft(work, evidence, expected, code, policy) ? `, then ${run} test` : ""}`;
      case "tests":
        return `the reviews are done: the full test gate is left: ${run} test`;
      case "review": {
        if (turn.waiting.length)
          return `launch ${gates}; ${turn.waiting.join(", ")} found no defect and ${turn.waiting.length === 1 ? "waits" : "wait"} for the final code`;
        return noneOpen
          ? `no defect is open: launch ${gates}, who ${turn.gates.length === 1 ? "has" : "have"} not seen the final code`
          : `launch ${gates}`;
      }
    }
  };
  return `Reviews now: ${text()}`;
}
