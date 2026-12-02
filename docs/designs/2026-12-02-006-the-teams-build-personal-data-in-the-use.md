# Spec: the words of the people a research item reads (voice, market, news)

## Problem

The researchers' team definition (`docs/specs/2026-11-15-researchers-team-design.md`) says of reviews and comments read as research: "Public content only, and no personal data is stored" (line 36). Its open item at line 430 asks what that means for a literal quote that carries its author's link. It asks this for the claims ledger, the knowledge base and the memory.

Today a research item's entry in the knowledge base, written by `researchDraft` in `packages/engine/src/learn.ts:216`, holds three things:
- the answer's bullets, which the session writes and which may quote a review word for word;
- the question;
- each cited source as `origin + pathname`.

The item folder `.crew/work/<id>/` holds the full quotes and links in five files:
- `answer.md`;
- `evidence-map.json`;
- `conclave/researcher.md`;
- `conclave/researcher.verification.json`;
- `review/research/ledger.md`.

Under the default `policy.artifacts: "commit"` that folder is committed. `ensureCrewDir` in `packages/engine/src/state.ts:321` ignores it only under `"local"`, and `packages/engine/src/policy.ts:110` sets the default. This came from the brainstorm's six reviewers, summed up in `concepts_brief.md`.

The user decided on 2026-12-02, in two answers recorded as D-1 and D-2 in `conclave.md`:
- D-1: the full quote and link stay in the item folder, where verify needs them. The knowledge base and the memory keep the claim and the host.
- D-2: in such an item the engine keeps the quote-bearing files out of git. The rest of the item is committed as before.

## Goals and Non-Goals

In plain words: when the crew researches what people say (reviews, forum threads, app-store comments), their words and the links to their pages stay on the machine that ran the research. They do not enter the crew's long-lived store of what it learned (the knowledge base). The five files that hold them stay out of git. The session is told to save none of them to a memory. Some committed files can still carry a quote; the Risks list them.

Goals, for a research item whose kind reads people (`voice`, `market`, `news`):
- The literal quote of every fact in its `conclave/researcher.md`, cited or not, is kept out of its knowledge-base entry: out of the bullets, the question and the title.
- No URL path enters the entry. Each source is written as its origin.
- The engine offers no such entry to a memory, and tells the session to save none. The engine writes no memory itself: only a session reaches one, through its own tools (`packages/engine/src/memory.ts:3-4`). As today, a research entry is confidential, so `memoryLine` never offers it to a memory. New: `references/research.md` tells the session to save no quote or URL path of these kinds to a memory.
- The quote-bearing files of the item folder are ignored by git, through a file the engine writes and protects.
- `crew learn` says what it held back and whether git tracks those files.

Non-goals:
- A documentation entry from understand-phase facts on a non-research item keeps its quote and path. Those facts sit under "What the documentation says" and are the documentation's own words (`concepts_brief.md`, Key Decisions).
- Retention and erasure of item folders.
- Rewriting entries learned before this change.
- What a memory captures from the transcript by itself.

## Open Questions

None.

## Critical User Journeys

- **A voice research item learned.**
  - Given: a research item of kind `voice`, verified. Its fact F-1 cites `https://reviews.example.org/u/someone/123` with the quote `checkout froze twice`. The answer's bullet and its question repeat that quote.
  - When: `crew learn` runs.
  - Then:
    - the entry's bullet and question hold `[quote kept in <id> F-1]` in place of the quote;
    - the entry's sources read `https://reviews.example.org (accessed <date>)`;
    - the output holds `held back: 2 quotes, 1 path (kept in the item folder, ignored by git)`.
- **A market plan.**
  - Given: a research item in a git checkout.
  - When: `crew research <id> plan --kind market` runs, and `answer.md`, `evidence-map.json` and `conclave/researcher.md` are written into the item folder afterwards.
  - Then: the item folder holds a `.gitignore` with the header and the four patterns, and `git status --porcelain --untracked-files=all` lists none of those three files.
