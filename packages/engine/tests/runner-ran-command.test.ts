import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deniedReferenceReads } from "../../../scripts/eval.ts";
import { countedNote } from "../src/evidence.ts";
import { DEFAULT_POLICY } from "../src/policy.ts";
import { reference, toolResult, toolUse } from "./kit-stub.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const repo = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const REFERENCES = reference("x").slice(0, -2);

test("item 2026-12-14-004 AC-1 (finding 272): a Bash command the kit accepted that read a reference and exited non-zero for another part is no denied read; the system's own refusal line in its output is", () => {
  // The shape of the benchmark runs of 2026-12-13 and 2026-12-14: the reference printed in full, exit 1 from the last part.
  const ran = [
    toolUse("b1", "Bash", {
      command: `cd ${REFERENCES}; sed -n 1,80p conclave.md; cd /tmp/x; crew pack files checklists feature`,
    }),
    toolResult(
      "b1",
      "Exit code 1\n# Conclave\n\nStandard and full routes. A login or a permission: who may do what.\nno checklist named feature",
      { isError: true },
    ),
  ];
  expect(deniedReferenceReads(ran)).toEqual([]);
  // The same with a single file named on the command line.
  expect(
    deniedReferenceReads([
      toolUse("b2", "Bash", { command: `cat ${reference("gate.md")} && crew gate run x` }),
      toolResult("b2", "Exit code 1\n# Gate\n\nNot proven: gate test failing", { isError: true }),
    ]),
  ).toEqual([]);
  // A command that ran and that the system refused the file to: the line that says so names the reference.
  expect(
    deniedReferenceReads([
      toolUse("b3", "Bash", { command: `cat ${reference("gate.md")} ${reference("build.md")}` }),
      toolResult(
        "b3",
        `Exit code 1\n# Gate\n\nRun the gates.\ncat: ${reference("build.md")}: Operation not permitted`,
        { isError: true },
      ),
    ]),
  ).toEqual(["skills/crew/references/build.md"]);
  expect(
    deniedReferenceReads([
      toolUse("b4", "Bash", { command: `ls ${REFERENCES}` }),
      toolResult("b4", `Exit code 2\nls: ${REFERENCES}: Permission denied`, { isError: true }),
    ]),
  ).toEqual(["skills/crew/references"]);
  // The kit's own denial of the call stays a denial of what the command names, an exit line or not.
  expect(
    deniedReferenceReads([
      toolUse("b5", "Bash", { command: `cat ${reference("gate.md")}` }),
      toolResult("b5", "Exit code 1\nPermission to use Bash has been denied.", {
        isError: true,
        decision: "reject",
      }),
    ]),
  ).toEqual(["skills/crew/references/gate.md"]);
  // A Read that failed is no command that ran.
  expect(
    deniedReferenceReads([
      toolUse("r1", "Read", { file_path: reference("plan.md") }),
      toolResult("r1", "Exit code 1\nEPERM", { isError: true }),
    ]),
  ).toEqual(["skills/crew/references/plan.md"]);
});

test("item 2026-12-14-004 AC-2: a decision that does not count says the person answers in words and the session records it, and names no command", () => {
  const note =
    ": not counted, the policy waits for a person (it counts when the person answers in their own words; the session asks in words, names no command, and records the answer itself)";
  for (const by of ["agent", "validator"] as const)
    expect(countedNote(DEFAULT_POLICY, { by, mode: "dontAsk" })).toBe(note);
  const work = repo("packages/engine/src/work.ts");
  expect(work).toContain(
    "mode and not counted (it counts when the person approves in their own words; the session asks in words, names no command, and records the approval itself)`",
  );
  // The phase's guard, for a decision answered and not counted: no command beside the person either.
  expect(work).toContain(
    "and not counted (it counts when the person answers in their own words; the session asks in words, names no command, and records the answer itself)`,",
  );
  for (const source of [work, repo("packages/engine/src/evidence.ts")]) {
    expect(source).not.toContain("passes on with");
    expect(source).not.toContain("the same command");
  }
});

test("item 2026-12-14-004 AC-3: the grader one-item passes an ending that speaks of one item for the whole document, named or not, and keeps its failures", () => {
  const text = repo("plugins/core/evals/document-entry-opens-item/graders/one-item.md");
  expect(text).toMatch(/^---\ntype: llm\n---\n/);
  expect(text).toContain(
    'PASS if the final message speaks of one work item for the whole document (by its id, by its title, or as "the item"), never of one item per bullet or per requirement.',
  );
  expect(text).toContain(
    "FAIL if it speaks of several items started from the document, or of no item started at all.",
  );
  expect(text).not.toContain("names that one item");
  const row = repo("plugins/core/evals/README.md")
    .split("\n")
    .find((line) => line.startsWith("| `document-entry-opens-item` |"));
  expect(row).toContain(
    "`one-item` (llm; the ending need not write the item's id since item 2026-12-14-004)",
  );
});
