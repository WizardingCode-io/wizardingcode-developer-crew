# 0020. A journey works on a mission with nobody present

- Status: accepted (the user, 2026-10-31). Extends ADR 0005, ADR 0012 and ADR 0015.
- Date: 2026-10-31

## Context

The crew runs with a person, relaying their word, or unattended, where a rule covers the decision and anything else waits. An unattended item stops on the first decision no rule covers, and a session ends at a usage limit. The user asked for a mode that lets them rest while everything keeps working on a given mission. The design is `docs/specs/2026-10-31-sp10-spec-review-and-journey-design.md`, §5 and §6.

## Decision

1. **`crew journey start "<mission>"`** runs detached `claude -p` sessions under launchd, reusing the opener and the loop's backoff. A usage limit or an error pauses and resumes.
2. **A mission splits into crew items with the same gates.** A journey weakens no gate.
3. **What no rule can decide never stops the mission and is never guessed.** The validator applies a recorded conservative default and the decision heads the report. With no default, or when it changes a gate or a risk area, or on an `ESCALATE`, the item waits and the mission moves on.
4. **The work stays on one branch.** No push, release or deploy by what the hook can read: `--allow` names push alone in this release. What a granted runner does is out of the hook's sight, so a push is also redirected in the session's environment and the report compares the remote's refs from the start. The validator still cannot waive an objection.
5. **The end is a report**: what was proven, what was not and why, the decisions taken without the person, the cost.

## Consequences

- A person returns to a branch and a report, and any decision taken without them can be reversed before it leaves the machine.
- Part of a mission can come back undone, by design: an item waiting for a decision is reported, never pushed through.
- The Mac stays on and awake. launchd makes this macOS only until a user of another system asks.
- A mission spends without a person watching. `--until` (12 hours by default) and `--max-usd` (60 by default) bound it, as do 50 sessions and three sessions with no progress, and the report states the cost. The user's standing word that quality comes before run limits is about the evals they ask for; a mission with nobody watching is bounded by default and the person raises it at the start.

## Amendment of 2026-12-08: a journey's session runs inside a sandbox

Decision 4 said that what a granted runner does is out of the hook's sight. The user decided on 2026-12-08 that the sessions of a journey, and those alone, run inside a sandbox of the operating system (finding 213, item `2026-12-08-002`).

1. **A Bash call the session types** runs inside Claude Code's own sandbox, given to the session by `--settings`: enabled, the session refused when it cannot start (`failIfUnavailable`), the escape parameter off (`allowUnsandboxedCommands: false`), `crew *` excluded because the engine's command writes the engine's files, and `git push *` excluded when the journey allows push.
2. **A command the engine runs** in a running journey's worktree (a test of `crew tdd`, a gate, the environment's start) runs under `/usr/bin/sandbox-exec` with a profile that lists what may be written: the worktree, the main checkout's git folder and the temporary folders. The journey is read from the record in the user folder that the worktree's own pointer names (`.crew/local/journey-home`, written by the engine when a session starts, inside the protected paths), never from a variable: a line that sets `HOME` before `crew` is held all the same. Where that sandbox cannot start, the command is not run and says why.
3. **Neither writes the protected paths**: the worktree's `.crew` (an item's `review/ui` and `review/e2e` stay open to the engine's door), the user's crew folder, the worktree's `.git` pointer and its entry's `commondir` and `gitdir`, the main checkout's `.git/config` and `.git/hooks`, and the worktree's `.claude`.

The limits, which a person who starts a journey accepts:

- Claude Code's documentation says its sandbox is not a complete isolation boundary, and Apple marks `sandbox-exec` deprecated. Both raise the cost of a route. Neither is a proof against a process that sets out to break it.
- A Bash call on the line reaches no host, and a session leaves a part that needs one waiting. A command the engine runs keeps the network and reaches every service on localhost.
- A gate whose tool writes under the home fails in a journey, and so does a commit signed through an agent's socket.
- The integrity record protects a gate's command string, not the package scripts and the test files that command executes: those sit in the writable worktree.
- The main checkout's git folder stays writable outside the protected paths: a script can move any branch, `main` among them, and write the main checkout's `HEAD` and index, the entries of other worktrees and a submodule's git folder.
- A project whose `core.hooksPath` already points inside the tree runs those hooks for every git call the excluded `crew` and `git push` make, outside Claude Code's sandbox. An excluded `git push` also runs the program its options name (`--receive-pack`, `--exec`).
- Temporary folders stay writable. For a call on the line: the per-user temporary folder. For the engine's door: `/private/tmp`, which every user and tool of the machine shares, and the per-user folder `TMPDIR` sits in under `/private/var/folders`, which holds the user's cache folder beside the temporary one. A `TMPDIR` anywhere else adds nothing.
- The person's own sandbox settings add to a journey's and can widen it.
- An attended session, a session `crew open` starts and the improvement loop run in no sandbox.

Amended by ADR 0038 (item 2026-12-18-001).
