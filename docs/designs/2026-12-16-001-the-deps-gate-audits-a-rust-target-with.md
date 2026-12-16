# Spec: the deps gate audits a Rust target with cargo-audit

Written from `concepts_brief.md` in this folder, then revised from the four tech leads' validations (`conclave/lead-<team>.md`, `conclave/lead-<team>-reply.md`, `conclave/lead-qa-reply.round2.md`) and from round 1 of the document review (`spec-review/round1-*.md`). "Reconciliation with the brief" at the end lists every departure.

## Problem

In plain words: when a change adds or updates a Rust dependency, nothing checks it against the public list of known vulnerabilities, so a vulnerable crate can be delivered as proven.

In the engine's terms: the dependency audit (the `deps` gate) runs a stack's audit tool when a change touches a dependency manifest, and fails the work item only for advisories the change introduced (ADR 0006). It knows npm, pnpm, yarn, bun, composer and pip-audit. For a Rust target `depsAuditCommand` answers `no audit tool for cargo`, and `Cargo.toml` and `Cargo.lock` plan nothing (`packages/engine/src/gates.ts`). In real use on 2026-12-16, a project's four Rust targets had audit lines that read unavailable with or without cargo-audit installed.

## Goals and Non-Goals

Goals:

1. A cargo target that holds a `Cargo.lock` git keeps gets a deps line that fails for a vulnerability in a crate the change added to that lockfile, and passes when the change added none.
2. A run that could not judge is unavailable, with a sentence that names the next step: it is never a pass. Two cases keep the rule every gate and every audit already has, and are not unavailable: a current run past the gate's timeout fails (`timed out`), and an item with no base commit counts every advisory (ADR 0006). The engine's own second run, on the base commit's lockfile, is unavailable when it times out or gives no report, since its failure says nothing about the change.
3. One audit per lockfile and one fetch of the advisory database per gate run.
4. The audit is judged inside a journey's confined worktree.
5. The gate reads the lockfile's text and nothing else of the project: no configuration file and no environment variable the project or the item can write decides the verdict. Under a journey's confinement, and only there, a project's command cannot write the advisory database either (Risks, "Outside a journey").
6. The line says which database judged it, in the record and in the report a person reads.

Non-goals:

- Go's audit: `no audit tool for go` stays as it is.
- cargo-deny, cargo-vet, or a choice between tools for one stack.
- Installing cargo-audit.
- Failing an item for a warning (unmaintained, unsound, yanked, notice), or listing warnings.
- Honouring a project's `.cargo/audit.toml`, its ignore list included (Design, "No project configuration").
- Detecting a `Cargo.lock` that `Cargo.toml` has outrun (Risks, "A stale lockfile").
- Changing how the other six tools are planned, run or judged.
- A todo's own gate (`crew task <id> gate`) beyond what it does for every stack.

## Open Questions

None.

## Effort and checks

One session to build. About 400 lines of source and 550 of tests: one new source file, two new test files and a fixture. The command gates take about 20 minutes a run. Midway check: the reader and the planning (AC-10, AC-11, AC-12, AC-23, AC-28) are green before the run and the database are written. Final check: the gate run, the judgement gates the full route seats (code quality, test quality, security, risk, architecture), and one run with the real cargo-audit and the real origin on this machine.

## Critical User Journeys

1. **A vulnerable crate added.** Given a Rust project with a `Cargo.lock` git keeps and cargo-audit installed, when an item adds a crate with a RustSec vulnerability to the lockfile and the gates run, then the deps line of the target that holds the lockfile fails and its reason names the RUSTSEC id as new.
2. **Standing debt.** Given the same project with a vulnerability already in `Cargo.lock` at the item's base commit, when an item changes another dependency, then the deps line passes and its reason says one advisory was known before the item.
3. **A workspace.** Given a workspace whose root holds `Cargo.lock` and whose members are targets of their own, and cargo-audit installed, when an item changes a member's `Cargo.toml`, then one deps line runs, on the root. On every route each touched member is listed as left out, with the root named as the target its audit belongs to.
4. **No tool, full route.** Given no `cargo-audit` on PATH, when the gates run on the full route, then the line is unavailable and its reason gives the install command.
5. **No tool, standard route.** Given no `cargo-audit` on PATH, when the gates are planned on the standard route, then the audit is left out with the same reason, as for the other tools.
6. **No network.** Given cargo-audit installed and github.com out of reach, when the gates run, then the line is unavailable, its reason says the advisory database could not be fetched, cargo-audit is not run, and no advisory is counted against the item.
7. **A Node root beside a crate.** Given a Node target at the root and a Rust crate with its `Cargo.lock` in a subfolder, when an item changes only that `Cargo.lock`, then no audit is planned on the Node target.
8. **A cargo root beside a Node package.** Given a cargo target at the root and `web/package.json`, when an item changes only `web/package.json`, then no audit is planned on the cargo target.
9. **An item that ignores its own advisory.** Given an item that adds a vulnerable crate to the lockfile and adds its id to `.cargo/audit.toml`, when the gates run, then the deps line fails for that id.
10. **A library that does not commit its lockfile.** Given a crate whose `Cargo.lock` git ignores, when an item changes its `Cargo.toml`, then no audit runs, and the reason says git ignores the lockfile: on the standard route the audit is left out with that reason, on the full route the line is unavailable with it.

## Design

### The flow

1. Planning decides which cargo targets get a deps line ("Who audits", "What plans it").
2. At the first cargo deps line of a run, the engine makes the run's own folder and clones the advisory database into it with git ("The advisory database").
3. For each cargo deps line, the engine copies the lockfile, now and at the base commit, into two folders of that run's folder, and runs cargo-audit in each; cargo-audit is told not to fetch (`--no-fetch`, `--no-yanked`), which is what keeps it off the network, not a sandbox ("The two runs", "No project configuration").
4. The reader takes the vulnerability ids out of each report ("The reader").
5. The verdict compares the two sets ("The verdict").
6. When the run ends, its folder is removed.

A run is one of three: a gate run of an item (`crew gate run`), a todo's gate (`crew task <id> gate`), and `crew audit` of a whole codebase. Each makes its own folder and clones once, whatever the number of its cargo lines. `crew audit` has no base commit: it does step 3 for the working tree's lockfile alone, and its verdict lists every advisory.

### Terms

- `<id>`: the work item's id.
- `<where>`: one path segment the engine already makes for a gate's log name: the target's path with each run of characters that are not letters or digits made one underscore (`_` for the root, `backend_api` for `backend/api`), with `-<stack>` added where two targets share a path (`runOneGate`, `packages/engine/src/gates.ts`). It never holds a slash; the relative path to the database below depends on that.
- A cargo target: a target of the profile whose `packageManager` is `cargo` (the core's `rust` stack and a pack's stack that extends it, such as `laravel-rust`).
- A lockfile git keeps: a regular file `Cargo.lock` in the target's own folder, of 16 MB at most, that git does not ignore (`git check-ignore`). A symbolic link, a file git ignores, or a file over 16 MB is not one. A file not yet committed is one. The 16 MB cap is the gate's own: no lockfile cargo writes comes near it, and the gate copies the file whole.
- `<run>`: the run's own folder name, the engine's process id and the time, `<pid>-<milliseconds>`.

### Who audits

A cargo target with a lockfile git keeps.

A cargo target with none is a workspace's member when three things hold: another cargo target of the profile covers its path and has a lockfile git keeps; that target's `Cargo.toml` makes it a workspace root; its own `Cargo.toml` does not. A workspace root is what the Rust detector already reads as one, by the same function (`isWorkspaceRoot`, `packages/engine/src/detect/rust.ts`): a `[workspace]` table, any table under it such as `[workspace.package]`, or the key `workspace.members = …` or `workspace = { … }` before the first table. The detector runs the gates with `--workspace` on that answer, so the audit and the gates never disagree about one manifest. The nearest such target is its owner. A member:

- is never planned; the rule is checked before the route and before `policy.requiredGates`;
- is listed as left out on every route, by `auditsLeftOut`, with the sentence `deps (<target>) not planned: its dependencies are locked in <owner>/Cargo.lock, so its audit belongs to the target <owner>` (`./Cargo.lock` and `.` for the root).

The entry `auditsLeftOut` already returns, for an audit that cannot run on the standard route, keeps its own sentence.

A cargo target with none and no such owner follows the rule the other stacks have for a missing lockfile (`depsAuditCommand` returns a reason; the standard route leaves the audit out, the full route runs it to an unavailable line). The reason is one of four, each left out on the standard route and unavailable on the full route, and none reaching cargo-audit: `no lockfile`; `Cargo.lock is ignored by git: no lockfile is committed`; `Cargo.lock is not a regular file`; `Cargo.lock is larger than 16 MB and is not read: check that it is the lockfile cargo wrote`.

### What plans it

