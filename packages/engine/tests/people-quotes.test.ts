// Item 2026-12-02-006: the words of the people a research item reads (the researchers' definition,
// line 36 and the open item at 430; the user's decisions D-1 and D-2 of 2026-12-02). A research item
// of kind voice, market or news keeps every literal quote out of its knowledge-base entry and its
// quote-bearing files out of git.

import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import { onPreToolUse } from "../src/hooks/pre-tool-use.ts";
import {
  keepQuotesOutOfGit,
  QUOTE_GITIGNORE,
  quotesInGit,
  quotesInGitText,
} from "../src/people-quotes.ts";
import { findQuote, withoutQuotes } from "../src/research.ts";
import { git, hookContext, makeRepo, repoPaths, tempDir, testEnv, write } from "./helpers.ts";

const M1 = "[M1]";
const one = (text: string, quote: string) => withoutQuotes(text, [{ quote, mark: M1 }]);

test("2026-12-02-006 AC-9: withoutQuotes replaces a quote as verify folds it, ignoring case, at word boundaries, longest first", () => {
  const cases: [string, string, string, number][] = [
    ["They said checkout froze twice today", "checkout froze twice", "They said [M1] today", 1],
    ["They said “checkout froze twice”", "checkout froze twice", "They said “[M1]”", 1],
    ["it froze – twice", "froze - twice", "it [M1]", 1],
    ["Checkout froze twice, again", "checkout froze twice", "[M1], again", 1],
    ["checkout froze twice and checkout froze twice", "checkout froze twice", "[M1] and [M1]", 2],
    ["a  checkout\nfroze   twice b", "checkout froze twice", "a  [M1] b", 1],
  ];
  for (const [text, quote, want, count] of cases) {
    const got = one(text, quote);
    expect([text, got]).toEqual([text, { text: want, count }]);
    expect(findQuote(quote, got.text)).toBeNull();
  }
  // Two facts' quotes in one text: two marks.
  expect(
    withoutQuotes("users said checkout froze twice and it was slow and unusable", [
      { quote: "checkout froze twice", mark: "[F-1]" },
      { quote: "slow and unusable", mark: "[F-2]" },
    ]),
  ).toEqual({ text: "users said [F-1] and it was [F-2]", count: 2 });
  // Nested: the longer quote is replaced whole, and nothing of it is left.
  expect(
    withoutQuotes("checkout froze twice", [
      { quote: "froze twice", mark: "[S]" },
      { quote: "checkout froze twice", mark: "[L]" },
    ]),
  ).toEqual({ text: "[L]", count: 1 });
  // A word boundary: no match inside a longer word.
  expect(one("slow downtime today", "slow down")).toEqual({
    text: "slow downtime today",
    count: 0,
  });
  // A one-word quote is not masked: it would mask the claim's own words.
  expect(one("it was slow", "slow")).toEqual({ text: "it was slow", count: 0 });
  // No match, and an empty quote.
  expect(one("nothing here", "checkout froze twice")).toEqual({ text: "nothing here", count: 0 });
  expect(one("nothing here", "  ")).toEqual({ text: "nothing here", count: 0 });
});

test("2026-12-02-006 AC-10: quotesInGit reads git's state: not a repository, ignored, tracked, unreadable", () => {
  const plain = tempDir("crew-no-git-");
  expect(quotesInGit(plain, join(plain, ".crew", "work", "w1"))).toEqual({ state: "no-git" });
  const root = makeRepo({ "src/a.ts": "x" });
  const itemDir = join(root, ".crew", "work", "w1");
  // Tracked: answer.md committed before the .gitignore was written.
  write(root, ".crew/work/w1/answer.md", "# Answer\n");
  git(root, "add", ".crew/work/w1/answer.md");
  git(root, "commit", "-q", "-m", "answer");
  keepQuotesOutOfGit(repoPaths(root, testEnv()), itemDir);
  expect(quotesInGit(root, itemDir)).toEqual({ state: "tracked", files: ["answer.md"] });
  // Ignored: a second item, its files written after the .gitignore.
  const second = join(root, ".crew", "work", "w2");
  keepQuotesOutOfGit(repoPaths(root, testEnv()), second);
  write(root, ".crew/work/w2/answer.md", "# Answer\n");
  write(root, ".crew/work/w2/conclave/researcher.md", "# Research\n");
  expect(quotesInGit(root, second)).toEqual({ state: "ignored" });
  // Unreadable: git could not be read.
  expect(quotesInGit(root, second, () => null)).toEqual({ state: "unreadable" });
});

