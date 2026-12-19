# Repairs of the hold at a turn's end

Paths that begin with `probes/` or `conclave/`, and `analysis.md`, are in this item's folder; every other path is from the repository's root. OpenCode's pages and its source at tag v2.6.1 were read on 2026-12-18 (`conclave/researcher.md` quotes each).

Words used below:

- A **block** is the Stop rule's answer that a turn may not end: the session is given the reason and works on. The **cap** is three blocks in a row (`MAX_STOP_BLOCKS`), after which the rule lets the turn end unproven. The engine keeps the **count** of blocks per session in its own state file.
- A **continuation** is a turn's end that follows a block; the runtime marks it with `stop_hook_active: true`. An end marked `false` starts a new count; an end with no mark leaves the count as it is (`packages/engine/src/hooks/stop.ts:46-48`).
- A session's **baseline** is the state of the tree it began with, against which its turn's end is judged. A `session-start` with the source `startup` takes one; with `resume`, the engine keeps the one it has for a session it knows.
- A **top-level session** is one with no parent session, in the plugin's own directory.
- A **busy period** is what OpenCode runs between `session.execution.started` and one of its three terminal events.
- A **hand-edited item** is one whose file was changed by something other than the `crew` command; the engine never saves over it.

## Problem

The hold is what keeps a session at work until its item is proven: the engine's Stop rule on every runtime, and on OpenCode 2 the plugin that carries the rule's answer (`packages/engine/src/runtimes/opencode-plugin.ts`, release 1.0.4). The Persistent mode (item 2026-12-18-001) rests on it for runs of days. Defects 1 to 5 would stop or misjudge such a run, and 6 and 7 are what the earlier item's review left on the same plugin. Their causes are in `analysis.md`, which numbers six: its sixth is 6 and 7 here, and its blast radius was written for this spec's first design, which kept marks in OpenCode's storage.

1. A compacted session met by a new plugin instance is sent to the engine as a `startup`, which takes a new baseline and sets the count to zero. Seen: after a compaction the context holds `["compaction","idle"]`, no assistant message (`probes/st1-storage-compaction-reload.md`, point 2).
2. A plugin reload restarts the count. The plugin keeps in memory whether it reopened a session's turn; a changed plugin file reloads the plugin within seconds (the same probe, point 3), and a release rewrites that file. The new instance marks the next end `stop_hook_active: false`, so a session blocked twice is blocked three times more.
3. A compaction's end is judged as a turn's end. A manual compaction ends with `session.execution.succeeded`, the event the plugin answers with the Stop rule, so a block sends a message into a session the person only compacted.
4. A `session-start` that failed at a session's first prompt runs again at the second as a `resume`. By then another hook of that session has made the engine's record of it, with no baseline (`sessionState` in `packages/engine/src/state.ts`), and a `resume` of a session the engine knows keeps what it has: the session never gets a baseline.
5. A turn the Stop rule lets end unproven at the cap leaves nothing on the item. A person who comes back cannot read why the session stopped.
6. In the form the plugin shows for a command that is the person's to allow: the limit of 1000 characters is measured before control characters are written as codes, so the shown text can be six times longer; the form's title is not escaped; a failed read or cancel writes the server's error text to the trace.
7. In the trace (`~/.wizardingcode/crew-opencode/trace.log`) and its check: a file that cannot be renamed at one megabyte grows with no bound; `crew runtime check opencode` never reads the kept file `trace.log.1` and prints `none` for a trace it could not read; the check's limits repeat the plugin's by hand; the adapters' refresh reads the trace of the process's environment, not of the one it was given.

Defects 6 and 7, with the names, comments and tests listed under "Finding 275, point by point", are finding 275 (`docs/real-use/findings.md`).

## Decisions

The user has none to take. The user's yes of 2026-12-18 split this item from 2026-12-18-001 and named its scope: the plugin's state made to survive a reload, a compaction not read as a new session, each end of a hold recorded, finding 275's advisories. The user's yes of the same day approved this spec's first text, which kept the plugin's marks in OpenCode's storage; the document review's first round replaced the storage with the design below, which needs no second store. Its cost against the first text is the Design's "The continuation mark after a reload": a turn that began before a reload keeps the earlier count. The user was told of the replacement and of that cost in the session of 2026-12-18, before the second round, and raised no objection; no yes was asked for.

## Goals

1. A compacted session met by a new plugin instance is sent as a `resume` (defect 1).
2. A session blocked before a plugin reload reaches the cap at the same block as with no reload (defect 2).
3. A busy period with no model step, a compaction among them, is not judged as a turn (defect 3).
4. A start that failed is repeated with the source first decided (defect 4).
5. A turn that ends unproven at the cap is on the item's record and in its report (defect 5).
6. Finding 275 is closed, each of its points repaired or kept with its reason (defects 6 and 7).

## Non-Goals

