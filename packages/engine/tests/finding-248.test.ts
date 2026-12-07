// Item 2026-12-07-002: finding 248 reads closed, naming the release row's instrument and what an
// occurrence will now say.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("2026-12-07-002 AC-2: finding 248 reads closed by this item, naming the instrument and what an occurrence will now say", () => {
  const text = readFileSync(
    join(import.meta.dir, "..", "..", "..", "docs", "real-use", "findings.md"),
    "utf8",
  );
  const start = text.indexOf("### 248.");
  const finding = text.slice(start, text.indexOf("\n### ", start + 1));
  expect(finding).toContain("- Outcome: closed by item `2026-12-07-002`");
  expect(finding).toContain("ps gave no answer for");
});
