# Spec: where an install line's key is held

## Problem

The crew's nine team declarations (`plugins/core/teams/*.md`) list, for each team, the servers and tools it may install, each in a row with the command line that installs it. `crew sources backend --project` prints, for each row, whether the session may run its line at the person's yes ("ready") or not ("held", with the reason). It is the one form that prints an "error services" section.

ADR 0025 left the credentials undecided:
- point 6 says "What lifts a hold is a later decision: where a credential is held and with what scope";
- point 8 lists "the credentials" among what it does not decide.

The error services section prints the same thing (`packages/engine/src/team-sources.ts:967`): "where the credential is held and with what scope is not decided".

On 2026-12-03 the user decided where a credential is held:
- in Claude Code's environment, either the `env` block of `~/.claude/settings.json` or the shell;
- a line names only the variable;
- the crew never writes the value.

Neither the ADR nor the engine's words say so.

The brainstorm (`concepts_brief.md`) put this item's first concept to six reviewers who had no context, each with one angle. The first concept was an engine rule that would stop holding a line once it names its key by a variable. They found that such a rule, built now, would do three things wrong:
- it would mark as ready lines whose key the session's shell writes into a file when it runs them;
- it would check a variable in an environment that is not the one the installed server gets;
- it would make no row ready, since every row that takes a key is also held for another reason.

So this item records the decision and changes no row.

## Goals and Non-Goals

Goals:
- ADR 0025 gains an amendment of 2026-12-03 that records the user's decision, says what is now decided and what is not, and names the earlier sentences it changes.
- The engine's error services note says where a credential is held, and that its scope and how a line names it safely are not decided.

Non-Goals:
- any change to which rows are held or why, including the value hold's text;
- reading a variable's name from a line;
- reading the environment;
- a hold on a key's scope;
- rewriting a declaration's line.

The item that moves the first real row takes these up, with that row as its test.

## Open Questions

None.

## Critical User Journeys

- **Given** a Laravel project with a Sentry row in the error services section, **when** the person runs `crew sources backend --project`, **then** the section says three things and still says to run no line of the section:
  - a credential is held in Claude Code's environment;
  - it is to be named by its variable alone (ADR 0025, amendment of 2026-12-03);
  - its scope, and how a line names it safely, are not decided.
- **Given** a reader of ADR 0025, **when** they reach its last amendment, **then** they learn:
  - where a credential is held;
  - that its scope, and the engine's reading of a line, are not decided;
  - that the earlier sentences on credentials now read with this amendment: points 6 and 8, the amendments of 2026-11-26-001 and 2026-11-26-005, and the eight team definitions;
  - why no hold was lifted, with the documentation pages and the day they were read.

## Design