For a cargo target, deps is planned when the change holds a path the target covers whose basename is `Cargo.toml` or `Cargo.lock`, or when the policy requires deps. The other stacks' manifest list (`MANIFESTS`) does not plan deps on a cargo target, and the two Cargo names are not added to it, so they plan nothing on a target of another stack.

Planning asks whether the tool is on PATH. `plannedGates` and `auditsLeftOut` take the environment as a last parameter, the process's by default, and pass it to `depsAuditCommand`, so a test names the PATH each assertion runs with.

### The advisory database

The engine fetches the database itself, with git; cargo-audit never reaches the network.

- Place: `.crew/local/audit-run/<id>/<run>/advisory-db`, inside the run's own folder. The engine's `.crew/.gitignore` lists `local/` (`packages/engine/src/state.ts`), so it is never committed.
- No lock is needed and none is taken: a gate run holds no lock (`crew gate run` writes a marker, `packages/engine/src/running.ts`), so two runs of one item can overlap. Each has its own folder, so neither reads or removes the other's.
- The clone: `git clone --depth 1 https://github.com/rustsec/advisory-db.git advisory-db`, once per run, read by every cargo line of that run. Measured on 2026-12-16: 1.5 seconds, 8.1 MB.
- Git runs with `GIT_TERMINAL_PROMPT=0` and `-c core.hooksPath=/dev/null`, and with `GIT_DIR`, `GIT_WORK_TREE` and `GIT_INDEX_FILE` taken out of its environment: it asks nothing, runs no hook, and is not pointed at another repository by a hook that started the engine. The user's own git configuration (a proxy, an `insteadOf` rule) applies, as it does to every git the person runs.
- Bound: two minutes for the clone, a figure chosen for this item; past it git's process group is killed.
- The engine runs git from its own process, not as a confined command, so under a journey's confinement the write to `.crew/local/` is the engine's. Confined commands cannot write under `.crew/` (`packages/engine/src/confine.ts`, `protectedPaths`).
- A clone that fails (no network, a non-zero exit, the bound, any error) makes every cargo deps line of that run unavailable, and cargo-audit is not run.
- The database's commit is read by the engine with `git rev-parse HEAD` in that folder (cargo-audit's report gives `last-commit: null` when it did not fetch; measured).
- The run's folder is removed when the run ends, whatever its outcome. A run that was killed leaves its folder; the next run of any item removes every run folder under `.crew/local/audit-run/` that is older than one hour and whose process, named in the folder, is no longer running, before it makes its own.

### The two runs

Both run in folders the engine writes, never in the project's folder:

- `.crew/local/audit-run/<id>/<run>/<where>/current` holds a copy of the target's `Cargo.lock` from the working tree;
- `.crew/local/audit-run/<id>/<run>/<where>/base` holds `Cargo.lock` as it was at the item's base commit.

Each holds nothing else. The command, the same string in both, with the folder as its working directory:

`cargo-audit audit --json --no-fetch --no-yanked --file Cargo.lock --db ../../advisory-db`

The path to the database is the same for every target, since both folders sit two levels under the run's folder. The command's environment sets `CARGO_HOME` and `HOME` to an empty folder the engine makes beside the two (`…/<where>/cargo-home`).

Measured on cargo-audit 0.23.0 (2026-12-16): with `--no-fetch`, `--no-yanked` and a database made by `git clone --depth 1`, the tool gives its report with every file write denied by a sandbox profile; without `--no-yanked` and with no network it prints `couldn't check if the package is yanked` and still gives its report.

### No project configuration