- **A documentation research item.**
  - Given: a research item of kind `documentation`.
  - When: it is learned.
  - Then: the entry is as today.

## Proposed architecture

### `packages/engine/src/research.ts`, modified

Verify's `normalise` and the new `withoutQuotes` fold text through one table (the architects lead's R-3).

- `QUOTE_FOLD` is an exported `Record<string, string>` holding exactly the three character classes `normalise` replaces today (research.ts:156-158):
  - `“ ” „ « »` to `"`;
  - `‘ ’ ‚` to `'`;
  - `‐ ‑ ‒ – — −` to `-`.
- `normalise` folds through `QUOTE_FOLD`, collapses whitespace runs to one space and trims. Its output is the same as today's.
- `withoutQuotes(text, quotes)` sits beside `findQuote`. It takes `{ quote, mark }` pairs and returns `{ text, count }`. Its contract:
  - the fold is verify's, and the match ignores case;
  - a match counts only at word boundaries;
  - a quote of fewer than two words is not masked, so a one-word review does not mask the claim's own words (a stated limit);
  - quotes are matched longest first, and overlapping matches are not both replaced;
  - `count` is the number of spans replaced.

  The algorithm is in `plan.md`.

### `packages/engine/src/people-quotes.ts`, new

- `PEOPLE_KINDS = ["voice", "market", "news"]`. These are the three rows of the definition that read people (lines 32, 34, 36):
  - voice: the user's voice;
  - market: the app-store reviews;
  - news: Reddit, HN and X.
- `QUOTE_FILES` lists the files to ignore. `evidence-map.json` is among them because its evidence nodes carry a fact's text (the security lead's R-1):
  - `answer.md`;
  - `evidence-map.json`;
  - `conclave/researcher*`;
  - `review/research/ledger.md`. The ledger alone: `review/research/inputs.json`, which holds no quote, stays committed (the codebase reviewer).
- `keepQuotesOutOfGit(paths, itemDir)` writes `<itemDir>/.gitignore` through `writeProtectedText` when the file is missing or differs. Its text is:
  - the header line `# Written by crew: a people-kind research item's quotes stay out of git.`;
  - the four lines of `QUOTE_FILES`;
  - a final newline.
- `quotesInGit(root, itemDir)` returns one of four results:
  - `{ state: "no-git" }` when `isGitRepo(root)` (`fingerprint.ts:21`) is false;
  - `{ state: "unreadable" }` when the exported `trackedPaths(root, pathspec)` (`fingerprint.ts:200`) returns null, because git could not be read;
  - `{ state: "tracked", files }`: the paths `trackedPaths` lists for the four patterns under the item, made item-relative by removing the item folder's repository-relative prefix;
  - `{ state: "ignored" }` when it lists none.

### `packages/engine/src/paths.ts`, modified

`.gitignore` joins `PROTECTED_WORK_FILES`. Then:
- **Denied:** a session's Write or Edit of `.crew/work/<id>/.gitignore`, and a Bash command that writes or removes it. The existing path rules over the work files deny them.
- **Stops the item:** a change made outside the engine stops the item's commands, as with the other protected files.
- **Not a change:** an item of another kind has no such file, and a protected file that was never written is not read as a changed one.

### `packages/engine/src/hooks/pre-tool-use.ts`, modified

`ENGINE_NAMES` leaves `.gitignore` out of the basenames it takes from `PROTECTED_WORK_FILES`. Without that, `find <dir> -name .gitignore -delete` would be denied anywhere in a project (the zoom-out and codebase reviewers).
- Passes: `find src -name .gitignore -delete`, outside `.crew/`.
- Denied: `find .crew -name .gitignore -delete`, by the start-path rule.

### `packages/engine/src/learn.ts`, modified