- **The ADR amendment.** `docs/adr/0025-the-session-installs-a-row-at-the-persons-yes.md` gains `## Amendment of 2026-12-03 (item 2026-12-03-003)`, in the form of the amendments since 2026-11-24. The bullets below are its text, copied as written.
  - **The user's decision.** This was answered by the user on 2026-12-03.
    - A credential is held in an environment variable of Claude Code's environment, either the `env` block of `~/.claude/settings.json` or the shell. The engine's own Jev key, `WIZARDINGCODE_JEV_API_KEY` (`packages/engine/src/jev.ts`), is held in the same place.
    - A line is to name the key by its variable alone, as `collect.ts`'s `OPENALEX_API_KEY` and rule 5 of the backend definition (`docs/specs/2026-11-14-backend-team-stacks-design.md`) already do.
    - The crew never asks for, reads, prints or writes the value. The person sets the variable themselves, outside the conversation, and the crew names only the variable.
    - This is an instruction to the session that no hook enforces, as the Consequences of this ADR say of its other rules.
    - A key held this way is plain text in that file or that shell. It reaches every session and every subprocess, so every publisher's code the session runs can read it, not only its own server's. The user's decision accepts this place.
    - The environment's origin, which the amendment of 2026-11-30 writes into `~/.claude.json`, is no secret, and this amendment does not change it.
  - **Against point 6 and point 8.** Point 6's "where a credential is held" is decided; "with what scope" is not. Point 8's "the credentials" now means the scope only.
  - **Against the amendments of 2026-11-26.** The consent refusal for "a token or a key in its line" (2026-11-26-001) and "held earlier, by the token order" (2026-11-26-005) stand. No hold is lifted.
  - **Against the team definitions.** Eight definitions list where a server's credential or key is held, and with what scope, as not decided:
    - backend, `docs/specs/2026-11-14-backend-team-stacks-design.md`;
    - architects, `docs/specs/2026-11-15-architects-team-design.md`;
    - DevOps, `docs/specs/2026-11-15-devops-team-design.md`;
    - ETL, `docs/specs/2026-11-15-etl-team-design.md`;
    - QA, `docs/specs/2026-11-15-qa-team-design.md`;
    - researchers, `docs/specs/2026-11-15-researchers-team-design.md`;
    - security, `docs/specs/2026-11-15-security-team-design.md`;
    - agentic-os, `docs/specs/2026-11-16-agentic-os-team-design.md`.

    This amendment answers that open item for the place. It stays open for the scope. The definitions' text is not edited, so no declaration is regenerated. The researchers' definition adds that no key is written into a URL, and Tavily's first documented command puts its key in one. That is the case the decision rules out, and that row stays held.
  - **Why no hold is lifted.** This reads Claude Code's documentation, https://code.claude.com/docs/en/mcp and https://code.claude.com/docs/en/env-vars, as read on 2026-12-03.
    - **The shell.** The session runs a line in a shell. A double-quoted or bare `$NAME` is expanded there, before `claude mcp add` sees it, and the value is then written into `~/.claude.json` or `.mcp.json`. The documentation does not say what `claude mcp add` stores for a single-quoted `'${NAME}'`.
    - **Another environment.** The environment `crew sources` reads is not the one the server gets:
      - The settings `env` block does not reach a plain terminal.
      - When `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` is set to 1, Claude Code removes from its subprocesses each variable whose name looks like a credential. Some GitHub token names are exempt, and the env-vars page lists them.
      - The mcp page says a remote server's `url` and `headers` read some variables as empty: Claude Code's own credentials, the cloud provider's, and "Other credentials your environment carries, such as `HTTPS_PROXY` and `NPM_TOKEN`". It does not list the full set.
    - **Another hold.** On 2026-12-03, every row that takes a key is also held for another reason. For example, Prowler's row is held as hosted, and SonarQube's because its line is not one of the engine's install forms.
    - **The first real row.** The item that moves the first real row settles three things with a run in a scratch home (a temporary `HOME` directory):
      - the quoting;
      - whether a value set in the settings `env` block reaches `${VAR}` expansion;
      - whether a server's configured `env` entry survives the scrub.

      Until then the documentation is silent on the last two.
- **The engine's note.** In `packages/engine/src/team-sources.ts`, the error services note becomes, whole:
  > `  a row here adds a server that reaches the service's production data with a credential, and a hosted one sends what a session asks off the machine; a credential is held in Claude Code's environment and is to be named in a line by its variable alone (ADR 0025, amendment of 2026-12-03); its scope, and how a line names it safely, are not decided: run no line of this section before they are`

  The same string is pinned in four test files:
  - `detect-tools.test.ts:50`, the constant `ERRORS_NOTE`;
  - `sources-install.test.ts:422`, the constant `WARNING`;
  - `sources-project.test.ts:53`, the constant `ERRORS_NOTE`;
  - `sources-record.test.ts:609`, an inline literal.

  Each changes with the source. `ERROR_SERVICE_HOLD` is unchanged. `plugins/core/dist/crew.mjs` is rebuilt and checked to no longer hold the old words.

### Alternatives

