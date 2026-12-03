// Item 2026-12-03-003: the user's decision of 2026-12-03 on where an install line's key is held
// (inventory item 8), recorded as an amendment of ADR 0025. No hold is lifted; the amendment says
// what is decided, what is not, and which earlier sentences it changes.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ADR = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "docs",
  "adr",
  "0025-the-session-installs-a-row-at-the-persons-yes.md",
);
const HEADING = "## Amendment of 2026-12-03 (item 2026-12-03-003)";
const PHRASES = [
  "the user's decision",
  "answered by the user on 2026-12-03",
  "~/.claude/settings.json",
  "the shell",
  "never asks for, reads, prints or writes the value",
  "outside the conversation",
  "no hook enforces",
  "every publisher's code",
  "no secret",
  "point 6",
  "point 8",
  "2026-11-26-001",
  "2026-11-26-005",
  "the definitions' text is not edited",
  "tavily",
  "docs/specs/2026-11-14-backend-team-stacks-design.md",
  "docs/specs/2026-11-15-architects-team-design.md",
  "docs/specs/2026-11-15-devops-team-design.md",
  "docs/specs/2026-11-15-etl-team-design.md",
  "docs/specs/2026-11-15-qa-team-design.md",
  "docs/specs/2026-11-15-researchers-team-design.md",
  "docs/specs/2026-11-15-security-team-design.md",
  "docs/specs/2026-11-16-agentic-os-team-design.md",
  "no hold is lifted",
  "https://code.claude.com/docs/en/mcp",
  "https://code.claude.com/docs/en/env-vars",
  "read on 2026-12-03",
  "scratch home",
];

test("2026-12-03-003 AC-6: ADR 0025's amendment of 2026-12-03 records the user's decision on where a credential is held", () => {
  const text = readFileSync(ADR, "utf8");
  const start = text.indexOf(HEADING);
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = text.slice(start + HEADING.length);
  const next = rest.search(/^## /m);
  const slice = (next === -1 ? rest : rest.slice(0, next)).toLowerCase();
  expect(slice.trim().length).toBeGreaterThan(0);
  for (const phrase of PHRASES) expect(slice, phrase).toContain(phrase.toLowerCase());
});