`researchDraft`, when the kind is in `PEOPLE_KINDS`:
- **The quotes.** It collects `{ quote, mark: "[quote kept in <item id> <fact id>]" }` for every fact that `parseFacts` reads in `conclave/researcher.md`, before any branch on the source. It applies `withoutQuotes` to each bullet, to the question and to the title. That runs before `clipKnowledge` and before `words()`, and `words()` is built from the masked title and text.
- **The sources.** Each URL source is written as `url.origin`.
- **A refused source.** A source that `urlRefusal` refuses is noted as `<fact id>: <host> carries <why>`. One that does not parse is noted as `<fact id>: a source that is not a URL carries <why>`.
- **The count.** It returns `held = { quotes, paths }`:
  - `quotes` is the sum of the replacements;
  - `paths` is the number of distinct cited URL sources whose pathname is not `/`. A root URL held no path.
  - The title's replacements count in `quotes`.

`draftsOf` passes `held` through and writes nothing (`learn.ts:82`). `LearnOutcome` gains `held?: { quotes: number; paths: number }`, which `learnItem` sets for these kinds.

### `packages/engine/src/cli.ts`, modified

- **When the file is written.** Four commands call `keepQuotesOutOfGit` for a kind in `PEOPLE_KINDS`:
  - `researchPlan`, after `saveWork`;
  - `research verify` and `research check`, as their first step, when the item has a research plan of such a kind. A file written before any plan is covered at the plan or at learn, whichever comes first, and `crew learn` names it if git already tracks it (the design reviewer);
  - `crew learn`, once the kind is resolved (`cli.ts:6238-6241`), before `learnItem` (the architects lead's R-1).
- **No re-plan away.** `researchPlan` refuses a later plan whose kind is not in `PEOPLE_KINDS` when the recorded plan's kind is, naming both kinds (the design reviewer).
- **The held-back line.** When `held` is set, `crew learn` prints `held back: <N> quote(s), <M> path(s) (kept in the item folder, <state>)`, after the entry lines and before the `confirmed` line.
  - Each `(s)` is written out: `1 quote`, `2 quotes`, `0 quotes`; `1 path`, `0 paths`.
  - The state is `ignored by git`, `tracked by git: <files joined by ", ">`, `not a git repository` or `git could not be read`.
  - The line is printed for these kinds even when both counts are 0.

### `plugins/core/skills/crew/references/research.md`, modified

A paragraph after the coverage paragraph reads:

> A research item of kind voice, market or news reads people. Its knowledge-base entry keeps the claims and each source's origin. Every literal quote of `conclave/researcher.md` is replaced by `[quote kept in <id> <fact id>]`, and no URL path is kept. The quotes and links stay in the item folder, whose `.gitignore` the engine writes at `crew research <id> plan`, and `crew learn` says whether git tracks them. A paraphrase, a fragment, a one-word quote and an author's handle written in your own words are not caught: write the claims without them. Plan a run that reads reviews, forums or comments as one of these kinds, whatever else it reads; the kind cannot be changed to another later. Save no quote and no URL path of such an item to a memory.

## Alternatives considered

- **Find quotes by quote marks.** Rejected. Single quotes, guillemets and blockquotes pass, and quoted UI labels are masked (all six brainstorm reviewers). Each fact's own quote, folded as verify folds it, is exact.
- **Key on `voice` alone.** Rejected. The market and news rows read people too.
- **Key on the hosts the facts cite.** Left for a later item. A host list of review and forum sites would also catch a mislabelled kind, but it needs its own sources and upkeep. This item keys on the kind and states the mislabel as a risk (the design reviewer).
- **Put the lines in the central `.crew/.gitignore`.** Rejected. `ensureCrewDir` rewrites that file whole from the policy (`state.ts:316-324`), so it holds no lines for one item. A per-item file ignores the files only where the item reads people (the design reviewer).
- **Refuse a people-kind run under `artifacts: commit`, or accept the commit.** Rejected: the user chose the per-item file (D-2).
- **Strip the documentation path's quotes too.** Rejected for this item. Those are documentation facts, and the brief keeps them.

## Acceptance criteria

In `work.json`, the review's two rounds superseded AC-1, AC-3 and AC-4 by AC-6, AC-7 and AC-8, and these by AC-9, AC-10 and AC-11. The live criteria:

| Id | Criterion |
| :- | :- |
| AC-2 | The entry's sources are origins, each with its access date. A skipped source names its host only. |
| AC-5 | Preserve: a research item of kind `documentation` learns its entry as before, and the research and learn tests of the earlier items stay green. |
| AC-9 | A research item of kind `voice`, `market` or `news`, once learned, gives an entry in which every quote of two or more words of its facts is replaced by `[quote kept in <id> <fact id>]`, matched with verify's fold, ignoring case, at word boundaries and longest first, in the bullets, the question and the title. One bullet holding two facts' quotes gets two marks. A word found only in a quote is not in the entry's `words`, and a word the claim also holds stays. |
| AC-10 | `crew learn` prints `held back: <N> quote(s), <M> path(s) (kept in the item folder, <state>)`, with each word written out (`1 quote`, `2 quotes`), the counts as the Design defines them, and the four states. |
| AC-11 | `crew research <id> plan --kind voice`, `market` or `news` writes the item folder's `.gitignore` through the engine, with the header and the four patterns, so `git status --porcelain --untracked-files=all` lists none of those files. `crew learn` writes it too, once the kind is resolved. The hook denies a session's Write to it. A later plan of another kind is refused. |

## Risks and mitigations

Each risk, with what answers it:

- **The entry is less useful to a later reader.** Accepted. The claim and the origin stay, and the quote sits in the item folder on one machine.
- **Some words pass unchanged.** Accepted as stated limits, which `references/research.md` names to the session:
  - a paraphrase;
  - a fragment shorter than the whole quote;
  - a one-word quote;
  - an author's handle written in a bullet's own words;
  - a quote in a part of `conclave/researcher.md` that `parseFacts` does not read (only the lines under "What the documentation says").
- **A mislabelled kind.** A run that reads reviews but is planned as `documentation`, `practice` or `code` is not masked. Answered in part: `references/research.md` tells the session to plan such a run as a people kind. Keying on hosts is left for a later item.
- **A person-read source cannot pass the check.** A fact whose source the terms refuse (item 2026-12-02-004) is recorded as not found, and `crew research check` refuses a cited not-found fact. So a voice run that cites Trustpilot by hand cannot leave research. That gap is item 2026-12-02-004's, and is filed as its own finding.
- **Other committed carriers.** The judge's ruling, the evidence and the report can hold a quote, and so can the item's title and folder name, from `crew start`. Accepted for this item. The follow-up is the security lead's advisory: the research rubric asks the verifier to cite a fact by its id.
- **A find from the project root.** `find . -name .gitignore -delete` removes the items' files too. The item then stops at its next command, as with any protected file changed outside the engine. Accepted.
- **Verify sends quotes out.** Verify still sends each fact's quote and an excerpt of its source to Jev, when Jev is configured. Jev is the outside service that judges whether a source supports a claim. Accepted: that is a call out, not storage.
- **Another clone lacks the files.** A people-kind item there lacks `answer.md`, `evidence-map.json` and `conclave/researcher*`. The research commands refuse it, and `crew evidence` reads a delivered item as not proven there. Accepted: it is the consequence of D-2, and the item is proven on the machine that ran it.
- **Older entries keep their quotes.** Entries learned before this change keep them. Accepted, a non-goal.
- **A late `.gitignore` does not untrack.** A `.gitignore` written after the files were committed leaves them tracked. Answered by `crew learn`, which names the tracked files.
- **A per-person host stays.** A host such as `name.github.io` is written as it is. Accepted, a stated limit.

- **The finding filed in this item.** The person-read source gap above enters `docs/real-use/findings.md` as finding 256, open, and the findings test's OPEN list gains 256 in this item.

## Non-Functional Requirements

- **Privacy.** What leaves the knowledge base and git is in the Goals. What still leaves the machine (Jev's calls) and what stays committed are in the Risks.
- **Cost and time.** One new module and six modified files, about 250 lines with their tests, built in one item: about two hours of build and one gate run. `withoutQuotes` does one fold per text and one scan per quote.
- **Midway check.** The unit tests of `withoutQuotes` are green before the CLI wiring.
- **Final check.** The live criteria are green and the gate run passes.
- **Rollout and rollback.** The change reaches users at the next release. Rollback is a revert. The `.gitignore` files already written stay, and they ignore only those paths.

# Plan: the words of the people a research item reads

`ID` below stands for `2026-12-02-006-the-teams-build-personal-data-in-the-use`, and every `crew` command is `node plugins/core/dist/crew.mjs`. The live criteria are AC-2, AC-5 (preserve), AC-9, AC-10 and AC-11.

## Phase 1: the tests, seen failing

1. **Create `packages/engine/tests/people-quotes.test.ts`.** Every test name starts with its criterion, so that `-t` selects it.
   - `"2026-12-02-006 AC-9: withoutQuotes …"`, unit cases on `withoutQuotes(text, [{ quote, mark }])`:
     - `"a straight quote"`: the text `They said checkout froze twice today` and the quote `checkout froze twice` give `They said [M1] today` and count 1;
     - `"curly text"`: the text `“checkout froze twice”` matches the straight quote;
     - `"a dash"`: the text `froze – twice` matches the quote `froze - twice`;
     - `"case"`: the text `Checkout froze twice` matches;
     - `"twice"`: the quote twice gives count 2;
     - `"two facts"`: two quotes in one text give two marks;
     - `"nested"`: the quotes `froze twice` and `checkout froze twice` give one mark, the longer one, and `froze` is left nowhere;
     - `"boundary"`: the quote `slow down` does not match inside `slow downtime`;
     - `"one word"`: the quote `slow` is not masked;
     - `"no match"`: the text is unchanged and count is 0;
     - `"empty"`: an empty quote is skipped;
     - for each case that replaced, `findQuote(quote, result.text)` is null.
   - `"2026-12-02-006 AC-10: quotesInGit …"`, four cases:
     - `no-git` in a `tempDir()` folder with no `.git`;
     - `ignored` in a `makeRepo` checkout, after `keepQuotesOutOfGit(repoPaths(root, testEnv()), itemDir)` and with `answer.md` written;
     - `tracked` with `["answer.md"]`: write `answer.md`, then `git add answer.md` and `git commit`, then `keepQuotesOutOfGit`;
     - `unreadable`: `quotesInGit` called with a `trackedPaths` stub that returns null. The function takes the reader as an optional third argument for this test.
   - `"2026-12-02-006 AC-11: the plan writes the item's .gitignore …"`, through the CLI:
     - `makeRepo({ "package.json": …, "src/a.ts": "x" })`;
     - `crew start "Which reviews say checkout froze twice?" --answers <research answers>`, with the answers copied from `research-item.test.ts`'s `ANSWERS`;
     - `crew phase ID next`, then `crew research ID plan --kind market`;
     - assert the `.gitignore` text: the header line, `answer.md`, `evidence-map.json`, `conclave/researcher*`, `review/research/ledger.md`, and a final newline;
     - write the three files into the folder;
     - `git status --porcelain --untracked-files=all` lists none of them;
     - `crew research ID plan --kind documentation` is refused, naming `market` and `documentation`;
     - in a second checkout, `--kind documentation` writes no `.gitignore`.
   - `"2026-12-02-006 AC-11: the hook …"`, with `ctx = hookContext({ session_id: "s", cwd: root }, testEnv())` on a started checkout:
     - a Write of `<root>/.crew/work/<id>/.gitignore` answers `deny`;
     - `rm .crew/work/<id>/.gitignore` answers `deny`;
     - `find src -name .gitignore -delete` answers `{}`;
     - `find .crew -name .gitignore -delete` answers `deny`.
2. **Modify `packages/engine/tests/research-item.test.ts`.**
   - Add `test("2026-12-02-006 AC-9, AC-2, AC-10: a voice item learned …")`:
     - Start with `crew start "Does checkout froze twice happen on Safari?"` and the route `fast`, then `crew phase ID next` and `crew research ID plan --kind voice`.
     - File this researcher text with `fileResearcher(c, root, id, VOICE_RESEARCHER)`. Its lines 1 to 7 are:

       ```
       # Research
       ## What the code does today
       - src/a.ts:1 · the module holds x
       ## What the documentation says
       - https://reviews.example.org/u/someone/123 · "checkout froze twice" · a review reports the freeze
       - docs/notes.md · "The cache lives one hour" · the cache's window
       - https://u:p@reviews.example.org/x · "slow and unusable today" · a review with userinfo
       ```

     - Run `crew research ID verify`, then mark F-1 and F-3 verified with the existing `setVerification` helper. The fetches are refused in the test, which this test is not about.
     - Write `answer.md`:

       ```
       # Answer

       ## Question
       Does checkout froze twice happen on Safari?

       ## Answer
       - Users report checkout froze twice and The cache lives one hour [R5] [R6]
       - One user found it slow and unusable today [R7]

       ## What is not known
       - none
       ```

     - Run `crew research ID check`, `ruled(c, root, id)`, `crew phase ID next` twice, then `crew learn ID`.
   - It asserts:
     - **AC-9:** the entry text holds `[quote kept in ID F-1]`, `[quote kept in ID F-2]` and `[quote kept in ID F-3]`, and none of the three quotes. Its title is `Does [quote kept in ID F-1] happen on Safari?`. `words` lack `froze` and `unusable` and hold `users` and `safari`.
     - **AC-2:** the sources line reads `https://reviews.example.org (accessed <date>); docs/notes.md (accessed <date>)`. The output holds `skipped F-3: reviews.example.org carries userinfo`.
     - **AC-10:** the output holds `held back: 5 quotes, 1 path (kept in the item folder, ignored by git)`. The 5 are the title, the question, the two in the first bullet and the one in the second. The path is F-1's; F-3 is skipped.
3. **Modify `docs/real-use/findings.md` and `packages/engine/tests/findings.test.ts`.** Add finding 256, open: "A person-read source the terms refuse cannot pass `crew research check`". `OPEN` gains 256. Then run `bun test packages/engine/tests/findings.test.ts`.
4. **Record the runs.**
   - Before:
     - `crew tdd before ID AC-5 -- "bun test packages/engine/tests/research.test.ts packages/engine/tests/research-item.test.ts packages/engine/tests/research-ledger.test.ts packages/engine/tests/learn.test.ts"`
   - Red:
     - `crew tdd red ID AC-9 -- "bun test packages/engine/tests/people-quotes.test.ts packages/engine/tests/research-item.test.ts -t AC-9"`
     - `crew tdd red ID AC-2 -- "bun test packages/engine/tests/research-item.test.ts -t AC-2"`
     - `crew tdd red ID AC-10 -- "bun test packages/engine/tests/people-quotes.test.ts packages/engine/tests/research-item.test.ts -t AC-10"`
     - `crew tdd red ID AC-11 -- "bun test packages/engine/tests/people-quotes.test.ts -t AC-11"`

   `people-quotes.ts` is first created as a stub whose functions return the empty case, so each red fails on an assertion, not on a missing module.

## Phase 2: the fold and the module

The checkpoint for this phase: the AC-9 unit cases are green before Phase 3.

5. **Modify `packages/engine/src/research.ts`.**
   - Export `QUOTE_FOLD`.
   - `normalise` folds through `QUOTE_FOLD`, collapses whitespace runs to one space and trims.
   - Add `withoutQuotes(text, quotes)`:
     1. Build `folded`, the lowercased fold of `text` with whitespace runs collapsed, and `index`, the original index of each folded character.
     2. For each quote, its folded and trimmed form must hold at least two words. Take the quotes longest first, and find every occurrence in `folded` whose neighbours are not `[\p{L}\p{N}]`.
     3. Keep an occurrence unless it overlaps one already kept.
     4. Sort the kept ones by start, descending. Replace `text.slice(index[start], index[end - 1] + 1)` with the mark.
     5. Return `{ text, count }`.
6. **Create `packages/engine/src/people-quotes.ts`.** It holds:
   - `PEOPLE_KINDS`;
   - `QUOTE_FILES`;
   - `QUOTE_GITIGNORE`, the header, the four lines and a final newline;
   - `keepQuotesOutOfGit(paths, itemDir)`, through `writeProtectedText`, when the text differs;
   - `quotesInGit(root, itemDir, read = trackedPaths)`. It returns `no-git` when `!isGitRepo(root)`. Otherwise `read(root, QUOTE_FILES.map((p) => <item path from root>/<p>))`: null gives `unreadable`, and an empty list gives `ignored`. Paths it lists are made item-relative by stripping the item path's prefix, and give `tracked`.

## Phase 3: the wiring

7. **Modify `packages/engine/src/paths.ts`.** `.gitignore` joins `PROTECTED_WORK_FILES`, with a comment naming this item.
8. **Modify `packages/engine/src/hooks/pre-tool-use.ts`.** `ENGINE_NAMES` filters `.gitignore` out of the basenames, with a comment saying why. `.crew/.gitignore` is likewise outside `ENGINE_NAMES` today, through `PROTECTED_TOP`.
9. **Modify `packages/engine/src/learn.ts`.**
   - `researchDraft(dir, work, base, skipped, researchKind)` returns `{ draft, held }`. For `PEOPLE_KINDS`:
     - collect the facts of `parseFacts(researcher)`;
     - mask the title, the question and each bullet before building `text`;
     - write each source as `url.origin`;
     - note a `urlRefusal` source as `<id>: <host> carries <why>`, or as `<id>: a source that is not a URL carries <why>`;
     - count `held.paths` over the distinct cited URL sources with a pathname other than `/`;
     - build `words` from the masked title and text.
   - `draftsOf` returns `held` beside `drafts` and `skipped`. `learnItem` copies it to `LearnOutcome.held`.
10. **Modify `packages/engine/src/cli.ts`.**
    - `researchPlan`:
      - refuses a kind outside `PEOPLE_KINDS` when `work.researchPlan?.kind` is in it, with `the research plan's kind <old> reads people and cannot change to <new>`;
      - after `saveWork`, calls `keepQuotesOutOfGit` for a people kind.
    - `research verify` and `research check`: as their first step, when `kindOfItem(work) === "research"` and `work.researchPlan?.kind` is in `PEOPLE_KINDS`, call `keepQuotesOutOfGit`.
    - `crew learn`, once the kind is resolved:
      - call `keepQuotesOutOfGit` for a people kind;
      - after `learnItem`, when `outcome.held` is set, add the line after the entry lines and before `confirmed`. Use `plural(n, "quote")` and `plural(n, "path")`, and the state text of `quotesInGit`.
11. **Modify `plugins/core/skills/crew/references/research.md`.** Add the spec's paragraph after line 17, the coverage paragraph.

## Phase 4: verify

12. **Green and after.**
    - `crew tdd green ID AC-9`, `AC-2`, `AC-10` and `AC-11`, with the commands of step 4.
    - `crew tdd after ID AC-5`.
13. **The checks.**
    - `bunx biome check --write packages/engine/src packages/engine/tests`
    - `bun run typecheck`
    - `bun run build`
    - `crew gate run ID`

    Three shared loops cover `.gitignore` now: `store-rule.test.ts:148`, `first-use.test.ts:70` and `hooks-pre-tool-use.test.ts:1911`. A red there is traced to its cause. One that pins the old list is updated in this item and named in `delivery-notes.md`.

---

Published by `crew learn` from item `2026-12-02-006-the-teams-build-personal-data-in-the-use`, reviewed before the code (ADR 0019).