They are copied from `concepts_brief.md`.
- **The engine rule now, reading quoting.** It rests on an unverified fact, reads an environment that is not the server's, and makes no row ready.
- **Reading `~/.claude/settings.json`.** The engine would read a file of secret values, and it would still miss the shell and the scrub.
- **A scope column in every declaration.** The record matches each entry by a row's page cell, `cells[2]`. A new column moves that cell and orphans every entry.
- **Leaving it as is.** The engine would keep saying "not decided" for a question the user decided.

## Acceptance criteria

The live criteria are AC-3, AC-4 and AC-6. AC-1, AC-2 and AC-5 were superseded, and the record keeps them.

- AC-3 (preserve): every row's state and reason in `crew sources` output is unchanged. The value hold's text "its line takes a value of the machine, a token or a key" and `ERROR_SERVICE_HOLD` are unchanged.
- AC-4: `crew sources backend --project` on a Laravel project with a Sentry error service row prints the note given in the Design, whole. It no longer prints "where the credential is held and with what scope is not decided".
- AC-6: ADR 0025's `## Amendment of 2026-12-03 (item 2026-12-03-003)` holds each of these phrases, case folded:
  - the user's decision: `the user's decision`, `answered by the user on 2026-12-03`, `~/.claude/settings.json`, `the shell`;
  - the value: `never asks for, reads, prints or writes the value`, `outside the conversation`, `no hook enforces`, `every publisher's code`, `no secret`;
  - the earlier sentences: `point 6`, `point 8`, `2026-11-26-001`, `2026-11-26-005`, `the definitions' text is not edited`, `tavily`, and each of the eight definition paths;
  - why no hold is lifted: `no hold is lifted`, `https://code.claude.com/docs/en/mcp`, `https://code.claude.com/docs/en/env-vars`, `read on 2026-12-03`, `scratch home`.

## Risks and rollback

- Only words change. No state or record changes, so rollback is a revert of the commit.
- A reader may take "held in Claude Code's environment" as lifting the hold. The note keeps "run no line of this section before they are", and the amendment says no hold is lifted.
- **Security.** A key the person sets in `~/.claude/settings.json` is plain text in that file, and every session and subprocess can read it, every publisher's code the session runs included. The amendment says so, and the user's decision accepts it.
- **Cost and time.** Two text edits, four pinned test copies, one new test file and a bundle rebuild, in one commit. The check midway is AC-4's red before the note changes.

## Out of scope

- Consent for hosted servers, inventory item 9.

# Plan: where an install line's key is held

## The new note, whole

Every copy below uses this exact string, two leading spaces included:

```
  a row here adds a server that reaches the service's production data with a credential, and a hosted one sends what a session asks off the machine; a credential is held in Claude Code's environment and is to be named in a line by its variable alone (ADR 0025, amendment of 2026-12-03); its scope, and how a line names it safely, are not decided: run no line of this section before they are
```

## Phase 1: tests first

- **Modify `packages/engine/tests/detect-tools.test.ts`.**
  - The constant `ERRORS_NOTE` (line 49-50) becomes the new note.
  - Add a new test, named exactly `2026-12-03-003 AC-4: crew sources backend --project on a project with a Sentry error service row prints the note of ADR 0025's amendment of 2026-12-03 and not the old words`. It runs the same fixture as the existing AC-16 test, `cliIo(laravelSentryAndFastapi(), testEnv())("sources", "backend", "--project")`. It asserts:
    - the output's lines include the new note directly before `rowLine("Errors in production: Sentry")`;
    - the output does not contain `where the credential is held and with what scope is not decided`.

  AC-4 is red on this test before the source changes.
- **Modify the other three pinned copies:**
  - `packages/engine/tests/sources-install.test.ts:422`, the constant `WARNING`;
  - `packages/engine/tests/sources-project.test.ts:53`, the constant `ERRORS_NOTE`;
  - `packages/engine/tests/sources-record.test.ts:609`, an inline literal in an expected array.

  Each becomes the new note. The row assertions in those files are not touched. They carry AC-3's first clause, with the existing tests that pin the hold texts through output, among them `sources-install.test.ts:314` (`ERROR_SERVICE_HOLD`) and the files that pin "its line takes a value of the machine, a token or a key". No new AC-3 test is written.
