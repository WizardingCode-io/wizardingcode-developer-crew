import type { Criterion, CriterionTerms, Evidence, WorkItem } from "./types.ts";
import { fileHash } from "./validation.ts";

const TERM_FLAGS = ["requires", "ensures", "never", "check"];

/** The terms the flags give, null when they give none, or why they are no contract. */
export function readTerms(
  flags: Record<string, unknown>,
  kind: Criterion["kind"],
  multi: Record<string, string[]>,
): CriterionTerms | null | { refused: string } {
  // One text per term: the last of two would be saved alone, and the person asked for less.
  const twice = [...TERM_FLAGS, "reason"].find((f) => (multi[f]?.length ?? 0) > 1);
  if (twice)
    return { refused: `--${twice} is given more than once: put everything it says in one text` };
  const text = (name: string): string =>
    typeof flags[name] === "string" ? (flags[name] as string).trim() : "";
  const named = TERM_FLAGS.filter((f) => flags[f] !== undefined);
  if (flags.reason !== undefined && text("check") !== "examples")
    return { refused: "--reason goes with --check examples" };
  if (!named.length) return null;
  const blank = named.find((name) => !text(name));
  const [requires, ensures, never] = [text("requires"), text("ensures"), text("never")];
  if (kind !== "behavior")
    return { refused: `a contract is for a behavior criterion, not ${kind}: no test breaks it` };
  if (!ensures && !never) return { refused: "a contract needs --ensures or --never" };
  if (blank) return { refused: `--${blank} needs its text` };
  const check = flags.check === undefined ? "generated" : text("check");
  if (check !== "generated" && check !== "examples")
    return { refused: "--check is generated or examples" };
  const reason = text("reason");
  if (check === "examples" && !reason)
    return { refused: "--check examples needs --reason: why no generated cases" };
  return {
    ...(requires ? { requires } : {}),
    ...(ensures ? { ensures } : {}),
    ...(never ? { never } : {}),
    check,
    ...(check === "examples" ? { reason } : {}),
  };
}

/** The contracts in force: a superseded one is read through its replacement. */
export function contractsOf(work: Pick<WorkItem, "criteria">): Criterion[] {
  return work.criteria.filter((c) => c.terms && !c.supersededBy);
}

/** What an approval of the contracts covers: each one's id, text and terms. */
export function contractsHash(work: Pick<WorkItem, "criteria">): string {
  return fileHash(JSON.stringify(contractsOf(work).map((c) => [c.id, c.text, c.terms])));
}

/** Whether the contracts wait for a person: the newest approval does not cover the set as it is. */
export function contractsPending(work: Pick<WorkItem, "criteria" | "approvals">): boolean {
  const newest = [...(work.approvals ?? [])].reverse().find((a) => a.what === "contracts");
  // A set emptied after an approval is weaker than what was approved, so it is asked too.
  return newest ? newest.hash !== contractsHash(work) : contractsOf(work).length > 0;
}

/** Why the contracts keep the item from being proven; nothing for an item that never held one. */
export function contractsUnproven(
  work: WorkItem,
  evidence: Evidence,
  fingerprint: string,
  /** Whether a person skipped a criterion's test-first record: with no test there is nothing to try. */
  skipped: (id: string) => boolean = () => false,
): string[] {
  const reasons: string[] = [];
  if (contractsPending(work))
    reasons.push(`contracts not approved: the person approves them (${approveLine(work.id)})`);
  for (const criterion of contractsOf(work).filter((c) => !skipped(c.id))) {
    const again = `crew contract ${work.id} break ${criterion.id}`;
    const say = (why: string): void => void reasons.push(`contract ${criterion.id}: ${why}`);
    const run = evidence.contracts?.find((r) => r.criterion === criterion.id);
    if (!run) say(`its test was not tried on broken code (${again})`);
    else if (run.fingerprint !== fingerprint)
      say(`its test was tried on earlier broken code (${again})`);
    else if (run.status === "not-run") say(`the break run did not judge: ${run.reason}`);
    else {
      const open = run.changes.filter((c) => c.outcome === "survived" && !c.reason);
      const caught = run.changes.filter((c) => c.outcome === "caught");
      if (open.length)
        say(
          `the test did not notice ${open.map((c) => `${c.id} (${c.file}:${c.line})`).join(", ")}: strengthen the test, or crew contract ${work.id} explain ${criterion.id} M-n --reason "<why it changes no behaviour>"`,
        );
      if (!caught.length)
        say(
          run.changes.some((c) => c.outcome === "unnamed")
            ? `no failure named its input: print "${inputTag(work.id, criterion.id)} <the input>" on a line of its own when a case fails`
            : "no change was caught, so the test proves nothing",
        );
    }
  }
  return reasons;
}

/**
 * What a contract's test prints before the input that failed: the item's number and the
 * criterion's, since `AC-n` starts again in every item and a test file outlives the item.
 */
export const inputTag = (workId: string, criterionId: string): string =>
  `${/^\d{4}-\d{2}-\d{2}-\d+/.exec(workId)?.[0] ?? workId} ${criterionId} counterexample:`;

/** The command that records the person's yes. */
export const approveLine = (id: string): string => `crew approve ${id} contracts`;

/** The report's section on the contracts: the terms, then what each broken line did to the test. */
export function contractLines(work: WorkItem, evidence: Evidence): string[] {
  const contracts = contractsOf(work);
  if (!contracts.length) return [];
  const lines = ["## Contracts", ""];
  for (const { id, terms } of contracts) {
    if (!terms) continue;
    const run = evidence.contracts?.find((r) => r.criterion === id);
    lines.push(`- ${id}`);
    for (const name of ["requires", "ensures", "never"] as const)
      if (terms[name]) lines.push(`  - ${name}: ${terms[name]}`);
    lines.push(`  - check: ${terms.check}${terms.reason ? ` (${terms.reason})` : ""}`);
    if (!run) lines.push("  - broken code: not tried");
    else {
      const scope = run.scope ? `, scope ${run.scope.join(", ")}` : "";
      const caught = run.changes.filter((c) => c.outcome === "caught").length;
      lines.push(
        run.status === "not-run"
          ? `  - broken code: not run (${run.reason})${scope}`
          : `  - broken code: ${caught} of ${run.changes.length} changes caught${scope}`,
      );
      for (const c of run.changes)
        lines.push(
          `    - ${c.id} ${c.file}:${c.line} ${c.outcome}: \`${c.before}\` as \`${c.after}\`${c.counterexample ? `; counterexample: ${c.counterexample}` : ""}${c.reason ? `; the agent's reason: ${c.reason}` : ""}`,
        );
    }
  }
  return lines;
}
