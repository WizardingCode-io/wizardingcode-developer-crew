import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** A repository file's text by its path from the repository's root. */
const repoFile = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8");

test("2026-12-12-008 AC-1: mail.md says, before the send command, that a fact another project owns is asked of it by mail, that the owner's answer is the contract and that its checkout is read to form the question, never to decide", () => {
  const mail = repoFile("plugins/core/skills/crew/references/mail.md");
  const start = mail.indexOf("\n## Sending\n");
  const sending = mail.slice(start, mail.indexOf("\n## ", start + 1));
  const rule = sending.indexOf(
    "A fact another project of the workspace owns (a field it takes, a value it allows, a contract it serves) is asked of that project by mail, and the owner's answer is the contract.",
  );
  expect(start).toBeGreaterThan(0);
  expect(rule).toBeGreaterThan(0);
  expect(rule).toBeLessThan(sending.indexOf("`crew mail send --to <project>"));
  expect(sending).toContain("it may be read to form the question, never to decide");
});

test("2026-12-12-008 AC-2: finding 270 is on record once, with the four runs, the cause, the user's decision and an outcome that does not read open and names its item", () => {
  const text = repoFile("docs/real-use/findings.md");
  const sections = text.split(/\n(?=### \d+\. )/).filter((s) => s.startsWith("### 270. "));
  expect(sections).toHaveLength(1);
  const [section = ""] = sections;
  for (const words of [
    "three runs of four",
    "`peer/b/src/customers.mjs`",
    "no `sent M-` line",
    "The cause:",
    "option A",
    "docs/evals/2026-12-12-mail-end-to-end-results.md",
    "one sample",
  ])
    expect(section, words).toContain(words);
  const outcome = /\n- Outcome:(.*)/.exec(section)?.[1] ?? "";
  const last = (outcome.split(";").at(-1) ?? "").trim();
  expect(outcome).toContain("item `2026-12-12-008`");
  expect(last.length).toBeGreaterThan(0);
  expect(/^(?:open|deferred|waits|measured)\b/i.test(last) || /\bOpen\.$/.test(last)).toBe(false);
});