- The Persistent mode: no cap is lifted, no mode is recorded, no decision is taken by the agent (item 2026-12-18-001).
- A hook that cannot run or is killed at its bound still holds nothing: the engine fails open by its own convention (`packages/engine/src/hooks/index.ts`).
- A turn's end that falls while the plugin subscribes to the stream again is still not judged.
- Claude Code's own cap of eight continuations in a row (its hooks page, quoted in item 2026-12-18-001's research) is not changed.
- The denial of the agent's writes to the runtime's configuration and to the plugin file belongs to item 2026-12-18-001 (its decision D-5).
- A turn that ends unproven with no active item, at the cap or on a release permit, is not recorded: there is no item to write on.
- A turn that ends on a run permit (the engine's own gate run of that item is still going) is not recorded. The next turn is held to the rule again, and `stop.ts:182-183` records nothing there on purpose.
- A crew role's child session keeps its mark of an earlier end in the plugin's memory, and a form pending when the plugin reloads belongs to the instance that is gone: both are left as release 1.0.4 has them, and neither was observed across a reload.
- A run is not resumed after a server restart.
- The release: a patch, on the user's yes, after the item is proven.

## Open Questions

None blocks the build. Not established, and carried as the risks "A server restart" and "An automatic or a native compaction": what a server restart does to a held session, and the events of an automatic compaction, of a provider's native compaction, of a move and of a revert.

## Critical User Journeys

1. Given a long session on OpenCode 2 that was compacted, when a release rewrites the plugin file and the person sends the next prompt, then the plugin runs `session-start` once with `resume`, the engine keeps the session's baseline and count, and the turn's end is held as before the reload.
2. Given a session whose turn was blocked twice, when the plugin reloads and the turn ends again, then the end is sent with no continuation mark, the engine's count goes on from two, the third block is sent, and the end after it is released at the cap.
3. Given a session whose item is unproven, when the person compacts it by hand, then no message is sent into the session and the trace holds one line for the skipped end.
4. Given a session that stopped at the cap, when the person later reads the item's report, then it holds the line `- at the cap of blocks (2026-12-18T14:02:11.000Z): gate lint failed` under `## Turns that ended unproven`.

## Design

Three parts change: the plugin's text (what it sends the engine and when), the Stop rule (one record it writes on the item), and the runtime check (how it reads the trace). The engine's state file stays the only store of a session's count and baseline; the plugin gains no store of its own.

### What a new session is

At a top-level session's first prompt for a plugin instance the plugin runs `session-start` once, as release 1.0.4 does. The source is `startup` only when the session's context is a list that holds no assistant message and no compaction message (a message whose `type` field is the string `compaction`, the API's `Session.Message.Compaction`; `probes/st2-steps.md` printed the type and the status joined as `compaction:completed`). Any other context, and one that cannot be read, is a `resume`.

The source is kept on the session's record in memory. A start that answered nothing runs again at the next prompt with that source, and reads no context again.

For a session the engine's state knows, a `resume` keeps the baseline and the count (`packages/engine/src/hooks/session-start.ts:80-82`). For one it dropped after a day unseen, the engine takes a new baseline (`session-start.ts:136-158`); that rule is the engine's and stays.

### The continuation mark after a reload

The plugin sends `stop_hook_active` only when it knows the answer: `true` at an end that follows a block this instance sent, `false` at the first end after a real prompt this instance saw. At an end of a session this instance has seen no prompt of and has not reopened, it sends no `stop_hook_active`, and the engine's count stands. The engine's reader for OpenCode keeps an absent field absent.

The cost: after a reload the count starts again at the next real prompt the new instance sees, not at the turn in progress. Until that prompt a session that was at the cap has each turn's end let through with no block, and each is on the item's record (below). Release 1.0.4 behaves the same way without a reload for turns that no real prompt began (a role's reply, a synthetic message): only a real prompt starts a new count there too.

### A busy period with no model step is no turn

OpenCode's own notifier treats a busy period without a model step as no finished turn ("a move, a revert, a manual compaction", `push/watcher.ts` at v2.6.1). `probes/st2-steps.md` shows it on 2.6.1: a turn's busy period holds one `session.step.started` per model step, and a manual compaction's holds none.

The plugin subscribes to `session.execution.started` and `session.step.started` beside the five types it has. For each session it keeps, in memory, whether the current busy period's start was seen and whether a step came since. At `session.execution.succeeded` of a top-level session whose start was seen and that had no step, the plugin runs no `stop`, sends nothing, and writes a `hold` line with the outcome `no-step`. An end with a step, or one whose start this instance did not see (a reload in the middle of a turn), runs `stop`. The marks of every session are dropped when the stream ends and is subscribed again, so a period that spans the gap, in which a step may have been missed, is one whose start was not seen. The marks are read and taken out in the stream's loop at the moment the terminal event arrives, before the end's work is queued, so a prompt that starts the next period cannot change them.

An answer of the model followed by a compaction in the same busy period has a step and is judged.

### The item's record of an unproven end

`WorkItem` gains `unprovenEnds?: UnprovenEnd[]`, each `{ at: string; reason: string }`. Where `onStop` lets a changed, unproven turn of an active item end at the cap, it appends one, with the first missing reason or the words `not proven`, before it answers. The append is made as `noteRuntime` makes its own (`packages/engine/src/work.ts:333-345`): under the item's lock, on the item read again, so what another writer saved since the Stop read the item is kept. Nothing is written on a hand-edited item. A lock that is busy past its two seconds, or a save that fails, leaves no record and the Stop answers as it would have. The newest 50 are kept: the 51st drops the oldest. The Stop's answer, its count and its permits do not change, and `work.pauses` is not touched.

The report prints, after `## Waits`, a section `## Turns that ended unproven` with one line per record: `- at the cap of blocks (<at>): <reason>`, `<at>` as the engine's ISO time. An item with no record prints no such section.

### The form

Where the engine answers that a command is the person's to allow, the plugin shows a form in the client with the engine's reason as the field's title and the command's text as its description, the control and format characters written as codes (U+202E is written as the six characters `\u202e`) so a client cannot hide or reorder part of it. A text over 1000 characters is refused with no form, since a client may not show it whole.

- The 1000 characters are counted on the text as the form shows it, after the codes are written.
- The title is written with the same codes.
- A failed read or cancel of a form writes its `failed` line with no error text, as a failed create does: a server's error may quote the form.

### The trace and the check

- A trace file past one megabyte (`TRACE_MAX`, 1048576 bytes) that cannot be renamed to `trace.log.1` is still written to until it is past twice that size, then not: each line tries the rename again first. A trace that rotates never passes `TRACE_MAX` by more than a line, so only one that could not be renamed reaches the check's read limit, where the check says it stopped (the risk gate's defect of the first judgement round: a trace held at one megabyte was never seen as stopped).
- The plugin module exports `TRACE_MAX` and `ERROR_MAX` (200, the cut of an error's text). The template writes them into the generated text, and the check computes its read limit (twice `TRACE_MAX`) and its line's cut (twice `ERROR_MAX`) from them.
- `crew runtime check opencode` prints `trace's last failure:` followed by:

| `trace.log` | `trace.log.1` | Printed |
| --- | --- | --- |
| absent | any | `none` |
| unreadable | any | `unreadable (<why>)` |
| holds a failure line for the project | any | that line |
| readable, no such line | absent, or readable with no such line | `none` |
| readable, no such line | holds a failure line for the project | that line |
| readable, no such line | unreadable | `none in trace.log; trace.log.1 unreadable (<why>)` |

  Each file is opened once with `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`; its type and size are taken from `fstat` on that descriptor and the read goes through it, so a link put at either path between a check and a read is never followed: a link is `not a regular file`, as the open's `ELOOP`.
  `<why>` is `not a regular file`, `over <n> bytes` (the read limit, twice `TRACE_MAX`: only a trace that could not be renamed grows that far) or `cannot be read`.
- The adapters' refresh runs the check with no trace read: `checkRuntime` takes an option that leaves the two trace lines out, and `refreshAdapters` sets it. The refresh reads the check's problems alone, never its lines, so it no longer reads a trace through the process's environment or any other.

### What the plugin decides alone

The plugin now decides two things with no answer of the engine: where a form cannot be shown, and that a busy period with no model step is no turn's end. The module comment says both and lists the kinds of trace line the code writes. ADR 0011 gains a note dated 2026-12-18, in the form of its note of 2026-12-17, that widens the sentence "What it decides alone is where a form cannot be shown" and says why "the engine's rules never change per runtime" still stands: the plugin decides which of its runtime's events is a turn's end, and the rule for a turn's end is the engine's. `plugins/core/skills/crew/references/runtimes.md` gains the continuation mark after a reload, the rule of a busy period with no step and the record of an unproven end.

### Finding 275, point by point

Repaired here: the form's limit, title and error text (AC-6); the check that reads `trace.log` alone, `none` for an unreadable trace, the guard with no test, the trace that grows, the limits repeated by hand, the refresh's read of the trace through the process's environment, which is removed (AC-25); a failed start run again as a `resume` (AC-4); a compacted session read as new (AC-16); the module comment's two sentences; the README's sentence on person-only commands, which joins two clauses with no conjunction; the test of AC-50 named `AC-45`, renamed.

Kept, each with its reason, and said so in the finding's closing text:

- A `pre-tool-use` hook killed at its 5 seconds lets a person-only command run: the engine fails open by convention, and the denial of what a session may do while a mode is on is item 2026-12-18-001's.
- The rename replaces a `trace.log.1` in a linked folder: the folder is made with mode 0700 under the person's home, and one who can place a link there can write the trace itself.
- A session with no parent in another directory is traced as `unclassified`: the ask is refused either way and no code reads the word.
- The names `filed` and `asked`: a rename alone, with no behaviour behind it.
- The earlier spec's numbering of AC-45 and AC-47 and AC-44's recorded text: the records of a proven item are not edited after its proof.
- In the tests of item 2026-12-17-003: the fixed 25 ms, AC-48's "no other bound" proven by a name's absence, four tests that assert several behaviours, the helpers `OcExec`, `OcSeams`, `OcModule` and `ocLoad` that repeat older ones. They pass and are that item's record; this item's tests wait on a condition and assert one behaviour each.
- Not observed on OpenCode 2.6.1: the closing text says what was observed since (the start context after release 1.0.4, the status entry in a real session of 2026-12-18, a release after a proven item) and what still is not (a form answered by a person at a client with a command near 1000 characters, a tool called `patch`, four of item 2026-12-17-003's seven sessions on its final build).

Finding 275 is then taken out of the `WAITING` list in `packages/engine/tests/findings.test.ts`.

## Alternatives considered

- **Keep the plugin's marks in OpenCode's `ctx.storage`** (this spec's first text). Rejected at the document review: the engine's count is already durable, and a second store brought a read that fails once and is never repeated, two writes that can land out of order, a stored mark for a start that never answered, rows that are never removed, and a mark the session's own shell could forge in OpenCode's database.
- **Tell a compaction by the context's last message** (this spec's first text). Rejected: an answer followed by a compaction in one busy period would not be judged, and a move or a revert would be.
- **Record the cap's end as a `Pause`.** Rejected: a pause is a wait someone was asked for; the report would print the cap as "for the user", and a test pins a pause's exact shape.
- **Change the engine's rule for a `resume` of a session it does not know.** Rejected: that rule is older than this item and is read by every runtime.

## Acceptance criteria

The numbers are the ones `crew criteria` gave. AC-1 to AC-3, AC-5, AC-7 and AC-9 to AC-15 were removed during the leads' rounds and the document review, AC-8 is superseded by AC-21, AC-21 by AC-24, AC-20 by AC-23 and AC-23 by AC-25; no test carries one of those numbers. A test of this item is named `2026-12-18-002 AC-n: …`, one test per behaviour.

- AC-4: A `session-start` that answered nothing is run again at the next prompt with the source its first attempt decided.
- AC-6: The form: the 1000-character limit is measured on the call's text as the form shows it, after the control and format characters are written as codes; the field's title is the engine's reason with the same characters written as codes; a failed `form.get` or `form.cancel` writes a `failed` line with no error text.
- AC-16: At a top-level session's first prompt for a plugin instance the plugin runs `session-start` once, with `source: "startup"` when the session's context is a list that holds no assistant message and no compaction message, and `source: "resume"` for any other context and for one that cannot be read.
- AC-17: The plugin sends `stop_hook_active` false at the first end after a real prompt it saw and true at an end that follows its own block, and sends no `stop_hook_active` at an end of a session a new instance has seen no prompt of; through `crew hook --runtime opencode`, after two blocked stops a stop with no `stop_hook_active` blocks once more, and the stop after it, sent with `stop_hook_active` true, is released at the cap.
- AC-18: A `session.execution.succeeded` of a top-level session whose `session.execution.started` the plugin saw, with no `session.step.started` between the two, runs no `stop`, sends no message and writes one `hold` line with the outcome `no-step`; an end with a step, and an end whose start the plugin did not see, run `stop`.
- AC-19: A Stop that lets a changed, unproven turn of an active item end at the cap appends a record with its time and the first missing reason to the item, keeping the newest 50 and keeping what another writer saved on the item since the Stop read it; the report prints the records in a section of their own after Waits; a wait's pause keeps its shape; nothing is written on a hand-edited item; the Stop's answer is the one it gave before; and `crew hook stop` at the cap followed by `crew report` shows the line.
- AC-25: The trace: when the file past its size cannot be renamed the plugin still writes to it until it is past twice that size and then writes no line until the rename succeeds, so the check then says `unreadable (over <n> bytes)`; `crew runtime check opencode` prints, for each row of the spec's table of `trace.log` and `trace.log.1`, the text the table gives, reading a file of twice the plugin's trace size and calling one byte more unreadable; and the adapters' refresh runs its check with no trace read.
- AC-24 (preserve): For a session whose every prompt and end one plugin instance saw, on a stream that sends no `session.execution.started`, the plugin behaves as in release 1.0.4: the tests of `packages/engine/tests/runtimes.test.ts` written before this item stay green, but for the three that assert the list of subscribed types (`SP6-T4 AC-4`, `2026-12-17-004 AC-4`, `2026-12-17-003 AC-42`), which gains two, and the one that asserts the stop payload of an end with no prompt (`2026-12-17-003 AC-39: a turn with no assistant text…`), which loses its `stop_hook_active`; the Stop rule's tests in `packages/engine/tests/hooks-stop.test.ts` stay green.
- AC-22 (observed): On a real OpenCode 2.6.1 session with the generated plugin: a session compacted and then met by a reloaded plugin is traced with a `start` line `resume`; a manual compaction of a session with an unproven change is traced as a `hold` line `no-step` and sends no message; and a turn blocked twice before a plugin reload is blocked once after it and then released, read as three `hold` lines `blocked` and then one `released`; the logs are in the item's `probes/`.

The tests through the `crew` command, for AC-17, AC-19 and AC-25, are in `packages/engine/tests/cli.test.ts`.

## Risks and rollback

- **Turns after a reload, until a real prompt.** They keep the earlier count, so a session that was at the cap has their ends let through with no block (the Design's "The continuation mark after a reload"). A session's own shell can cause this by changing the plugin file; each such end is on the item's record when an item is active and not hand-edited, and nowhere when there is none. The denial of writes to the plugin file is item 2026-12-18-001's.
- **A reload or a resubscription in the middle of a busy period.** The period's start is then not seen, so its end is judged; a compaction that straddles one is judged as a turn, as in release 1.0.4. Nothing answers it: the case costs one block's message in a session that was only compacted.
- **A start repeated late.** A start that failed and runs again at the second prompt takes its baseline from a tree that already holds the first turn's changes. With an active unproven item the engine still counts them (`inherited` in `session-start.ts:141-147`); with no item they read as unchanged, where release 1.0.4 gave that session no baseline at all.
- **An automatic or a native compaction, a move, a revert.** None was observed. If one runs a model step of its own inside a busy period with no answer, its end is judged as a turn, as in release 1.0.4; each skipped end leaves a `hold` line `no-step` in the trace. The trace is read by a person or by `crew runtime check opencode`, nothing watches it, and once it is past twice its size with no rename it drops these lines too: it shows a wrong skip to someone who looks, and is no guard.
- **A server restart.** Not observed: the service the person's sessions run on was not restarted. The engine's state is a file and survives it; the plugin's memory does not, and a new instance then does what the Design's "The continuation mark after a reload" and "A busy period with no model step is no turn" say of one.
- **A trace that stopped.** A trace that cannot be renamed keeps its lines until it is past twice its size; after that its lines are dropped, the `failed` lines among them, and the check says `unreadable (over <n> bytes)`. Between one and two megabytes the check prints the last failure the file holds, which is then still written.
- **The report grows.** At most 50 lines of unproven ends per item.
- **The install at the user's scope.** After the release the session runs `crew runtime install opencode --scope user` and `crew runtime check opencode`: the release's fleet update writes project-scope adapters alone.
- **Rollback.** Release 1.0.4's asset is on the releases page; its install writes the earlier plugin. An older engine reads an item as a JSON object and saves it whole (`loadWork`, `saveWork` in `packages/engine/src/work.ts`), and reads an item as hand-edited by the hash of the file as the engine last wrote it, so an item written with `unprovenEnds` keeps the field, unread, and is not taken for a hand-edited one.

## Non-Functional Requirements

- Every call the plugin makes on `ctx` is given up after 5 seconds. No hook of the plugin throws but `execute.before`.
- No trace line carries a call's text, a form's text or a server's error about a form.
- A prompt waits no longer than in release 1.0.4: this item adds no call to the prompt hook.

## Out of scope

What the Non-Goals name.

## Effort and checks

About half a day of one session, by the measure of item 2026-12-17-003 (eight tasks and seven observed sessions in about a day): seven tasks of test and code (the plan's 2 to 8) and one of documents, against that item's eight and four, the gates of about 20 minutes a run, then three observed sessions against its seven on OpenCode 2.6.1. The cost in USD is not measured: the account's sessions report a cost of 0 (`probes/st1-storage-compaction-reload.md`). The midway check is the plugin's criteria (AC-4, AC-6, AC-16, AC-17, AC-18) proven through the stubbed context, before the engine's record is built. The final check is AC-22's sessions.

# Plan: repairs of the hold at a turn's end

It implements `spec.md` beside it. Paths that begin with `probes/` are in the item's folder; every other path is from the repository's root.

Every test is written and seen failing before its code (`crew tdd red`, then `crew tdd green`). A test of this item is a new `test(...)` block named `2026-12-18-002 AC-n: …`, one behaviour each. The criteria are AC-4, AC-6, AC-16 to AC-19, AC-22, AC-25 and AC-24. After each task these pass:

```
bun run typecheck
bun run lint
bun test --timeout 30000 packages/engine/tests/runtimes.test.ts packages/engine/tests/hooks-stop.test.ts packages/engine/tests/evidence.test.ts packages/engine/tests/adapters.test.ts packages/engine/tests/hooks-session-start-adapters.test.ts packages/engine/tests/cli.test.ts packages/engine/tests/findings.test.ts packages/engine/tests/skill.test.ts
```

## Files

- Modify `packages/engine/src/runtimes/opencode-plugin.ts`: the generated plugin's text; `export const TRACE_MAX = 1048576` and `export const ERROR_MAX = 200` above `opencodePlugin`, written into the template with `${…}`.
- Modify `packages/engine/src/runtimes.ts`: `lastTraceFailure`, the check's two trace lines, the limits computed from the two imported constants; `checkRuntime` gains a sixth parameter `options: { trace?: boolean } = {}`, and with `trace: false` it prints neither trace line and reads no trace file; the comment on the OpenCode reader that says a startup is "a session with no assistant message yet" gains "and no compaction message".
- Modify `packages/engine/src/adapters.ts`: line 495 becomes `checkRuntime(runtime, "project", dirs, root, process.env, { trace: false })`.
- Modify `packages/engine/src/types.ts`: `UnprovenEnd`, `WorkItem.unprovenEnds`.
- Modify `packages/engine/src/work.ts`: `noteUnprovenEnd(paths, id, end)`, written as `noteRuntime` beside it.
- Modify `packages/engine/src/hooks/stop.ts`: the call at the cap.
- Modify `packages/engine/src/evidence.ts`: the report's section.
- Modify `packages/engine/tests/runtimes.test.ts`, `packages/engine/tests/hooks-stop.test.ts`, `packages/engine/tests/evidence.test.ts`, `packages/engine/tests/adapters.test.ts`, `packages/engine/tests/cli.test.ts`, `packages/engine/tests/findings.test.ts`.
- Modify `plugins/core/skills/crew/references/runtimes.md`, `docs/adr/0011-runtime-adapters.md`, `docs/real-use/findings.md`, `README.md`.
- Modify `plugins/core/dist/crew.mjs`: rebuilt by `bun run build`, never by hand.
- Create `probes/ac22-a.log`, `probes/ac22-b.log`, `probes/ac22-c.log` in the item's folder.

## The plugin's shape after the change

- `EVENTS` gains `"session.execution.started"` and `"session.step.started"`: seven types.
- A top-level record gains `prompted: false` and `source: null`. The prompt hook sets `prompted = true` beside `reopened = false`.
- `start`: when `record.source` is null the context is read once and `record.source` is set: `"startup"` when the answer is an array with no message of type `assistant` or `compaction`, `"resume"` for any other answer and for a read that throws. A start that runs again uses `record.source` and reads no context.
- `hold`: the `stop` payload carries `stop_hook_active: record.reopened` only when `record.prompted || record.reopened`; otherwise the key is absent.
- The stream loop keeps `periods`, a `Map` from a session's id to `{ stepped: boolean }`, set synchronously: `session.execution.started` sets `{ stepped: false }`; `session.step.started` sets `stepped = true` on an entry that exists; each of the three terminals and `session.deleted` takes the entry out, in the loop, when the event arrives. `periods` is declared inside the `while` loop's body, so each subscription starts with none: a period that spans a resubscription has no entry. At `session.execution.succeeded` the entry taken out (or `undefined`) is handed to `ended(id, period)` through the session's tail: for a top-level record with a `period` whose `stepped` is false, `ended` writes `note({ kind: "hold", session: id, outcome: "no-step" })` and returns; a top-level record otherwise runs `hold` as now, and a role's record runs `file` as now, whatever the period.
- The form: `const shown = drawn(text)`; `shown.length > MAX_CALL` is the too-long case; the field's `title` is `drawn(event.reason)` and its `description` `shown`. `asked` leaves the error text out for every name that begins `session.form.`.
- `trace`: when the size read is over `TRACE_MAX` it tries `renameSync` first; when that throws, it still writes while the size is at most twice `TRACE_MAX`, and returns with nothing written past that. A size read that throws (no file) goes on to the write, as now.
- The module comment: its sentence on the start says a startup is a session whose context holds no assistant message and no compaction message; the two things the plugin decides alone; the kinds of trace line (`start`, `hold`, `form`, `failed`, `resubscribed`); the continuation mark and the busy period.

## The check's shape after the change

`readTrace(path, project)` returns `{ kind: "absent" } | { kind: "unreadable"; why: string } | { kind: "read"; line: string | null }`: the file is opened with `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`, `fstat` gives its type and size and the read goes through that descriptor, which is always closed; `absent` when the open throws `ENOENT`; `unreadable` with `not a regular file` for the open's `ELOOP` (a link) or an `fstat` that is no regular file; `unreadable` with `not a regular file`, `over <2 × TRACE_MAX> bytes` or, for any other throw of the stat or the read, `cannot be read`; `read` with the last line whose `kind` is `failed` and whose directory is the project's (every directory's at user scope, as now), cut at twice `ERROR_MAX`. `lastTraceFailure(path, project)` reads `path` then, when the first is `read` with no line, `path + ".1"`, and returns the text of the spec's table. The `trace:` line is unchanged.

## Tasks

1. AC-24: `crew criteria` recorded the preserve criterion's before when it was added; run the command block above and see it green before any edit.
2. AC-16, AC-4. Tests in `runtimes.test.ts`, through `oc` and `ocSetup`: a context `[compaction, idle]` gives one `session-start` with `resume`; a context `[]` gives `startup`; a context that answers an object, not a list, gives `resume`; a context read that rejects gives `resume`; a start whose hook answers nothing with an empty context, then a second prompt after the context gained an assistant message, runs `session-start` again with `startup` and makes one `session.context` call for the two starts. Red. Then `record.source` and `start`. Green.
3. AC-17. The existing test `2026-12-17-003 AC-39: a turn with no assistant text, or whose context cannot be read…` pushes an end with no prompt: its expected payload loses `stop_hook_active`, and nothing else in it changes. Tests in `runtimes.test.ts`: an end with no prompt seen by the instance sends a `stop` payload with no `stop_hook_active` key; an end after a prompt sends `false`; an end after the instance's own block sends `true`; a second instance (the first's cleanup called, then `setup` again on the same stub) with no prompt sends none. In `cli.test.ts`, through `crew hook stop --runtime opencode` on a changed unproven item: two stops (`false`, then `true`) block, a third with no key blocks, a fourth with `true` answers the cap's message. Red. Then `prompted` and the payload. Green.
4. AC-18. Three existing tests assert the list of subscribed types and gain the two: `SP6-T4 AC-4` (line 1318), `2026-12-17-004 AC-4` (line 2175) and `2026-12-17-003 AC-42` (line 2982), their names kept as those items' records. Tests in `runtimes.test.ts`: `execution.started` then `execution.succeeded` runs no `stop`, sends no synthetic message and writes one `hold` line `no-step` (asserted once that line is in the trace, `untilTrue`); `started`, `step.started`, `succeeded` runs `stop`; `succeeded` alone runs `stop`; two periods in a row, the first with a step and the second without, run `stop` once; a `step.started` with no `started` before it, then `succeeded`, runs `stop`; `started`, `interrupted`, then `started` and `succeeded` writes `no-step`; `started`, the stream ended and subscribed again (the stub's `subscribe` returns, as the resubscription tests of item 2026-12-17-004 make it), then `succeeded`, runs `stop`; a role child's end after a `started` with no step is filed. Red. Then `periods` and `ended`. Green.
5. AC-6. Tests in `runtimes.test.ts`: a command of 994 characters, four of them zero-width (it draws to 1014), is refused as too long with no `form.create`; a command of 1000 plain characters gets a form; a reason holding U+202E reaches `form.create` with the six characters `\u202e` in the title and no U+202E; a `form.get` that rejects five times writes `failed` lines with no `error` key; a `form.cancel` that rejects writes one with no `error` key. Red. Then the three changes. Green.
6. AC-25, the plugin's half. Tests in `runtimes.test.ts`, with a non-empty directory placed at `trace.log.1` (so the rename throws): a `trace.log` over `TRACE_MAX` grows by the traced line; one of exactly twice `TRACE_MAX` still takes the line; one past twice `TRACE_MAX` keeps its size; after the directory is removed, the next event renames the file and writes a new one. Red. Then the rename tried first and the write bounded at twice `TRACE_MAX` in `trace`. Green.
7. AC-25, the check's half. Export and use the two constants. Tests in `runtimes.test.ts`, one per row of the spec's table (six), plus: a `trace.log` of exactly 2097152 bytes with a failure line is read; a `trace.log` past twice `TRACE_MAX`, as the plugin leaves a stopped trace, prints `unreadable (over 2097152 bytes)`; a `trace.log` the read refuses (mode 000, skipped when the suite runs as root) prints `unreadable (cannot be read)`; a `trace.log` that is a symbolic link to a regular file holding a failure line prints `unreadable (not a regular file)`, not that line; one of 2097153 prints `unreadable (over 2097152 bytes)`; `checkRuntime` with `{ trace: false }` prints no line that begins `trace` and leaves a `trace.log` that is a directory unread (no `unreadable`). In `cli.test.ts`: `crew runtime check opencode` over a home whose `trace.log` has no failure and whose `trace.log.1` holds one prints that line. In `adapters.test.ts`: a refresh of a project with the OpenCode adapter, with `checkRuntime` spied on, makes every check with `{ trace: false }`; the test goes red when the option is taken out of the call (the QA lead's return R-1 of the spec's last validation). Red (the first eight and the `trace: false` test). Then `readTrace`, `lastTraceFailure`, the option, the call in `adapters.ts`. Green.
8. AC-19. Tests in `hooks-stop.test.ts`: the fourth Stop of a changed unproven item returns the same answer as before this item (the cap's message) and the item holds one `unprovenEnds` entry `{ at: <ISO>, reason: "gates have not run" }`; a hand-edited item gains none; an item with 50 entries gains the 51st and loses the oldest; `pauses` gains nothing at the cap, and a wait's pause is still exactly `{ at, reason, kind }`; the cap with no active item writes no file; a field another writer saved on the item after the Stop's read is still there after the append (`noteUnprovenEnd` called on an item changed on disk after an in-memory copy was taken, the copy's stale field not written back); with the work folder's lock held by the test (the lock file made as `withLock` makes it), the fourth Stop returns the cap's message within the test's timeout and the item holds no record. In `evidence.test.ts`: the report prints `## Turns that ended unproven` after `## Waits` with `- at the cap of blocks (<at>): <reason>`, and no such heading with no record. In `cli.test.ts`: four `crew hook stop` on a changed unproven item, then `crew report <id>` holds the line. Red. Then `UnprovenEnd`, `noteUnprovenEnd` (lock, `loadWork`, return on no item or tampered, append, keep the last 50, `saveWork`), its call in `stop.ts` in the cap's branch when `work` is set and `active.tampered` is false, with `missing[0] ?? "not proven"` (the fallback is the type's guard: `assess` gives no unproven verdict with an empty list, so it has no test), inside a `try` whose `catch` does nothing, before `done`, and the section in `evidence.ts`. Green.
9. Documents.
    - Rename the test `2026-12-17-003 AC-45: …` to `2026-12-17-003 AC-50: …`, its body unchanged.
    - `README.md` line 103, the OpenCode sentence: the two clauses on a person-only command are joined by "and" where they are joined by a comma; the three phrases the test at `runtimes.test.ts:3426-3428` pins (`an ask becomes a deny`, `a form the person answers`, `a form's reply does not prove a person`) stay word for word.
    - `plugins/core/skills/crew/references/runtimes.md`: line 39's "reads five session events" becomes "reads seven session events"; under "What the hook does with the runtime's calls" (not under `### OpenCode`, whose seven lines a test pins) three sentences: "On OpenCode 2 a plugin instance that has seen no prompt of a session sends a turn's end with no `stop_hook_active`, so the engine's count of blocks stands across a plugin reload and starts again at the next real prompt." "A busy period in which the plugin saw the start and no model step (a manual compaction) is not sent to the Stop rule and leaves a `hold` line `no-step` in the trace." "A turn that ends unproven at the cap of blocks is written on the item and printed in the report under `## Turns that ended unproven`."
    - `docs/adr/0011-runtime-adapters.md`: after the note of 2026-12-17, a paragraph that begins "Note of 2026-12-18 (item 2026-12-18-002)." and says: the plugin decides a second thing alone, that a busy period with no model step is no turn's end, which widens the sentence "What it decides alone is where a form cannot be shown"; "the engine's rules never change per runtime" stands because the plugin decides which of its runtime's events is a turn's end and the rule for a turn's end is the engine's; a new instance sends no `stop_hook_active` for a session it has seen no prompt of.
    - `docs/real-use/findings.md`, finding 275: its last point becomes "Still not observed on OpenCode 2.6.1: …" with the three things the spec lists, a point "Kept, each with its reason: …" as the spec's list gives them, and a last line that begins `- Outcome: closed by item 2026-12-18-002 (release pending): ` followed by what was repaired, with no `;` before a clause that begins open, deferred, waits or measured (`findings.test.ts:8-37` reads the last clause).
    - `findings.test.ts`: 275 leaves `WAITING`, and the comment beside `OPEN` says item 2026-12-18-002 closed it.
    - `bun run build`.
10. AC-22, on OpenCode 2.6.1. For each of three scratch git repositories at `<system temp>/opencode/ac22a`, `ac22b`, `ac22c` (names not used before): `crew runtime install opencode` there with the built engine; in the written `.opencode/plugins/wizardingcode-crew.js` the id is changed to `wizardingcode-crew-probe`, and `opencode.json` holds `{"plugins":["-wizardingcode-crew"]}` so the user-scope plugin is off in that directory. The server is the person's own background service; the plugin's trace is the person's `trace.log`, and each log keeps only the lines whose `directory` is the scratch repository's.
    - The calls, each through the person's own service: the session's id is the first entry of `opencode api get "/api/session?limit=30"` whose `location.directory` is the repository's; the context is `opencode api get /api/session/<id>/context` (if 2.6.1 has no such route, the wait is 25 seconds, the time the probe's compaction took with margin); a session is deleted with `opencode api delete /api/session/<id>`, given only an id read from that filtered list.
    - The item state for (b) and (c): in the repository, `crew start "probe" --answers '{"work_type":"chore","is_vague":0,"scope":0,"touches_auth":0,"touches_payments":0,"touches_personal_data":0,"touches_data_migration":0,"touches_infra":0,"touches_public_api":0}'`, then one line appended to the tracked file `a.txt`; `crew hook stop` there with `{"session_id":"x","cwd":"<repo>","stop_hook_active":false}` must answer a block before the session is run, or the state is wrong and is fixed first.
    - (a) `opencode run -m claude-agent/claude-fable-5 --auto --archived --title ac22a "Reply with the single word: one"`; `opencode api post /api/session/<id>/compact --data '{}'`; the wait above; the line `// reload` appended to the plugin file; 8 seconds; `opencode api post /api/session/<id>/prompt --data '{"text":"Reply with the single word: two"}'`. Valid when the trace holds, for the directory, `start` `startup`, then a `hold` line `no-step`, then `start` `resume`.
    - (b) One prompt that asks for a one-word reply, which is blocked three times and released at the cap; then the compact call. Valid when the lines after the compact call hold one `hold` `no-step` and no `blocked`.
    - (c) One prompt that asks for a one-word reply. When the trace shows the second `blocked`, the line `// reload` is appended to the plugin file. Valid when the directory's lines read `blocked`, `blocked`, then after the reload `blocked`, `released`. If the lines show three `blocked` before the reload took effect (no `blocked` after the append), the run proves nothing and is repeated in a new directory, at most three times; a third miss is reported as not observed.
    - Each log is written to the item's `probes/`; the sessions are deleted and the repositories removed.
11. Gates: `crew gate run 2026-12-18-002-repairs-of-the-hold-at-a-turns-end-befor`.

## Inputs the spec implies, each with the test that covers it

1. A `session.step.started` for a session with no period on record: ignored, and the end is judged. Task 4.
2. A terminal `failed` or `interrupted` between a start and the next period: the entry is taken out. Task 4.
3. A context that answers a non-list: `resume`. Task 2.
4. A period that spans a resubscription: judged. Task 4.
5. A `trace.log` that is a directory: `unreadable (not a regular file)`. Task 7.

---

Published by `crew learn` from item `2026-12-18-002-repairs-of-the-hold-at-a-turns-end-befor`, reviewed before the code (ADR 0019).