cargo-audit reads `.cargo/audit.toml` from its working directory and `audit.toml` from `CARGO_HOME` or `~/.cargo` (measured: each of the three changed the verdict; a parent folder's file did not; with `CARGO_HOME` empty, a `~/.cargo/audit.toml` changed nothing). Those files can ignore an advisory, name another database, turn the fetch off, set a severity threshold or filter by target. The gate reads none of them.

A person's standing ignore list needs no reading: an advisory in the lockfile at the base commit is known before and fails nothing. An advisory the item introduces fails the line whatever any ignore list says. The person who accepts it skips that line by their own decision, on record: `crew skip <id> deps --target <path> --reason "<why>"` (item 2026-12-16-003), where the policy allows the skip.

### The reader

`parseAudit("cargo-audit", text)` reads the document that holds an object `vulnerabilities` with an array `list`, and takes `advisory.id` of each entry when it matches `RUSTSEC-<4 digits>-<4 digits>`. It reads no other key: `warnings`, `url` and `aliases` are not walked. The report is unreadable when no such document exists, when an entry of `list` yields no id, or when `vulnerabilities.found` is true and no id was read.

### The verdict

In this order. "(log)" is the path of the log that holds the command's output.

| Case | Verdict |
| :- | :- |
| the database could not be cloned | unavailable: `the advisory database could not be fetched from github.com/rustsec/advisory-db (log: <path>): check the network, then run the gate again`; cargo-audit is not run |
| current run: past the gate's timeout | fail, `timed out`, as for every gate |
| current run: not timed out, exit 126, 127 or no exit | unavailable, with the fixed reason `noResultReason` gives every gate |
| current run: no readable report, exit 2 | unavailable: `cargo-audit could not read Cargo.lock or write its report (exit 2, log: <path>): update cargo-audit or regenerate the lockfile` |
| current run: no readable report, another exit | unavailable: `cargo-audit gave no report (log: <path>): run the gate again` |
| the item has no base commit | every advisory counts; with at least one, a fail whose reason holds `the base commit could not be audited, so every advisory counts`; with none, a pass |
| `Cargo.lock` absent from the base commit | every advisory is the item's (ADR 0006); the reason holds `Cargo.lock is not in the base commit` |
| the base commit's `Cargo.lock` is larger than 16 MB | unavailable: `the base commit's Cargo.lock is larger than 16 MB and is not read: run the gate again once the item's base holds the lockfile cargo wrote`; the baseline run is not made |
| baseline run: no readable report, no exit, or past the timeout | unavailable: `the base commit's Cargo.lock could not be audited (log: <path>): run the gate again` |
| both readable | fail for each id absent from the baseline, pass otherwise, as for every tool |

A judged line carries a note, kept in the record beside its advisories: `Cargo.lock is unchanged since the base commit` when the two lockfiles are the same text, `Cargo.lock is not in the base commit` in that case, and always `advisory-db <first 12 characters of the database's commit>`, joined with `; `. The line's reason ends with the note. The delivery report's deps row and `crew audit`'s row print the note after the count they already print, so a person reads which database judged the line.

The comparison of the two sets and its count sentence (`N new: …; N known before`) are one function, used for cargo-audit and for the six other tools.

For the six other tools nothing changes: an unreadable report is judged by its exit code and an unreadable baseline counts every advisory.

## Alternatives considered

| Alternative | Why not |
| :- | :- |
| Search the nearest ancestor's `Cargo.lock` for every Rust target | One lockfile audited once per member, the baseline's path broken, a nested crate inheriting an unrelated lockfile. |
| `cargo audit` through the cargo proxy, with no `--file` | With a `Cargo.toml` and no lockfile it runs `cargo update`; a `rust-toolchain.toml` makes rustup install a toolchain first. |
| The shared reader with RUSTSEC added to its pattern | It would count `warnings` and key an advisory by an alias in its `url`. |
| cargo-audit fetches the database itself | `~/.cargo/advisory-db` is not writable under confinement; `.crew/` is a protected path for a confined command. A fetch per run gives two database states, and a cut clone leaves a folder no rerun repairs. |
| One database per checkout or per item, refreshed with `git fetch` | Two runs would write one folder at once, since a gate run takes no lock; a fetch killed at the bound leaves git lock files that block every later fetch. A clone per run costs 1.5 seconds. |
| A lock around the clone and the audit | The engine's lock is synchronous and treats a lock older than ten seconds as abandoned (`packages/engine/src/lock.ts`); an audit runs longer. A folder per run needs none. |
| Read `[workspace] members` to tell a member | It needs a TOML reader and glob matching in a dependency-free engine; whether the covering manifest is a workspace root decides, and `exclude` is a named limit. |
| A pattern of the audit's own for a workspace root | The Rust detector already reads one, and a second reading would disagree with it for `[workspace.package]` alone or a dotted key (`conclave/lead-architects-reply.md` R-1). |
| Open the database's folder to confined commands | A project's test code runs under the same profile before deps and could plant a database. |
| Run in the target's folder and honour `.cargo/audit.toml` | The item can write the file: it could ignore the advisory it adds, name an empty database, or filter the report. |
| Take the ignore list from the base commit's `.cargo/audit.toml` | It needs a TOML reader in a dependency-free engine, and adds nothing: an advisory locked at the base is already known before. |
| Audit a `Cargo.lock` git ignores, with every advisory counted | Every item touching `Cargo.toml` in a library would fail for debt it did not add. |
| "No report is unavailable" for every tool | It changes ADR 0006's rule for six tools outside this item's request. |
| Plan the audit on `Cargo.lock` changes alone | A `Cargo.toml` change with no lockfile update would plan nothing and say nothing. |
| osv-scanner for every lockfile | A new tool for every stack and a new baseline model. |
| List warnings as composer's abandoned packages are listed | A second list in the report and its own tests; a later item. |

## Acceptance criteria

The numbers are the engine's. AC-1 to AC-8 were round 1's; AC-9, AC-15, AC-16, AC-18, AC-19, AC-21 and AC-22 were the leads' rounds', and AC-24, AC-25 and AC-27 round 1's of the document review; each was removed before any record named it and is replaced below.

- AC-10: with a faked `cargo-audit` on the given PATH, a change to a `Cargo.toml` or a `Cargo.lock` plans deps on the cargo target that holds the lockfile on both routes; with none on the given PATH the standard route leaves it out with the install reason and the full route plans it; with a Node target at the root and a crate with its `Cargo.lock` in a subfolder, a change to that `Cargo.lock` plans no deps on the root; with a cargo target at the root, a change to `web/package.json` alone plans no deps on it; a Go target is planned and answered as before.
- AC-11: a cargo target with no lockfile under a cargo target that holds one is not planned on the standard route, on the full route, or with `requiredGates: ["deps"]`, and `auditsLeftOut` lists it on each of the three with the sentence that names the ancestor's lockfile and target; a cargo target with no lockfile and no such ancestor is left out on the standard route and planned on the full route with `no lockfile`.
- AC-12: `parseAudit("cargo-audit", …)`, given the measured report shape (an entry whose `url` names a GitHub issue and whose `aliases` hold a CVE and a GHSA), returns the RUSTSEC id alone; it returns none of the ids under `warnings`; it is unreadable for text with no such document, for an entry with no id, and for `found: true` with an empty list.
- AC-13: with a faked `cargo-audit` and a local git repository as the database's origin, a gate run fails the deps line for an id the working tree's lockfile has and the base commit's lacks, naming it as new, and passes with `known before` for an id both have; each run's working directory held `Cargo.lock` and no other file (the working tree's in one, the base commit's in the other), both were given `--no-fetch`, `--no-yanked`, `--file Cargo.lock` and the same `--db`, and both had `CARGO_HOME` set to an empty folder under `.crew/local/`.
- AC-14: a project's `.cargo/audit.toml` reaches neither run's working directory, and an item that adds an id to the lockfile and to that file's ignore list still fails the deps line for the id.
- AC-17: the reason of a judged line ends with `advisory-db` and the first 12 characters of the database's commit; it adds `Cargo.lock is unchanged since the base commit` when the two lockfiles are the same text; with `Cargo.lock` absent from the base commit every advisory counts and the reason says `Cargo.lock is not in the base commit`.
- AC-23: for a cargo target with a lockfile git keeps and `cargo-audit` on the given PATH, `depsAuditCommand` returns the tool `cargo-audit` and the command `cargo-audit audit --json --no-fetch --no-yanked --file Cargo.lock --db ../../advisory-db`, the same for a target at the root, for one at `backend/api`, and for a pack's stack with package manager cargo; with no `cargo-audit` on the given PATH it returns the reason `cargo-audit not on PATH (cargo install cargo-audit --locked)`.
- AC-26: ADR 0006 holds a note dated 2026-12-16 with cargo-audit's command, its reader and its two rules (a current report that cannot be read is unavailable; a baseline that cannot be read is unavailable, not every advisory counting), each for cargo-audit alone; ADR 0002 holds a note of the same date that names cargo-audit, planning by the stack's own manifests for a cargo target, and the member left out on every route; `plugins/core/skills/crew/references/gate.md` names cargo-audit, says no project `audit.toml` is read, says what an unavailable line asks of the person, and says an open item that touched a Cargo file runs its gates again after the upgrade.
- AC-28: a `Cargo.lock` git ignores gives the reason `Cargo.lock is ignored by git: no lockfile is committed`, and a `Cargo.lock` that is a symbolic link gives `Cargo.lock is not a regular file`; each is left out on the standard route and unavailable on the full route, and neither reaches `cargo-audit`; a cargo target with no `Cargo.lock` gives `no lockfile`.
- AC-29: `crew audit`'s run over a codebase with a cargo target lists every advisory of its lockfile on a failed deps line with no base audited, and the line's log is the name the audit gives a deps log.
- AC-30: a current run with no readable report is unavailable, with the lockfile's sentence on exit 2 and the no-report sentence on another exit, each naming its log; a baseline run with no readable report, and one past the timeout, are unavailable with the base commit's sentence; in none of the four is an advisory counted or the line a fail; an item with no base commit and one advisory in its lockfile fails with `the base commit could not be audited, so every advisory counts`.
- AC-32: a gate run with a cargo deps line clones the origin once into a folder of its own under `.crew/local/audit-run/<id>/`, the line's note names the origin's commit, and a second gate run after a new commit at the origin names the new commit; when the origin cannot be reached the line is unavailable with the fetch sentence and its log's path and `cargo-audit` is not run; after each run, reached or not, its folder is gone; a run folder older than one hour left by a killed run is removed by the next run, and a younger one is left alone.
- AC-33: in a checkout whose `.crew/` no command may write, where `sandbox-exec` exists, a gate run judges a cargo target's deps line (a pass or a fail, never unavailable), and the database `cargo-audit` was given resolves to a path under that `.crew/`.
- AC-34: with an origin that never answers and a bound of 1.5 seconds given through `runGates`' `advisoryDb` option, git is killed at the bound, the line is unavailable with the fetch sentence, `cargo-audit` is not run and the run's folder is gone; a gate run with two cargo deps lines clones once, both lines naming the same database commit; and a todo's gate with a cargo deps line clones once and judges the line.
- AC-35: the delivery report's row of a judged cargo deps line, and `crew audit`'s row of one, each end with the line's note, `advisory-db` and the commit's first 12 characters included; an npm line's row is as before.
- AC-36: a cargo target with no lockfile whose own `Cargo.toml` holds a `[workspace]` table, and one under a covering cargo target whose `Cargo.toml` holds none, are not members (AC-11's test holds the three other forms of a workspace root, each making its lockless member left out): each follows the missing-lockfile rule (`no lockfile`, left out on the standard route, planned on the full route).
- AC-37 (observed): the existing tests of the audit, the gates and the Go and Rust detection (`gates.test.ts`, `detect-go-rust.test.ts`, `detect-profile.test.ts`) pass after the change as they passed at commit 9efc4c72 before it (90 tests), the Rust assertions of `detect-go-rust.test.ts`'s own AC-16 test excepted, which this item replaces.
- AC-38 (observed): for npm, a baseline that cannot be read still fails the line with `the base commit could not be audited, so every advisory counts`, and a current report that cannot be read is still judged by its exit code: the test that pins both passes after the change.
- AC-39: a regular `Cargo.lock` larger than 16 MB is not read: the reason is `Cargo.lock is larger than 16 MB and is not read: check that it is the lockfile cargo wrote`, the audit is left out on the standard route and unavailable on the full route, and `cargo-audit` is never called; a base commit whose `Cargo.lock` is larger than 16 MB makes the line unavailable with `the base commit's Cargo.lock is larger than 16 MB and is not read: run the gate again once the item's base holds the lockfile cargo wrote`; and a run folder older than one hour whose process, named in the folder, is still running is left alone.

AC-32's test also holds the live process's folder, which AC-39 names as a criterion: the rule came after AC-32 was recorded (`conclave/lead-qa-reply.md` R-2).

AC-37 and AC-38 were the preserve criteria AC-20 and AC-31. The engine takes no baseline for them: the item was opened at commit c0000736, and items 2026-12-16-002 and 2026-12-16-003 were committed before this one reached build, so the watched sources already differ from its base. They are recorded as observed, with that reason; the three files ran green at 9efc4c72 before any change of this item, and the test gate runs the whole suite.

## Risks and mitigations

- **Hosts.** The change needs `github.com` and nothing else. Mitigation: `--no-yanked` keeps cargo-audit off the crates.io index, and git is the only program that reaches the network.
- **No network.** The line is unavailable and the item is not proven until a run can clone. Mitigation: the sentence says so; the item is never judged against an old copy.
- **A stalled clone.** Mitigation: killed at two minutes, unavailable, and the run's folder is removed with the run.
- **A stale lockfile.** An item can add a crate to `Cargo.toml` and deliver a `Cargo.lock` that does not hold it; the audit then judges the old set. The engine cannot see this without running cargo. Mitigation, partial: the note says `Cargo.lock is unchanged since the base commit`; in a gate run that runs the build or the test gate, `cargo build` and `cargo test` (run without `--locked`) rewrite a lockfile the manifest has outrun before deps reads it. With `crew gate run --only deps`, or a build that is skipped, nothing rewrites it. What is audited is the working tree's lockfile, which a build may have rewritten and the person has yet to commit.
- **A crate a workspace excludes.** A crate with no lockfile, under a workspace root that lists it in `exclude`, is read as a member and listed as audited at the root, though the root's lockfile does not hold its dependencies. Mitigation: none in this item; such a crate normally keeps its own `Cargo.lock`, and is then audited by itself.
- **The hooks' path.** Planning runs in the prompt, stop and session-start hooks. Asking git whether a lockfile is ignored starts one short git process per cargo target the change plans deps on. Mitigation: asked at most once per target per plan, and only for such targets; the same hooks already list the change with git.
- **Outside a journey** no command is confined, so a project's script could write the item's database between the clone and the audit, as it could write any file of the checkout. Mitigation: none in this item; a journey's confinement closes it (Goal 5).
- **Warnings.** A crate cargo-audit reports as unsound or unmaintained is a warning there and fails nothing here. Mitigation: none; a stated non-goal.
- **Pilot mode.** A deps line cannot be skipped in pilot mode (`crew skip` refuses `deps` and `secrets` there). A Rust project in pilot mode with no cargo-audit, or with a new advisory the person accepts, stays unproven on that line. Mitigation: the reason gives the install command; the rule is the one every tool has.
- **Items in flight.** After the upgrade, an open item that touched a Cargo file shows `gate deps not run`. Mitigation: `gate.md` says to run its gates again (AC-26); the release's row in `docs/releases.md` is written by the release and is not this item's text.
- **The report's format changes.** Mitigation: a report the reader does not recognise is unreadable, so the line is unavailable, never a pass.
- **Disk.** 8.1 MB while a run lasts (measured), removed at its end. Mitigation: a killed run's folder is removed by the next run once it is an hour old.
- **Rollback.** Reverting the commit restores `no audit tool for cargo`. Evidence rows with RUSTSEC ids stay readable (the record holds no tool name), and the database folders can be deleted.

## Non-Functional Requirements

- Security: the command is a fixed string; the only project input is the lockfile's text, read from a regular file and copied into a folder the engine made. cargo-audit runs with no network step, no project configuration and no user configuration, and never without `--file`. The database's origin and the clone's bound are constants in the engine; an `advisoryDb` option of `runGates`, `runTaskGate` and `runAudit` names others for a test, and no command and no environment variable sets it.
- Performance: one shallow clone per run that has a cargo deps line, and two local cargo-audit runs per audited lockfile.
- Tests reach no network: every test names its PATH, a faked `cargo-audit` and a local git repository as the database's origin.

## Reconciliation with the brief

Each line: the brief, then the spec, then why.

- Key Decision 3, "run in the target's folder", the database at `.crew/local/advisory-db`, fetched by cargo-audit. Spec: both runs in the engine's folders, the engine clones with git, `--no-fetch` on both. Why: `.crew/` is a protected path for a confined command (`conclave/lead-devops.md` R-1, `conclave/lead-security.md` R-1).
- Key Decision 4 and the assumption that the project's `.cargo/audit.toml` is honoured on both sides. Spec: no project or user configuration is read. Why: the item can write that file (`conclave/lead-security.md` R-2 and R-3). The lead's own remedy for R-2, the base commit's ignore list, is not taken (Alternatives considered).
- Key Decision 6, one sentence for a run with no report. Spec: one per cause (the lockfile; no report), and a third for the database that could not be fetched. Why: each cause has its own next step.
- The brief's Goal 2, never a fail for advisories the item did not add. Spec: two cases fail as every gate's do (a current run past the timeout; an item with no base commit). Why: ADR 0006 and the timeout rule are not this item's to change.
- Key Decision 1's left-out sentence and Key Decision 11's `docs/releases.md`. Spec: the sentence names the owner target; the upgrade's note goes to `gate.md`. Why: the release writes `docs/releases.md`, not an item.
- Key Decision 7, a lockfile git does not track at the base. Spec: a lockfile git ignores is no lockfile; one added by the item still counts every advisory. Why: round 1, `spec-review/round1-stage7-goldfish-design.md` F-3.
- Key Decision 8, the note `Cargo.lock did not change with Cargo.toml`. Spec: `Cargo.lock is unchanged since the base commit`, from comparing the two texts. Why: a build may have rewritten the lockfile, so only the comparison is true (`conclave/lead-security.md`, its note).
- Key Decision 9 and Goal 5 of the brief, the reason names the lockfile audited and the database's commit from the report. Spec: the target's line is the lockfile's own, so the reason does not repeat it; the commit is read by the engine with git, since the report gives none without a fetch (measured).
- The brief's "one database fetch per run of the gate". Spec: the same, one clone per gate run, shared by its cargo lines (round 1, `spec-review/round1-stage5-goldfish-zoom-out.md` F-2).

Additions: `--no-yanked` (`conclave/lead-devops.md` R-2); the two-minute bound and its proof (`conclave/lead-qa-reply.round2.md` R-1); no hook, no prompt, and `HOME` beside `CARGO_HOME` (`conclave/lead-security-reply.md` and `conclave/lead-devops-reply.md`, their notes); the left-out entry on every route (`conclave/lead-architects.md` R-1); the environment parameter of the planning functions (`conclave/lead-qa.md` R-1); the note in ADR 0002 (`conclave/lead-architects.md` R-2); a clone per run, the ignored lockfile, the regular file, `crew audit`'s criterion (round 1 of the document review); a folder per run with no lock, the note in the report, the workspace test of a member by the detector's own function (`conclave/lead-architects-reply.md` R-1), a live process's folder spared by the sweep and a lockfile over 16 MB with its own sentence, at planning and at the base commit (the leads' notes, then `conclave/lead-devops-reply.md` R-1 and `conclave/lead-qa-reply.md` R-1, AC-39), one comparison function (round 2, `spec-review/goldfish-design.md`, `spec-review/goldfish-codebase.md`, `spec-review/goldfish-zoom-out.md`).

# Plan: the deps gate audits a Rust target with cargo-audit

Builds `spec.md` of this folder, as revised after round 1 of the document review. All paths are from the repository's root. One todo in this checkout, no handed task: the phases touch the same two files.

What each phase leaves green is said at its end. `bun run check` as a whole is green only after phase 5: the test file is written first and most of its tests fail until their phase.

## Amendments after round 2 of the document review

These replace what the phases below say where the two differ. The review ended at two rounds, so they were read by no reviewer; the code review and the judge read the result.

1. **A folder per run, no shared database.** `AdvisoryDbRun` is `{ source?: AdvisoryDbSource; dir?: string; result?: Promise<AdvisoryDbResult> }`. `advisory-db.ts` exports:
   - `runDir(run, paths, workId)`: on first call, removes every folder under `.crew/local/audit-run/` (any item's) whose modification time is more than one hour old, then makes and remembers `.crew/local/audit-run/<workId>/<pid>-<Date.now()>`; later calls return it.
   - `advisoryDbOnce(run, paths, workId, logPath)`: `run.result ??=` the clone, `git -c core.hooksPath=/dev/null clone --depth 1 <origin, singleQuoted> advisory-db` with `runDir` as its working directory, `confine: null`, the bound, and an environment that is the process's with `GIT_TERMINAL_PROMPT=0` and without `GIT_DIR`, `GIT_WORK_TREE` and `GIT_INDEX_FILE`. A non-zero exit, a timeout or any thrown error gives `{ failed: true, log }`; else `{ commit: gitHead(<runDir>/advisory-db), log }`, and `"none"` as the commit is a failure. No temporary sibling, no rename.
   - `endAdvisoryDbRun(run)`: removes `run.dir` (recursive, force) when it was made; never throws.
   `runGates`, `runTaskGate` and `runAudit` each make one run object and call `endAdvisoryDbRun` in a `finally`. `runTaskGate` gains a last optional parameter `advisoryDb?: AdvisoryDbSource` for its test. `runOneGate` called with no run object makes one and ends it itself.
2. **The scratch folders** of a cargo line are `<runDir>/<where>/current`, `<runDir>/<where>/base` and `<runDir>/<where>/cargo-home`; the command's `--db ../../advisory-db` is unchanged.
3. **One comparison.** `compareAdvisories(current: string[], base: string[] | null): { known: string[]; fresh: string[]; count: string | undefined }` in `gates.ts` holds the split and the count sentence `judgeAudit` writes today (`N new: …; N known before`, `N known before this item, none introduced`), with `base === null` meaning every advisory is fresh. `judgeAudit` and `runCargoAudit` both call it. `UNBASED` is the one constant for `the base commit could not be audited, so every advisory counts`, used by both.
4. **The note.** `GateRun["advisories"]` (`types.ts`) gains `note?: string`. `runCargoAudit` sets it to the parts after the count (`Cargo.lock is unchanged since the base commit` or `Cargo.lock is not in the base commit` when they apply, then `advisory-db <12 characters>`), joined with `; `, and the line's reason is the count and the note joined with `; `. `auditStatus` (`evidence.ts`) appends `; <note>` to the text it returns when a note is set. `toAuditRun` (`audit-run.ts`) appends `; <note>` to the reason it writes when a note is set. AC-35's test asserts both rendered texts and that an npm line's row has no such suffix.
5. **A member needs a workspace.** `lockOwner` gives an owner only when the covering target's `Cargo.toml` matches `/^\[workspace\]/m` and the target's own does not. AC-36's test: (a) a root crate with `[workspace]` and a lockfile, and `crates/core/Cargo.toml` that itself holds `[workspace]` and has no lockfile; (b) a root crate with a lockfile and no `[workspace]`, and `tools/gen/Cargo.toml` with no lockfile. In each, the nested target on `standard` is left out with `no lockfile`, and on `full` is planned.
6. **Git in planning, once.** `planOf` makes one `Map<string, { path: string } | { reason: string }>` and passes it to `cargoLock` and `lockOwner`, keyed by the target's path; `cargoLock` is asked only for a cargo target whose gates hold `deps`, and for its covering cargo targets. `depsAuditCommand` called outside a plan asks git each time. The lockfile's text is read with `readRegularText` (`fs.ts`), with a cap of 16 MB; `null` from it is the reason `Cargo.lock is not a regular file` at planning and an unavailable line with that reason at the run.
7. **Tests.**
   - Every test that runs a command takes a timeout as its third argument: 60 000 ms, and 30 000 ms for the bound test.
   - AC-29 and AC-35's audit case: before `runAudit`, the profile's cargo target is given `gates = {}` and `unset = ["test"]` and the profile saved (`saveProfile`), so only deps runs and no real cargo starts.
   - AC-30's baseline timeout: the profile's cargo target is given `timeoutMs = 1500`; no gate command is invented.
   - AC-32 (replacing AC-24): each `run()` follows a change (`# touched` appended to `Cargo.toml`). (a) the deps line's `advisories.note` ends with `advisory-db` and the origin's head cut to 12; (b) after a new commit at the origin, the next run's note names the new head; (c) the origin's folder renamed away: `unavailable`, the reason matches `/^the advisory database could not be fetched from github\.com\/rustsec\/advisory-db \(log: logs\/deps-db-\d+\.txt\): check the network, then run the gate again$/`, and `calls()` gained no entry; (d) after each of the three, `.crew/local/audit-run/<id>/` holds no entry; (e) a folder `.crew/local/audit-run/other/1-1` whose times are set two hours back with `utimesSync` is gone after a run, and one made now is still there.
   - AC-33 (replacing AC-25): as AC-25 was written, and instead of the database's `.git` on disk (the run's folder is gone) it asserts that each call's `--db` argument, resolved against its `cwd`, starts with the repository's real `.crew` path.
   - AC-34 (replacing AC-27): (a) and (b) as AC-27's, with "the run's folder is gone" for (a); (c) `runTaskGate(paths, work, profile, DEFAULT_POLICY, ["Cargo.toml"], env, { origin, boundMs: 20_000 })` on the harness after a change: one `deps-db-` log, and its deps run is `pass`.
   - `calls()` returns `[]` when the fake's log file does not exist. `harness(files, options)` takes `{ origin?: string; boundMs?: number }` and returns `{ root, paths, profile, work, db, run, calls }`, `db` being the origin helper's object; `origin()` takes no argument.
   - AC-10(e): the full route's assertion is `toContain(".")`.
8. **Commands.** The typecheck is `bun run typecheck`, at the root; there is no `packages/engine/tsconfig.json`. Phase 0 leaves it failing on the names phases 1 to 4 add, and it is clean from the end of phase 4.
9. **Files added to the table:** `packages/engine/src/types.ts` (Modify: the note), `packages/engine/src/evidence.ts` (Modify: `auditStatus` prints the note).
10. **Records.** AC-26's test, like the others, gets a red before the documents are written.
11. **`runCargoAudit`'s other exits.** A run that timed out returns `durationMs: Date.now() - started`. A `Cargo.lock` that cannot be read at the run (gone, or no longer a regular file) is an unavailable line with `Cargo.lock is not a regular file`.

## Files

| File | Mark | What changes and why |
| :- | :- | :- |
| `packages/engine/src/advisory-db.ts` | Create | The engine's own clone of the RustSec database: the constants, `AdvisoryDbRun`, `advisoryDbDir`, `advisoryDbOnce`. Apart from `gates.ts` so the git mechanics have one home and one test seam. |
| `packages/engine/src/audit.ts` | Modify | `AuditToolName` gains `"cargo-audit"`. `parseAudit` gains a branch for it that calls a new function `cargoAuditReport`; the shared walker is not touched. |
| `packages/engine/src/gates.ts` | Modify | The cargo branch of `depsAuditCommand`; planning by the stack's own manifests; the member left out on every route; the environment parameter; `runCargoAudit`. |
| `packages/engine/src/audit-run.ts` | Modify | `AuditOptions` gains `env?: NodeJS.ProcessEnv` and `advisoryDb?: AdvisoryDbSource` (a test's seam; `cli.ts` gives neither). `runAudit` makes one `AdvisoryDbRun` from it before its loop and passes `options.env` and that run to each `runOneGate`, so a codebase with several cargo targets clones once. |
| `packages/engine/tests/npm-audit-rules.test.ts` | Create | AC-31's test, in a file of its own so it runs before any source change. |
| `packages/engine/tests/cargo-audit.test.ts` | Create | This item's tests, one per criterion, each title starting `2026-12-16-001 AC-n:`. |
| `packages/engine/tests/fixtures/fake-cargo-audit.mjs` | Create | The faked tool. A test puts on its PATH folder a file `cargo-audit` holding `#!/bin/sh` and `exec node <absolute path of the fixture> "$@"`, mode 755. |
| `packages/engine/tests/detect-go-rust.test.ts` | Modify | Its AC-16 test (line 391) keeps the Go case and drops the Rust entry of `cases`. Its new title: ``${ITEM} AC-16: a change to a Go manifest plans no audit, and a listed manifest changed under a root Go target plans the audit on that target on the full route alone, where no tool answers``. |
| `docs/adr/0006-gates-judge-the-item.md` | Modify | A note dated 2026-12-16 (AC-26). |
| `docs/adr/0002-dependency-audit-on-dependency-changes.md` | Modify | A note dated 2026-12-16 (AC-26). |
| `plugins/core/skills/crew/references/gate.md` | Modify | The dependency audit's bullet (line 16) gains the cargo-audit sentences (AC-26). |
| `README.md` | No change | Line 223 describes release 0.3.0's audit, `composer audit` included: a past release's note, left as written. |
| `docs/releases.md` | No change | Its row is written by the release (`scripts/release.ts`), not by this item. |
| `plugins/core/dist/crew.mjs` | Modify | Rebuilt with `bun run build`. |

## Phase 0: the test file, the fixture and the module's constants

1. `advisory-db.ts` is created with its two constants and its types only (phase 3 fills the functions), so the test file's import resolves:

```
export const ADVISORY_DB_ORIGIN = "https://github.com/rustsec/advisory-db.git";
export const ADVISORY_DB_BOUND_MS = 120_000;
export interface AdvisoryDbSource { origin: string; boundMs: number }
export type AdvisoryDbResult = { commit: string; log: string } | { failed: true; log: string };
export interface AdvisoryDbRun { source?: AdvisoryDbSource; result?: Promise<AdvisoryDbResult> }
```

2. `fake-cargo-audit.mjs`: appends one JSON line to the file named by the environment variable `FAKE_CARGO_AUDIT_LOG` holding `args` (its arguments), `cwd`, `names` (the sorted names in its working directory), `lock` (the text of `Cargo.lock` there), `cargoHome` and `home` (the two variables), and `homeNames` (the sorted names in `CARGO_HOME`). Then it reads `Cargo.lock` in its working directory: a line `# exit <n>` makes it print nothing and exit n; a line `# garbage` makes it print `not json` and exit 1; a line `# sleep` makes it wait 30 seconds; otherwise each `RUSTSEC-dddd-dddd` in the lockfile becomes one `vulnerabilities.list` entry `{ advisory: { id, url: "https://github.com/x/y/issues/1", aliases: ["CVE-2020-0001", "GHSA-aaaa-bbbb-cccc"] }, package: { name: "x" } }`, with `found` and `count` to match, `database: { "advisory-count": 1, "last-commit": null }`, `warnings: {}`, one line of JSON, exit 1 when any id and 0 when none.
3. `cargo-audit.test.ts` is written whole, with the tests the phases below describe.

Helpers of the test file, all from `packages/engine/tests/helpers.ts` (`childEnv`, `git`, `makeRepo`, `repoPaths`, `tempDir`, `testEnv`, `write`) as `gates.test.ts` imports them, plus three of its own:

- `fakeBin()`: a temp folder holding the `cargo-audit` wrapper; returns its path.
- `origin(ids...)`: `makeRepo({ "README.md": "db" })`, returns `{ url: "file://" + root, root, head: () => git(root, "rev-parse", "HEAD").trim() }`.
- `harness(files, options)`: `root = makeRepo(files)`; `paths = repoPaths(root, testEnv())`; `{ profile } = ensureProfile(paths)`; `work = createWork(paths, "chore")`; `work.route = "full"`; returns those and `run = () => runGates(paths, work, profile, DEFAULT_POLICY, { only: ["deps"], env: { ...childEnv(), PATH: fakeBin + ":" + process.env.PATH, FAKE_CARGO_AUDIT_LOG: <a temp file outside the repository> }, advisoryDb: { origin: <the origin's url>, boundMs: 20_000 } })` and `calls()`, the fake's log parsed.

The crate every harness starts from: `Cargo.toml` = `[package]\nname = "app"\nversion = "0.1.0"\nedition = "2021"\n`, `Cargo.lock` = `version = 3\n`, `src/lib.rs` = `pub fn f() {}\n`. An advisory enters a lockfile as a comment line `# RUSTSEC-2020-0001`. A change that must plan deps and leave the lockfile as it is appends `# touched\n` to `Cargo.toml`.

Leaves green: `bun x tsc --noEmit -p packages/engine` (the typecheck `bun run check` runs) fails only on names phases 2 to 4 add; nothing else is claimed.

## Phase 1: the reader (AC-12)

`audit.ts`:

```
cargoAuditReport(documents: unknown[]): AuditReport
  doc = the first document that is an object whose `vulnerabilities` is an object whose `list` is an array
  no such doc                                -> UNREADABLE
  for each entry of list: id = entry.advisory.id when it is a string matching /^RUSTSEC-\d{4}-\d{4}$/
  an entry with no such id                   -> UNREADABLE
  vulnerabilities.found === true and no id   -> UNREADABLE
  -> { readable: true, advisories: the ids in order with no duplicate, abandoned: [] }
```

`UNREADABLE` is `{ readable: false, advisories: [], abandoned: [] }`, the value `parseAudit` returns today for text that is not JSON. `parseAudit("cargo-audit", text)` returns `cargoAuditReport(parseJson(text) ?? [])` before the shared walk.

Test AC-12: the fixture is the measured report as one line of JSON: `vulnerabilities: { found: true, count: 1, list: [{ advisory: { id: "RUSTSEC-2020-0071", url: "https://github.com/time-rs/time/issues/293", aliases: ["CVE-2020-26235", "GHSA-wcg3-cvx6-7396"] } }] }`, `warnings: { unmaintained: [{ advisory: { id: "RUSTSEC-2021-0139" } }] }`. Assertions: advisories equal `["RUSTSEC-2020-0071"]`; unreadable for `"error: x"`, for `{}`, for a list entry `{ advisory: {} }`, and for `found: true` with `list: []`; readable with no advisory for `found: false, list: []`; the fixture preceded by a line `warning: x` is read the same.

Leaves green: AC-12's test.

## Phase 2: the resolver and the planning (AC-10, AC-11, AC-23, AC-28)

`gates.ts`:

1. Constants: `CARGO_MANIFESTS = new Set(["Cargo.toml", "Cargo.lock"])`; `CARGO_AUDIT_COMMAND = "cargo-audit audit --json --no-fetch --no-yanked --file Cargo.lock --db ../../advisory-db"`.
2. `isCargo(target) = target.packageManager === "cargo"`.
3. `cargoLock(target, root): { path: string } | { reason: string }`: `file = join(root, target.path, "Cargo.lock")`; `lstatSync` throws: `no lockfile`; not `isFile()`: `Cargo.lock is not a regular file`; `git check-ignore -q -- <target.path>/Cargo.lock` run in `root` with `execFileSync` (`stdio: "ignore"`) returns exit 0: `Cargo.lock is ignored by git: no lockfile is committed` (exit 1, any other exit, and a folder that is no git repository all mean not ignored); else `{ path: file }`.
4. `depsAuditCommand`, a new branch placed first: when `isCargo(target)`: `cargoLock` gives a reason: return it; no `cargo-audit` on the given PATH: `{ reason: "cargo-audit not on PATH (cargo install cargo-audit --locked)" }`; otherwise `{ command: CARGO_AUDIT_COMMAND, tool: "cargo-audit", files: ["Cargo.lock"] }`. `ResolvedAudit` gains no field: the run branches on `tool === "cargo-audit"`.
5. `covers` moves above `gatesForTarget`. In `gatesForTarget`, the line `if (manifestChanged(changed)) gates.push("deps")` becomes: for a cargo target, push when `changed.some((p) => covers(target, p) && CARGO_MANIFESTS.has(basename(p)))`; for any other target, as today.
6. `AuditLeftOut` gains `auditedAt?: string`, the owner target's path.
7. `lockOwner(target, profile, root)`: for a cargo target whose `cargoLock` gives a reason, the cargo target of the profile with the longest path that is not `target`, covers `target.path`, and whose `cargoLock` gives a path; else undefined.
8. `planOf` gains a last parameter `env: NodeJS.ProcessEnv = process.env`, passed to `depsAuditCommand`. In its loop over a target's gates, before the `member` check: when `gate === "deps"` and `lockOwner` gives an owner, push to `leftOut` `{ target: target.path, stack when shared, reason: "its dependencies are locked in <owner>/Cargo.lock, so its audit belongs to the target <owner>", auditedAt: owner.path }` (`./Cargo.lock` and `.` when the owner is the root) and `continue`.
9. `plannedGates` and `auditsLeftOut` gain the same last parameter and pass it on. `planNote(entry)`: with `auditedAt`, the sentence is `deps (<where>) not planned: <reason>`; without, the sentence it writes today. `auditsLeftOut`'s comment says the entry with `auditedAt` is returned on every route.
10. `runGates` passes `options.env` to `planOf`; `runTaskGate` passes its `env` to `plannedGates`. `assess` (line 1113) and `planNotesFor` (line 442) keep calling without it, on purpose: they run in the `crew` command's own process, whose PATH is the one the gates ran with, and take no environment today.

Tests. Each builds a temp folder with `write` and `detectProfile`, as `detect-go-rust.test.ts` does, and names its PATH: `withTool = { ...childEnv(), PATH: fakeBin }`, `without = { ...childEnv(), PATH: <an empty temp folder> }`. `deps(route, changed, env, policy = DEFAULT_POLICY)` is `plannedGates(route, profile, policy, changed, root, env)` filtered to deps and mapped to targets.

- AC-23: (a) a crate at the root; (b) a Node root with a crate at `backend/api`; (c) a target object `{ ...the root crate's target, stack: "laravel-rust" }`. For each, `depsAuditCommand(target, root, withTool)` equals `{ command: "cargo-audit audit --json --no-fetch --no-yanked --file Cargo.lock --db ../../advisory-db", tool: "cargo-audit", files: ["Cargo.lock"] }`, the command written out in the test; with `without`, the install reason.
- AC-28: these folders are git repositories (`makeRepo`). (a) `.gitignore` holds `Cargo.lock`: the ignored reason, with either PATH. (b) `Cargo.lock` is a symbolic link to `real.lock`: the regular-file reason. (c) no `Cargo.lock`: `no lockfile`. For each: `deps("standard", ["Cargo.toml"], withTool)` is empty and `auditsLeftOut("standard", …)` holds the reason; `deps("full", …)` equals `["."]`; a full-route `runGates` (the harness) gives the line `unavailable` with the reason and the fake's log is empty.
- AC-10: (a) a root crate, `withTool`: `["Cargo.toml"]` and `["Cargo.lock"]` each plan `["."]` on `standard` and on `full`. (b) the same, `without`: `standard` plans none and `auditsLeftOut` gives the install reason; `full` plans `["."]`. (c) root `package.json` with `package-lock.json`, and `crate/Cargo.toml` with `crate/Cargo.lock`, `withTool`: changed `["crate/Cargo.lock"]` plans `["crate"]` on both routes. (d) a root crate, `web/package.json` with `web/package-lock.json`, PATH holding the fake and a file `npm` (`pathWith("npm")`'s form): changed `["web/package.json"]` plans `["web"]` on both routes. (e) a root `go.mod` with `go.sum` beside `web/package.json`, `without`: changed `["go.mod"]` plans none on both routes; `depsAuditCommand` of the Go target equals `{ reason: "no audit tool for go" }`; changed `["web/package.json"]` plans `.` on `full` and not on `standard`.
- AC-11: a root crate that is a workspace (`[workspace]\nmembers = ["crates/core"]\n` added to its `Cargo.toml`) with `Cargo.lock`, and `crates/core/Cargo.toml` with no lockfile, `withTool`, changed `["crates/core/Cargo.toml"]`: `deps` equals `["."]` on `standard`, on `full`, and on `standard` with `{ ...DEFAULT_POLICY, requiredGates: [...DEFAULT_POLICY.requiredGates, "deps"] }`; `auditsLeftOut` on each of the three equals `[{ target: "crates/core", reason: "its dependencies are locked in ./Cargo.lock, so its audit belongs to the target .", auditedAt: "." }]`. Then a Node root (`package.json`) with `lib/Cargo.toml` and no lockfile, changed `["lib/Cargo.toml"]`: `standard` plans none and `auditsLeftOut` holds `{ target: "lib", reason: "no lockfile" }`; `full` plans `["lib"]`.

Leaves green: the tests of AC-10, AC-11, AC-12, AC-23, and AC-28 but for its `runGates` assertions (phase 4).

## Phase 3: the database (AC-24, AC-27)

`advisory-db.ts`, added to phase 0's constants. `singleQuoted` is imported from `./shell-words.ts`; no new quoting is written.

```
advisoryDbDir(paths, workId) = join(paths.crewDir, "local", "audit-base", workId, "advisory-db")

advisoryDbOnce(run: AdvisoryDbRun, paths, workId, logPath): Promise<AdvisoryDbResult>
  run.result ??= cloneAdvisoryDb(paths, workId, logPath, run.source)
  return run.result

cloneAdvisoryDb(paths, workId, logPath, source = { origin: ADVISORY_DB_ORIGIN, boundMs: ADVISORY_DB_BOUND_MS })
  try:
    dir = advisoryDbDir(paths, workId); parent = dirname(dir); mkdir parent (recursive)
    remove every entry of parent whose name starts "advisory-db.tmp-" (recursive, force)
    tmp = `${dir}.tmp-${process.pid}`
    result = await runCommand(
      `git -c core.hooksPath=/dev/null clone --depth 1 ${singleQuoted(source.origin)} ${singleQuoted(tmp)}`,
      { cwd: parent, timeoutMs: source.boundMs, logPath,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, confine: null })
    result.exit !== 0 or result.timedOut -> remove tmp (recursive, force); return { failed: true, log }
    remove dir (recursive, force: a file, a folder, or nothing); rename tmp to dir
    commit = gitHead(dir)                       // fingerprint.ts
    commit === "none" -> { failed: true, log }
    -> { commit, log }
  catch (any error): remove tmp (recursive, force), ignoring an error of that removal; -> { failed: true, log }
```

`log` in the result is `logPath` made relative to the item's folder, the form `GateRun.log` has. `confine: null` is why the write lands under `.crew/` in a journey: the engine's own step, as `git show` is. `runCommand` kills the process group at the bound.

Tests, on the harness:

- AC-24: (a) after `run()`, `git -C <advisoryDbDir> rev-parse HEAD` equals the origin's head. (b) a second commit at the origin, `run()` again: it equals the new head. (c) the origin's folder renamed away, `run()`: the deps line is `unavailable`, its reason equals the fetch sentence with the clone log's path, `calls()` has gained no entry, and the database folder of (b) is still on disk. (d) a fresh harness whose database path is first written as a plain file, then one as a folder holding one file and no `.git`: after `run()` each is a clone at the origin's head. (e) a folder `advisory-db.tmp-1` holding a file, made beside the database path before `run()`: gone after it.
- AC-27: (a) `Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {}, open() {} } })`, origin `http://127.0.0.1:<port>/x.git`, `boundMs: 1500`: `run()` resolves in under 15 seconds, the line is `unavailable` with the fetch sentence, `calls()` is empty, and the item's `audit-base/<id>/` holds neither `advisory-db` nor a name starting `advisory-db.tmp-`. The listener is stopped in a `finally`. (b) a repository with two crates, `a/` and `b/`, each with `Cargo.toml` and `Cargo.lock`, both manifests changed, the good origin: the item's `logs/` holds exactly one file whose name starts `deps-db-`, and the two deps lines' reasons end with the same `advisory-db <12 characters>`.

Leaves green: nothing more until phase 4 calls these functions; the typecheck is clean.

## Phase 4: the run and the verdict (AC-13, AC-14, AC-17, AC-25, AC-29, AC-30)

`gates.ts`:

1. `runOneGate` gains a last optional parameter `advisoryDb?: AdvisoryDbRun`. `runGates`' options gain `advisoryDb?: AdvisoryDbSource`; `runGates` makes `const dbRun: AdvisoryDbRun = { source: options.advisoryDb }` once and passes it to every `runOneGate`. `runTaskGate` makes `{}` once and passes it. `audit-run.ts` makes `const dbRun: AdvisoryDbRun = { source: options.advisoryDb }` before its loop and passes `options.env` as the tenth argument and `dbRun` as the last. `cli.ts` gives no `advisoryDb`.
2. In `runOneGate`, the two lines that compute `where` (today at 680 to 681) move up, before the `if (gate === "deps")` block; the value is unchanged (`_` for the root). In that block, after `audit = found`: `if (found.tool === "cargo-audit") return runCargoAudit(paths, work, target, base, where, env, logName, advisoryDb ?? {})`. Every other line of the function is as today.
3. Four sentences as functions beside `CARGO_AUDIT_COMMAND`, each returning the spec's text with the log's path in place:

```
FETCH(log)    = `the advisory database could not be fetched from github.com/rustsec/advisory-db (log: ${log}): check the network, then run the gate again`
LOCKFILE(log) = `cargo-audit could not read Cargo.lock or write its report (exit 2, log: ${log}): update cargo-audit or regenerate the lockfile`
NOREPORT(log) = `cargo-audit gave no report (log: ${log}): run the gate again`
BASE(log)     = `the base commit's Cargo.lock could not be audited (log: ${log}): run the gate again`
UNBASED       = "the base commit could not be audited, so every advisory counts"
```

4. `runCargoAudit(paths, work, target, base, where, env, logName, dbRun): Promise<GateRun>`:

```
started = Date.now(); stamp = started
log     = logName ?? `logs/deps-${where}-${stamp}.txt`
dbLog   = logName ? logName.replace(/\.txt$/, "-db.txt")   : `logs/deps-db-${stamp}.txt`
baseLog = logName ? logName.replace(/\.txt$/, "-base.txt") : `logs/deps-base-${where}-${stamp}.txt`
abs(l)  = join(workDir(paths, work.id), l)
shell   = { ...base, command: CARGO_AUDIT_COMMAND, commandSource: "detected", confirmed: true }
unavailable(reason, extra = {}) = { ...shell, ...extra, status: "unavailable", reason,
                                    durationMs: Date.now() - started }

db = await advisoryDbOnce(dbRun, paths, work.id, abs(dbLog))
db.failed -> unavailable(FETCH(db.log))

scratch = join(paths.crewDir, "local", "audit-base", work.id, where)
remove scratch (recursive, force); make scratch/current, scratch/base, scratch/cargo-home
lockNow = text of join(paths.root, target.path, "Cargo.lock"); write scratch/current/Cargo.lock
runEnv  = { ...(env ?? process.env), CARGO_HOME: scratch/cargo-home, HOME: scratch/cargo-home }
first   = await runCommand(CARGO_AUDIT_COMMAND, { cwd: scratch/current,
            timeoutMs: gateTimeoutMs(target, "deps"), logPath: abs(log), env: runEnv })
run     = { ...shell, exit: first.exit, log, tail: first.tail,
            status: first.exit === 0 && !first.timedOut ? "pass" : "fail" }

first.timedOut            -> { ...run, status: "fail", reason: "timed out", durationMs }
gaveNoResult(first)       -> unavailable(first.refused ?? noResultReason(first.exit), run's exit, log, tail)
report = parseAudit("cargo-audit", readTextQuietly(abs(log)) ?? first.tail)
!report.readable && first.exit === 2 -> unavailable(LOCKFILE(log), run's exit, log, tail)
!report.readable                     -> unavailable(NOREPORT(log), run's exit, log, tail)

suffix = `advisory-db ${db.commit.slice(0, 12)}`
ids    = report.advisories

case A, work.baseCommit is null:
   fresh = ids; known = []; baselined = false
   parts = [ ids.length ? `${ids.length} new: ${ids.join(", ")}; ${UNBASED}` : null, suffix ]
case B, lockBase = gitShowFile(paths.root, work.baseCommit, rel) is null
        (rel = "Cargo.lock" at the root, else `${target.path}/Cargo.lock`):
   fresh = ids; known = []; baselined = true
   parts = [ ids.length ? `${ids.length} new: ${ids.join(", ")}` : null,
             "Cargo.lock is not in the base commit", suffix ]
case C, otherwise:
   write scratch/base/Cargo.lock = lockBase
   second = await runCommand(CARGO_AUDIT_COMMAND, { cwd: scratch/base, same timeout,
              logPath: abs(baseLog), env: runEnv })
   baseReport = parseAudit("cargo-audit", readTextQuietly(abs(baseLog)) ?? second.tail)
   second.timedOut || gaveNoResult(second) || !baseReport.readable
                          -> unavailable(BASE(baseLog), run's exit, log, tail)
   known = ids in baseReport.advisories; fresh = the rest; baselined = true
   count = fresh.length
             ? `${fresh.length} new: ${fresh.join(", ")}${known.length ? `; ${known.length} known before` : ""}`
             : known.length ? `${known.length} known before this item, none introduced` : null
   parts = [ count, lockBase === lockNow ? "Cargo.lock is unchanged since the base commit" : null, suffix ]

-> { ...run, status: fresh.length ? "fail" : "pass", durationMs: Date.now() - started,
     reason: parts.filter(Boolean).join("; "),
     advisories: { current: ids.length, known: known.length, fresh, baselined } }
```

`judgeAudit` and `baselineAdvisories` are not edited: AC-20 and AC-31 hold them.

Tests, on the harness. `line()` is the run whose gate is `deps`; `head12` is the origin's head cut to 12 characters.

- AC-13: base lockfile `version = 3\n# RUSTSEC-2020-0001\n` committed; the tree's gains `# RUSTSEC-2024-0002`: status `fail`, reason equals `1 new: RUSTSEC-2024-0002; 1 known before; advisory-db <head12>`, `advisories` equals `{ current: 2, known: 1, fresh: ["RUSTSEC-2024-0002"], baselined: true }`. `calls()` holds two entries: `cwd` ends `/current` then `/base`; each `names` equals `["Cargo.lock"]`; `lock` is the tree's text then the base's; each `args` equals the command's words after the program; `cargoHome` and `home` are one path, the same in both, under `.crew/local/`; `homeNames` is empty. Then a fresh harness with the same base, `Cargo.toml` touched and `Cargo.lock` as committed: `pass`, reason `1 known before this item, none introduced; Cargo.lock is unchanged since the base commit; advisory-db <head12>`.
- AC-14: the base commit holds `.cargo/audit.toml` = `[advisories]\nignore = []\n`; the item appends `# RUSTSEC-2024-0002` to the lockfile and writes `ignore = ["RUSTSEC-2024-0002"]` into that file: `fail`, `fresh` equals `["RUSTSEC-2024-0002"]`; neither call's `names` holds `.cargo`.
- AC-17: both reasons of AC-13 end with `advisory-db <head12>`, and the pass case holds the unchanged sentence (asserted there, restated here by exact text). A repository whose first commit has `Cargo.toml` and no `Cargo.lock`, the item adding `Cargo.lock` with `# RUSTSEC-2020-0001`: `fail`, reason `1 new: RUSTSEC-2020-0001; Cargo.lock is not in the base commit; advisory-db <head12>`, `baselined: true`.
- AC-30: tree lockfile `# exit 2`: `unavailable`, reason equals `LOCKFILE` with the line's own `log`. Tree lockfile `# garbage`: `unavailable`, `NOREPORT` with its log. Base lockfile `# garbage`, the tree's `version = 3\n# RUSTSEC-2020-0001\n`: `unavailable`, reason starts `the base commit's Cargo.lock could not be audited (log: logs/deps-base-`, `advisories` undefined. Base lockfile `# sleep`, the profile's root target given `gates.deps = { command: "", source: "user", timeoutMs: 1500 }` before the run (the form `gateTimeoutMs` reads): the same sentence. `work.baseCommit = null` and a tree lockfile with one id: `fail`, reason `1 new: RUSTSEC-2020-0001; the base commit could not be audited, so every advisory counts; advisory-db <head12>`, `baselined: false`.
- AC-28, its `runGates` assertions (phase 2).
- AC-25: `test.skipIf(process.platform !== "darwin" || !existsSync("/usr/bin/sandbox-exec"))`. AC-13's pass case, run between `confineRuns({ binary: "/usr/bin/sandbox-exec", profile: '(version 1)(allow default)(deny file-write* (subpath "<realpath of the repository>/.crew"))' })` and `confineRuns(null)` in a `finally`, `FAKE_CARGO_AUDIT_LOG` outside the repository: the line is `pass`, `calls()` holds two entries, and the database's `.git` exists under the repository's `.crew/`. The profile denies what a journey's denies for this path (`protectedPaths`, `confine.ts`); the delivery names the machine.
- AC-29: the harness's repository with a committed lockfile holding `# RUSTSEC-2020-0001` and no change; `runAudit(paths, work, profile, DEFAULT_POLICY, { env: <the harness's env>, advisoryDb: { origin, boundMs: 20_000 } })`, with no `only` (`only` needs an earlier record). Asserted of the deps run in its result: status `fail`, its advisories list holds the id, its log equals `logs/audit-deps-root.txt`, and `logs/audit-deps-root-db.txt` exists in the item's folder.


Leaves green: every test of `cargo-audit.test.ts` but AC-26's; `bun x tsc --noEmit -p packages/engine`; `bun x biome check packages`.

## Phase 5: the pinned test and the documents (AC-20, AC-26)

- `detect-go-rust.test.ts`, as the Files table says.
- ADR 0006, after its last note: "Note of 2026-12-16 (item `2026-12-16-001`): a cargo target is audited with cargo-audit (`cargo-audit audit --json --no-fetch --no-yanked --file Cargo.lock --db …`), in folders the engine writes, against a database the engine clones with git; the report's `vulnerabilities.list[].advisory.id` are the advisories. For cargo-audit alone, two sentences of the Decision are narrowed: a current report that cannot be read is unavailable, since its exit 1 is both a vulnerability and a database that did not load; and a base that cannot be audited is unavailable, never every advisory counting. No project or user `audit.toml` is read."
- ADR 0002, after its last note: "Note of 2026-12-16 (item `2026-12-16-001`): with cargo-audit, a cargo target's audit is planned by a change to a `Cargo.toml` or a `Cargo.lock` the target covers, and by no other stack's manifest; the Cargo files plan no audit on another stack's target. A cargo target with no lockfile under a cargo target that holds one is planned on no route and listed with the target its audit belongs to."
- `gate.md`, appended to the dependency audit's bullet: "A Rust target is audited with cargo-audit on the folder that holds a committed `Cargo.lock`; no `audit.toml` is read, so an advisory the person accepts is skipped for that target by their decision (`crew skip <id> deps --target <path>`). A line that reads unavailable says its next step: install the tool, reach github.com, or run the gate again. After an upgrade to the version that brought this audit, an open item that touched a Cargo file runs its gates again."
- AC-26's test reads the three files and asserts: in each ADR `2026-12-16` and `cargo-audit`; in ADR 0006 `audit.toml` and `unavailable`; in ADR 0002 `Cargo.lock` and `no route`; in `gate.md` `cargo-audit`, `audit.toml`, `unavailable` and `runs its gates again`.

Leaves green: `bun run check`.

## Order and records

1. `crew tdd before <id> AC-20 -- bun test packages/engine/tests/gates.test.ts packages/engine/tests/detect-go-rust.test.ts packages/engine/tests/detect-profile.test.ts`, before any source change.
2. `npm-audit-rules.test.ts` is written: `gates.test.ts`'s fake-npm form (a file `npm` that prints `package-lock.json` and exits 1 when it holds `GHSA`), a root `package.json` and `package-lock.json`, the item on the full route. (a) the base's lockfile is `not json`, the tree's holds one GHSA advisory in the JSON shape that test uses: `fail`, reason holds `the base commit could not be audited, so every advisory counts`, `baselined: false`. (b) the tree's lockfile is `GHSA garbage`: `fail`, reason `audit report unreadable; judged by exit code`. Then `crew tdd before <id> AC-31 -- bun test packages/engine/tests/npm-audit-rules.test.ts`.
3. Phase 0. Then each behaviour criterion's red: `crew tdd red <id> AC-n -- bun test packages/engine/tests/cargo-audit.test.ts -t "2026-12-16-001 AC-n:"`.
4. Phases 1 to 5 in order, `bun test packages/engine/tests/cargo-audit.test.ts` after each.
5. A green per behaviour criterion, `crew tdd after <id> AC-20 -- <the command of step 1>`, `crew tdd after <id> AC-31 -- <the command of step 2>`, `bun run build`, `crew gate run <id>`.

## Verify

- `bun test packages/engine/tests/cargo-audit.test.ts`
- `bun run check`
- `bun run plugin:check`
- Once, on this machine, with the real cargo-audit 0.23.0 and the real origin: a script under the session's scratchpad makes a temp repository whose first commit holds the crate with `Cargo.lock` = `version = 3\n`, rewrites `Cargo.lock` to lock `time 0.1.43` (the five lines measured in the spec), and calls `runGates` with `only: ["deps"]` and no `advisoryDb`. Expected: the deps line is `fail` and its reason starts `1 new: RUSTSEC-2020-0071`. The delivery gives its output.

---

Published by `crew learn` from item `2026-12-16-001-the-deps-gate-audits-a-rust-target-with`, reviewed before the code (ADR 0019).
