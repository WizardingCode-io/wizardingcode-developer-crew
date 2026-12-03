// Item 2026-12-02-006: the words of the people a research item reads (the researchers' definition,
// docs/specs/2026-11-15-researchers-team-design.md, line 36 and the open item at line 430; the user's
// decisions D-1 and D-2 of 2026-12-02). A research item of kind voice, market or news keeps its people's
// literal quotes and their links in its own folder: the knowledge base gets the claims and the origins
// (learn.ts), and the files that hold the quotes stay out of git through a .gitignore the engine writes
// and protects.

import { join, relative } from "node:path";
import { isGitRepo, trackedPaths } from "./fingerprint.ts";
import { readTextQuietly } from "./fs.ts";
import type { CrewPaths } from "./paths.ts";
import { writeProtectedText } from "./store.ts";
import type { ResearchKind } from "./types.ts";

/** The kinds whose rows read people: the user's voice, app-store reviews (market), Reddit, HN and X (news). */
export const PEOPLE_KINDS: readonly ResearchKind[] = ["voice", "market", "news"];

export const readsPeople = (kind: string | undefined): boolean =>
  kind !== undefined && (PEOPLE_KINDS as readonly string[]).includes(kind);

/** The item-relative files that hold a people-kind item's quotes; `review/research/inputs.json` holds none and stays. */
export const QUOTE_FILES: readonly string[] = [
  "answer.md",
  "evidence-map.json",
  "conclave/researcher*",
  "review/research/ledger.md",
  // A collect's answers (item 2026-12-03-001): HN, forums and reviews carry people's words.
  "research/collected/",
];

export const QUOTE_GITIGNORE = [
  "# Written by crew: a people-kind research item's quotes stay out of git.",
  ...QUOTE_FILES,
  "",
].join("\n");

/** Writes the item folder's .gitignore through the engine, when it is missing or differs. */
export function keepQuotesOutOfGit(paths: CrewPaths, itemDir: string): void {
  const file = join(itemDir, ".gitignore");
  if (readTextQuietly(file) === QUOTE_GITIGNORE) return;
  writeProtectedText(paths, file, QUOTE_GITIGNORE);
}

export type QuotesInGit =
  | { state: "no-git" }
  | { state: "unreadable" }
  | { state: "tracked"; files: string[] }
  | { state: "ignored" };

/** What git does with the item's quote files: no repository, unreadable, tracking some, or ignoring them all. */
export function quotesInGit(
  root: string,
  itemDir: string,
  read: (root: string, pathspec: string[]) => Set<string> | null = trackedPaths,
): QuotesInGit {
  if (!isGitRepo(root)) return { state: "no-git" };
  const rel = relative(root, itemDir).replace(/\\/g, "/");
  const listed = read(
    root,
    QUOTE_FILES.map((f) => `${rel}/${f}`),
  );
  if (listed === null) return { state: "unreadable" };
  const files = [...listed]
    .map((p) => {
      const at = p.indexOf(`${rel}/`);
      return at === -1 ? p : p.slice(at + rel.length + 1);
    })
    .sort();
  return files.length ? { state: "tracked", files } : { state: "ignored" };
}

/** The state's words in `crew learn`'s held-back line. */
export function quotesInGitText(state: QuotesInGit): string {
  if (state.state === "no-git") return "not a git repository";
  if (state.state === "unreadable") return "git could not be read";
  if (state.state === "tracked") return `tracked by git: ${state.files.join(", ")}`;
  return "ignored by git";
}
