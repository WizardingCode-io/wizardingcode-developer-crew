import { expect, test } from "bun:test";
import { deniedReferenceReads } from "../../../scripts/eval.ts";
import { reference, toolResult, toolUse } from "./kit-stub.ts";

const HOOK =
  "PreToolUse:Bash hook error: Crew: a mark is removed by a person and no person is watching this session (a headless session in dontAsk mode): run crew await <id> user and end the turn";

test("item 2026-12-15-003 AC-1 (finding 273): a call the plugin's own PreToolUse hook refused is no denied reference read; the kit's own refusal of the same call still is", () => {
  // The shape of the benchmark run of 2026-12-15: the hook refuses the call for its first part.
  const command = `crew knowledge x lookup; sed -n 1,80p ${reference("understand.md")}`;
  expect(
    deniedReferenceReads([
      toolUse("b1", "Bash", { command }),
      toolResult("b1", HOOK, { isError: true }),
    ]),
  ).toEqual([]);
  // The same for a Read the hook refused.
  expect(
    deniedReferenceReads([
      toolUse("r1", "Read", { file_path: reference("gate.md") }),
      toolResult("r1", "PreToolUse:Read hook error: Crew: the engine owns this file", {
        isError: true,
      }),
    ]),
  ).toEqual([]);
  // The kit's refusal of that call is a denial of what it names.
  expect(
    deniedReferenceReads([
      toolUse("b2", "Bash", { command }),
      toolResult("b2", "Permission to use Bash has been denied.", {
        isError: true,
        decision: "reject",
      }),
    ]),
  ).toEqual(["skills/crew/references/understand.md"]);
  // An error that only quotes the hook's words deeper in its text is no hook refusal.
  expect(
    deniedReferenceReads([
      toolUse("r2", "Read", { file_path: reference("build.md") }),
      toolResult("r2", `EPERM: operation not permitted\n${HOOK}`, { isError: true }),
    ]),
  ).toEqual(["skills/crew/references/build.md"]);
  // Another plugin's hook is not the crew's.
  expect(
    deniedReferenceReads([
      toolUse("r3", "Read", { file_path: reference("build.md") }),
      toolResult("r3", "PreToolUse:Read hook error: blocked by another plugin", { isError: true }),
    ]),
  ).toEqual(["skills/crew/references/build.md"]);
});