function cli(root: string) {
  const env = testEnv();
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
    stdin: async () => "",
    env,
    cwd: root,
  };
  return {
    env,
    run: async (...argv: string[]) => {
      out.length = 0;
      err.length = 0;
      const code = await main(argv, io);
      return { code, out: out.join(""), err: err.join("") };
    },
  };
}

const RESEARCH_ANSWERS = JSON.stringify({
  work_type: "research",
  is_vague: 0.1,
  scope: 0,
  touches_auth: 0,
  touches_payments: 0,
  touches_personal_data: 0,
  touches_data_migration: 0,
  touches_infra: 0,
  touches_public_api: 0,
});

async function planned(kind: string) {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const c = cli(root);
  const started = await c.run(
    "start",
    "Which reviews say checkout froze twice?",
    "--answers",
    RESEARCH_ANSWERS,
    "--json",
  );
  const id = (JSON.parse(started.out) as { id: string }).id;
  expect((await c.run("phase", id, "next")).code).toBe(0);
  const plan = await c.run("research", id, "plan", "--kind", kind);
  expect(plan.code, plan.err).toBe(0);
  return { root, c, id, dir: join(root, ".crew", "work", id) };
}

test("2026-12-02-006 AC-11: the plan writes the item's .gitignore, git lists none of the quote files, and a people kind cannot be planned away", async () => {
  const { root, c, id, dir } = await planned("market");
  expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe(QUOTE_GITIGNORE);
  expect(QUOTE_GITIGNORE.split("\n").slice(1)).toEqual([
    "answer.md",
    "evidence-map.json",
    "conclave/researcher*",
    "review/research/ledger.md",
    "research/collected/",
    "",
  ]);
  for (const f of ["answer.md", "evidence-map.json", "conclave/researcher.md"])
    write(root, `.crew/work/${id}/${f}`, "x");
  const status = git(root, "status", "--porcelain", "--untracked-files=all");
  for (const f of ["answer.md", "evidence-map.json", "conclave/researcher.md"])
    expect([f, status.includes(`${id}/${f}`)]).toEqual([f, false]);
  const away = await c.run("research", id, "plan", "--kind", "documentation");
  expect(away.code).toBe(1);
  expect(away.err).toContain(
    "the research plan's kind market reads people and cannot change to documentation",
  );
  // Another kind writes no .gitignore.
  const doc = await planned("documentation");
  expect(() => readFileSync(join(doc.dir, ".gitignore"), "utf8")).toThrow();
});

test("2026-12-02-006 AC-11: the hook denies a session's write or removal of the item's .gitignore, and a find outside .crew passes", async () => {
  const { root, id } = await planned("voice");
  const ctx = hookContext({ session_id: "s", cwd: root }, testEnv());
  const decision = (payload: Record<string, unknown>) =>
    (onPreToolUse(ctx, payload) as { hookSpecificOutput?: { permissionDecision?: string } })
      .hookSpecificOutput?.permissionDecision ?? "none";
  const file = join(root, ".crew", "work", id, ".gitignore");
  expect(decision({ tool_name: "Write", tool_input: { file_path: file, content: "x" } })).toBe(
    "deny",
  );
  expect(
    decision({ tool_name: "Bash", tool_input: { command: `rm .crew/work/${id}/.gitignore` } }),
  ).toBe("deny");
  expect(
    decision({ tool_name: "Bash", tool_input: { command: "find src -name .gitignore -delete" } }),
  ).toBe("none");
  expect(
    decision({ tool_name: "Bash", tool_input: { command: "find .crew -name .gitignore -delete" } }),
  ).toBe("deny");
});

test("2026-12-02-008 AC-5: the held-back line's words for each git state", () => {
  expect(quotesInGitText({ state: "no-git" })).toBe("not a git repository");
  expect(quotesInGitText({ state: "tracked", files: ["answer.md"] })).toBe(
    "tracked by git: answer.md",
  );
  expect(quotesInGitText({ state: "unreadable" })).toBe("git could not be read");
  expect(quotesInGitText({ state: "ignored" })).toBe("ignored by git");
});