- **Create `packages/engine/tests/adr-0025-credentials.test.ts`** with one test, named exactly `2026-12-03-003 AC-6: ADR 0025's amendment of 2026-12-03 records the user's decision on where a credential is held`.
  - It reads the ADR through `join(import.meta.dir, "..", "..", "..", "docs", "adr", "0025-the-session-installs-a-row-at-the-persons-yes.md")`, as `browser-servers.test.ts` does.
  - It slices from `## Amendment of 2026-12-03 (item 2026-12-03-003)` to the next line starting with `## `, or to the end. It asserts the slice is not empty.
  - For each phrase of a literal array, written in double quotes and never in a template literal, it asserts `slice.toLowerCase()` contains `phrase.toLowerCase()`.

  The array is spec.md's AC-6 list, without backticks:
  `"the user's decision"`, `"answered by the user on 2026-12-03"`, `"~/.claude/settings.json"`, `"the shell"`, `"never asks for, reads, prints or writes the value"`, `"outside the conversation"`, `"no hook enforces"`, `"every publisher's code"`, `"no secret"`, `"point 6"`, `"point 8"`, `"2026-11-26-001"`, `"2026-11-26-005"`, `"the definitions' text is not edited"`, `"tavily"`, `"docs/specs/2026-11-14-backend-team-stacks-design.md"`, `"docs/specs/2026-11-15-architects-team-design.md"`, `"docs/specs/2026-11-15-devops-team-design.md"`, `"docs/specs/2026-11-15-etl-team-design.md"`, `"docs/specs/2026-11-15-qa-team-design.md"`, `"docs/specs/2026-11-15-researchers-team-design.md"`, `"docs/specs/2026-11-15-security-team-design.md"`, `"docs/specs/2026-11-16-agentic-os-team-design.md"`, `"no hold is lifted"`, `"https://code.claude.com/docs/en/mcp"`, `"https://code.claude.com/docs/en/env-vars"`, `"read on 2026-12-03"`, `"scratch home"`.
- **Record AC-3's `before`:** `crew tdd before 2026-12-03-003-inventory-item-8-credentials-the-users-d AC-3 -- "bun test packages/engine/tests/sources-install.test.ts packages/engine/tests/sources-project.test.ts packages/engine/tests/hosted-consent.test.ts"`. It runs before any test copy changes.

## Phase 2: the change

- **Modify `packages/engine/src/team-sources.ts:967`.** The string becomes the new note. Nothing else in the file changes.
- **Modify `docs/adr/0025-the-session-installs-a-row-at-the-persons-yes.md`.** Append the amendment: its heading, then spec.md's Design bullets for the amendment, copied as written, backticks kept.
- **Run `bun run build`**, then `grep -c "where the credential is held and with what scope is not decided" plugins/core/dist/crew.mjs`. The count must be 0.

## Commands

- **AC-4 red, then green:** `crew tdd red|green <id> AC-4 -- "bun test packages/engine/tests/detect-tools.test.ts -t '2026-12-03-003 AC-4:'"`.
- **AC-6 red, then green:** `crew tdd red|green <id> AC-6 -- "bun test packages/engine/tests/adr-0025-credentials.test.ts"`.
- **AC-3 after:** `crew tdd after <id> AC-3 --` with the same command as `before`, run after the copies change.
- **The gates:** `crew gate run <id>`.

## Test cases

- **AC-4:** the new note appears above the Sentry row, and the old words are absent.
- **AC-6:** each phrase is in the amendment, case folded.
- **AC-3:** the existing suite passes before and after. The rows' states and reasons are pinned there.
- **The case with no error service row:** a project with none prints the note above `none`. `sources-project.test.ts` and the Node case in detect-tools' AC-16 cover it.

---

Published by `crew learn` from item `2026-12-03-003-inventory-item-8-credentials-the-users-d`, reviewed before the code (ADR 0019).
