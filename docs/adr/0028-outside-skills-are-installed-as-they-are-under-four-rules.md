# 0028. Outside skills are installed as they are, under four rules

- Status: accepted (the user, 2026-12-03). Stands beside ADR 0010, ADR 0017 and ADR 0025.
- Date: 2026-12-03

## Context

The nine team declarations (`plugins/core/teams/*.md`) list skills and servers that other people publish, each in a row with the line that installs it. ADR 0010 says a pack ships no skill. ADR 0017 says an outside source enters the core only distilled. ADR 0025 says who runs a row's line: the session, one ready row at a time, at the person's yes.

Eight team definitions in `docs/specs/` ask for one more ADR, "for installing outside skills as they are", and leave four things open: how a part of a library is installed without the rest (security, ETL, DevOps, agentic-os, frontend), how a set by a community or by one person is held at an install (security, ETL, QA, researchers), which licences let a skill or a tool in (QA, architects, DevOps, agentic-os, frontend), and what becomes of a tool's telemetry at an install (agentic-os, frontend). The user answered the four on 2026-12-03, as decisions D-1 to D-4 of item 2026-12-03-007.

## Decision

1. **A part of a library.** A part of an outside library (some domains of a set, one skill of several, a plugin's skills without its hooks or its server) is installed only by a line its publisher's page gives for that part alone. Where the page gives none, the row stays held. Nothing is copied from a pinned folder, and nothing is installed whole and then removed in part.
2. **A set by a community or by one person.** At every install its page and its skills' files (each `SKILL.md` and each script) are read again, and the commit read is pinned. A change since the last read is said to the person before their yes.
3. **Licences.** A skill or a tool under a BSD licence, MIT or Apache-2.0 is installed with its attribution kept. One under MPL-2.0 or the LGPL is used as a tool and never copied into the crew's own skills. A proprietary one is used only where the project already holds its licence.
4. **Telemetry.** A tool's telemetry is off at every install, by `DISABLE_TELEMETRY=1`, `DO_NOT_TRACK=1` or the tool's own switch. A tool that cannot turn it off is said to the person before their yes.

## What the engine enforces

- **Point 4, for the one carrier whose page states telemetry.** A ready row whose line opens with `npx skills add` prints, under `runs`, that line with `DISABLE_TELEMETRY=1` before it, and the session runs the `runs` line (`INSTALL_FORMS` in `packages/engine/src/team-sources.ts`). The README of `vercel-labs/skills` says: "Set `DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1` to disable telemetry and security-audit requests." Its `docs/troubleshooting.md` says: "Security-audit requests remain limited to confirmed-public GitHub repositories. Set `DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1` to disable both entirely." Both were read on 2026-12-03, the second with the repository's default branch at commit `48b26c6`. The user's decision is "off at install always", so the line turns both off, and the note printed under the row says so. With the audit requests off a session has nothing in their place: a page read again is no audit.
- **Point 2, for a row that installs a Claude Code plugin.** The record keeps the commit Claude Code installed, and a later `crew sources <team> --project` says whether what is installed is still that (ADR 0025's amendment of 2026-11-28, item 2026-11-28-002).
- **Nothing else.** Points 1 and 3, and the reading point 2 asks for, are instructions to the session, which no hook enforces, as ADR 0025's Consequences say of its own rules.

## Consequences

- The three sets the definitions name for point 2 (Cybersecurity Skills, `data-engineering-skills`, last30days) are held today for other reasons. This ADR lifts no hold.
- Nothing holds an install to the commit read. The read and the install are two fetches, and a ready line fetches and runs what its publisher serves on the day (ADR 0025's Consequences). For a row that installs a plugin, the record keeps the commit Claude Code installed, after the install: the session compares it with the commit it read and says a difference to the person.
- The line a session runs for a row of `npx skills add` is no longer its page's line, letter for letter: the engine puts one fixed assignment before it. The page, read again, must still give the rest (ADR 0025, point 2). A row's state is read from the declaration's line, never from the `runs` line.
- The pages of `library-skills` (PyPI), Laravel Boost, Symfony AI Mate and drizzle-kit, read on 2026-12-03, state no telemetry, so their lines are unchanged. Two things were not established: whether `composer require` and whether `claude plugin install` send telemetry at those commands. `DISABLE_TELEMETRY` in Claude Code's own environment turns off Claude Code's telemetry (https://code.claude.com/docs/en/env-vars).
- Laravel Boost's "Search Docs" tool asks Laravel's hosted documentation service. That is no telemetry, and it is said here.
- The architects' row of Matt Pocock's set names three skills, and its line installs the whole plugin, the only line its page gives. By point 1 no part is installed alone: the session says before the yes that the line installs the whole set.
- Point 3 rules what a person installs or uses in their own project, as it is. What enters the core distilled is still ruled by ADR 0017's decision 5 and its notes. ADR 0017's decision 4 stands too: nothing of the crew's skill or engine calls what is installed (ADR 0025, point 5), and the engine runs no closed binary.
- The definitions' text is not edited, so no declaration is regenerated.
