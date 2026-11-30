// Item 2026-11-30-007: the QA definition's open point on superpowers, answered in the crew skill's rules.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPO = join(import.meta.dir, "..", "..", "..");
const SENTENCE =
  "Where another plugin's skill of method, superpowers' among them, speaks of a step the crew's method holds (understanding the request, planning, the test first, review, finishing), the crew skill and its commands win: such a skill may inform the work, never stand in for a crew command, phase or file, and its own artefacts (a brainstorm's design file, a plan file) are not written inside a crew item.";

test("2026-11-30-007 AC-4: rules.md states the method precedence after its numbered rules, and the QA definition answers its open point", () => {
  const rules = readFileSync(
    join(REPO, "plugins", "core", "skills", "crew", "references", "rules.md"),
    "utf8",
  );
  const heading = "## Another plugin's skills of method";
  const at = rules.indexOf(heading);
  expect(at).toBeGreaterThan(rules.indexOf("20. **Deploy is a person's decision**"));
  const section = rules.slice(at);
  expect(section).toContain(SENTENCE);
  expect(section).toContain("done is the engine's word");
  const qa = readFileSync(join(REPO, "docs", "specs", "2026-11-15-qa-team-design.md"), "utf8");
  expect(qa).not.toContain(
    "Which text wins where one of them and the crew's skill speak of the same step",
  );
  expect(qa).toContain("answered by item 2026-11-30-007");
  expect(qa).toContain("the crew skill and its commands win");
});
