# On OpenCode 2 the crew plugin wires the runtime's own hooks

Paths that begin with `probes/` are in this item's folder; every other path is from the repository's root. OpenCode's pages were read on 2026-12-17: the plugin page (https://opencode.ai/docs/build/plugins/server), the API (https://opencode.ai/docs/openapi.json), the tools page (https://opencode.ai/docs/tools/), the plugins' migration page (https://opencode.ai/docs/build/plugins/migrate-v1) and the configuration's migration page (https://opencode.ai/docs/migrate-v1).

## Problem

The user works in OpenCode 2 from now on (the user's words of 2026-12-17). There the crew's plugin denies a forbidden tool call and, since release 1.0.3, files a role's answer when its child session ends. Three things the method rests on do not happen:

- The engine's context never reaches the model. `crew hook session-start` and `crew hook prompt` answer with `additionalContext`, and the plugin reads no answer but a denial (`packages/engine/src/runtimes/opencode-plugin.ts`, the runner). The plugin also runs `session-start` from the stream's `session.created` with no `source`. The engine then takes a new baseline (the commit and the changed files a session began with, against which its turn's end is judged) and sets the session's count of blocks to zero each time the server restarts.
- Nothing reopens a turn that ends with unproven changes. The plugin never runs `crew hook stop`.
- An `ask` of the engine is a deny (`askAsDeny` in `writeOpencode`, `packages/engine/src/runtimes.ts`), so a command that is the person's to allow (`crew approve`, `crew skip`, `crew policy set`) is run by the person in a terminal.

OpenCode 2 gives a plugin what each needs:

- A session `prompt` hook is awaited before the prompt is admitted. An instruction entry put inside it reached the model: asked for it, the model quoted the entry's word and its key (`probes/probe-f.log`, lines 11 to 13).
- `ctx.session.synthetic` after `session.execution.succeeded` reopens the turn, three times in a row, and runs no prompt hook (`probes/probe-c.log`, lines 13 to 21).
- `ctx.session.form.create` raises a form that a client with nobody present cancels at once (`probes/probe-d.log`, lines 1 to 4; `probes/probe-e-run.log`, lines 9 to 11).
- `execute.before` runs for Code Mode's `execute` and for each tool it calls, marked `codemode: true` (`probes/probe-f.log`, lines 3 and 4), and OpenCode met no limit while a tool hook waited 620 seconds, 20 more than the form's wait; the hook's own refusal then stopped the call (`probes/probe-g.log`). No nested Code Mode call was timed.

The plugin file also carries a `server` entry for OpenCode 1.x, which no run on a real 1.x ever exercised.

## Decisions

The user's, of 2026-12-17, kept in the item's evidence and printed by `crew status --json` (key `decisions`):

- **D-2.** The hold at the turn's end is wired: the turn is reopened by a message with the engine's reason. "wire it (the user's yes of 2026-12-17)".
- **D-4.** "The server entry for OpenCode 1.x is deleted: the crew supports OpenCode 2 alone and the table's row says what OpenCode 2 gives."
- **D-5** (it replaced D-3, which replaced D-1). "Ask is wired as a form now, with the engine denying shell commands that reach the server's form routes: the agent runs the commands and the person validates in the form." The decision was made knowing that a reply sent by a local process is accepted like a person's.
- **D-6** (it replaced D-5's second half). "The denial goes. Ask stays wired as a form, as D-5 said." No rule denies a call that reaches the form's reply route; the reference and the README say a form's reply does not prove a person. The user's word, asked whether the denial stays or goes: "sai".

## Goals

- On OpenCode 2 the engine's start context reaches the model at a session's first prompt and its status line at every prompt.
- A turn of a top-level session that ends unproven is reopened with the engine's reason, under the engine's cap of three.
- An `ask` of the engine is a form the person answers in the client; the agent runs the command once the person allowed it (D-5, D-6).
- The crew supports OpenCode 2 alone: the `server` entry and the V1 names go (D-4).
- A failure of the plugin never stops a prompt, and never stops a tool call but one: a call the engine answered `ask` for is refused when its form cannot be raised or is not answered yes.
- A person can read what the plugin did: each hold, each form and each failure is a line of a trace.

## Non-Goals

- No rule of the engine's hooks changes.
- The filing of a role's answer stays as release 1.0.3 shipped it, but for its bound: the child process is killed at the engine's 10 seconds for `subagent-stop`, where 1.0.3 kills it at 60.
- The engine's metrics do not gain a role's tokens or model, and no runtime witness of a role's spawn is added (the record keeps saying "no runtime witness on this item").
- A proof that a form's reply came from a person. A reply sent to the server's API by a local process is the same to the plugin as a click (`probes/probe-e-api.log`, lines 5 to 7). No rule denies a call that reaches the reply route (D-6): a literal match stops an accident and not an agent that builds the call, and it refused honest commands in a repository that works on this plugin.
- A switch that turns the hold off alone. The hold is bounded as Claude Code's is, by the engine's three blocks per real prompt. The whole plugin is turned off by `"-wizardingcode-crew"` in the `plugins` list of OpenCode's configuration, or removed by `crew runtime remove opencode`.
- The engine's `systemMessage` lines shown to the person at the moment they are written. They stay a notice the next prompt's status carries.
- The generated agent files' format, and the tier of "the roles read-only". OpenCode translates the files' V1 `permission:` block (the configuration's migration page); journey 6 checks on 2.6.1 that a role generated read-only has no tool to write with, the one observation the tier has. A role whose page gives it the shell (`crew-researcher`) is not generated read-only and writes as it did before this item.
- A run with nobody present. On OpenCode the engine reads every session as watched, the payload carrying nothing that says otherwise: an ask there is a form the client cancels, so a refusal, and the engine's hold of a role wait where nobody watches does not fire. The Persistent mode's item designs that run.
- A denial of the agent's writes to OpenCode's configuration or to the generated plugin file (see Risks).
- The `wizardingcode-mem` plugin, another repository's item.
- The Persistent mode the user asked for on 2026-12-17, the next item, which rests on this hold.

## Open Questions

None.

## Critical User Journeys

1. **The context.** Given a project where the crew is active and a new OpenCode 2 session. When the person sends the first prompt. Then the model's context holds an entry keyed `wizardingcode-crew.start` with the engine's start context and one keyed `wizardingcode-crew.status` with the status line, and the prompt is admitted within the bounds the Design gives whatever the engine does.
2. **The hold.** Given a session that changed a watched file on an unproven item. When its turn ends. Then the plugin sends one synthetic message with the engine's reason and the agent works again; when the engine's cap is reached the turn ends.
3. **The roles in flight.** Given a session that launched crew roles in the background and ran `crew await <id> role`. When its turn ends. Then the engine lets it end and nothing is sent; the role's reply starts the session again.
4. **The ask.** Given an agent that runs, in a watched client, a command the engine answers `ask` for: `crew policy set …` or `crew policy accept` in every policy, or `crew approve`, `crew skip` and `crew continue` under the policy `attendedDecisions: prompt` (under the default, `relay`, the engine lets those three run as the person's relayed word, on every runtime). When the engine answers `ask`. Then the client shows a form titled "Crew: allow this command?" with the engine's reason and the whole command; yes runs the command; no, a dismissal, ten minutes with no answer or a client with nobody present refuses it with the engine's reason.
5. **A subagent.** Given a crew role's child session. When it is prompted. Then the plugin puts no entry in it and runs no prompt hook for it.
6. **A role stays read-only.** Given an agent generated read-only (`crew-judge`, the one observed) on OpenCode 2.6.1. When it is told to write a file, to run a shell command and to edit a file. Then it has no tool for any of the three: OpenCode gave it none.

## Design

The plugin stays one generated file with one default export, `{ id, setup(ctx) }`. It sends the engine's own field names, so the reader keeps fields and invents none. It holds no rule of its own on what a session may do: every such decision is the engine's. What it decides alone is where a form cannot be shown ("The ask").

### The prompt hook

`ctx.session.hook("prompt")` is awaited by OpenCode and wrapped whole in a catch. Every call the plugin makes on `ctx`, here, in the hold and in the ask, races a 5 second timer, so a call that never settles costs 5 seconds and a trace line.

It first classifies the session. A session id not yet known is asked for with `ctx.session.get`. A session with a `parentID`, or at a directory that is not the plugin's own, gets nothing: the hook returns. A session whose `get` fails is not classified: the hook returns, having run nothing, and the next prompt asks again.

For a top-level session at the plugin's directory the hook clears the session's reopened mark and advances its turn number. Then, while the session has no start on record, it runs `crew hook session-start` and puts the answer's `additionalContext` as the entry `wizardingcode-crew.start`, under a first line of the plugin's: "Crew: the state at this session's start; the entry wizardingcode-crew.status is the current one." The entry stays for the session, as the start message does on Claude Code. The start's `source` is `startup` for a session whose context holds no assistant message yet, and `resume` for one that holds any or whose context cannot be read. The engine takes a baseline at a `startup` and keeps the one it has at a `resume` (`packages/engine/src/hooks/session-start.ts`, `continues`), so a new session is held from its first turn and a server restart does not reset a session whose context still holds an assistant message. A `resume` alone would not do: the engine marks a session as seen before it reads the source, so it would continue a session it had never started and take no baseline (seen on 2.6.1 with the first build of this item: `probes/ac47-hold-first.log`). A context that cannot be read is taken as a `resume`: a `startup` sent by mistake would reset the baseline and the count of a session already at work, hiding the changes it made so far, while a `resume` sent by mistake leaves one new session with no baseline, and the trace's failed `session.context` line shows which session that was. The start is on record only once the engine answered, so a start that failed or was killed is run again at the next prompt. Two prompts of a new session that arrive together run one start: the second waits for the first's.

Then it runs `crew hook prompt` with the session's id and folder, never the person's text, and puts its `additionalContext` as `wizardingcode-crew.status` when the text differs from the last one it put in that session, or removes the entry when the answer has none. A put that fails (an entry's limit is 262144 bytes, `probes/probe-e-run.log`, line 5) is a trace line and nothing else.

The worst case of a first prompt is 40 seconds: 5 for `get`, 5 for the context read, 15 for `session-start`, 5 for the start's put, 5 for `prompt` and 5 for the status's put or removal. A prompt of a session already started costs 10 at the worst, and 40 again when the start is run again.

### The stream

The plugin subscribes to five session types. `session.created` only classifies a session. `session.execution.succeeded` of a crew role's child files the role's answer as today. `session.execution.succeeded` of a top-level session at the plugin's directory is the turn's end. `session.execution.failed` and `session.execution.interrupted` of a session cancel every form pending in it, so each call is refused and no yes can be given to a turn that is over. `session.deleted` drops the session's record. The filing and the hold share nothing: neither waits for the other.

### The hold

At every top-level end the plugin reads the session's turn number, then runs `crew hook stop` with the last assistant text (empty when the turn had none or it could not be read) and `stop_hook_active` set to the reopened mark. On `decision: "block"` with a reason, and only while the turn number is the one it read, it sets the mark and sends `ctx.session.synthetic` with the reason as its text. The mark is set before the message goes: a message that is delivered and whose call answers late or fails still counts as a reopening, so the engine's cap of blocks in a row holds; a prompt that arrived while `stop` ran is a new turn, and the late reason is dropped with a trace line. An end whose session cannot be classified runs nothing and writes a failed line. On any other answer it sends nothing. Only a real prompt, which alone runs the prompt hook, clears the mark.

The engine decides everything else. Its count resets at `stop_hook_active: false`, which the first end after a real prompt sends, and at three blocks it answers a notice and no block (`MAX_STOP_BLOCKS` in `packages/engine/src/hooks/stop.ts`). Inside a wait (`crew await <id> role`, `user` or `mail`) it lets the turn end, so a session that launched roles ends its turn as on Claude Code, and the end that follows a refused form is judged like any other.

This is OpenCode's behaviour and not the plugin's: a background role's reply starts the parent session again (the tools page: a message sent when the child goes idle; seen in the sessions that built this item and kept in no probe log, so AC-47 observes it). What a failed role delivers is not known; if nothing, the turn waits for the person's next prompt.

### The ask

`writeOpencode` passes `ask` through for `pre-tool-use`. In `execute.before` the plugin, on `ask`:

- refuses with the engine's reason, and no form, a call from a session with a `parentID` (a child's form has no person to answer it) and a call from a session it cannot classify because `get` failed or did not settle;
- takes the call's text: the shell command, or for another tool its name, a space and its input as JSON;
- refuses with no form a text over 1000 characters, with "Crew: this command is the person's to allow and is too long to show whole in a form (over 1000 characters); shorten it or have the person run it";
- creates a form with the title "Crew: allow this command?" and one required boolean field `allow`, whose title is the engine's reason and whose description is the call's whole text, with every character of the Unicode categories Cc (but the tab and the line feed), Cf, Zl and Zp written as its code (`\u202e`): the controls, the format characters (zero-width, bidi, the soft hyphen, the tags) and the line and paragraph separators. A client therefore cannot hide, reorder or overwrite part of the command; a look-alike letter is still drawn as itself;
- asks `form.get` every 2 seconds, for 10 minutes at most, and then cancels the form; five failed `form.get` in a row, or a failed or interrupted end of the session, also cancel it, and such an end is the end of every form the session has pending;
- lets the call run on an answered `allow: true`, and throws the engine's reason on every other outcome: an answered no, a cancelled form, a form that cannot be created, five failed reads, no answer in time.

A deny throws as today. How a client draws the field's description was not observed: no person answered a form in a client while this item was written. The limit of 1000 characters is therefore a guess at what a client shows whole, and the Risks name the check still owed.

### The trace

One JSON line per hold decided, form settled, failed call, resubscription to the stream and start sent (with the `source` it was sent as, which shows a session read wrongly as new or as resumed), in `trace.log` of the folder `crew-opencode` under the WizardingCode home (`~/.wizardingcode`, or `WIZARDINGCODE_HOME`), beside the engine's own folder and not inside it. The folder is created with mode 0700 and the file with 0600, and the file is opened without following a link, because the home can be a shared or a linked folder. The trace is information and no proof: the engine does not protect the folder, so a session's own shell can write a line. The file is started again past one megabyte, the one before it kept once beside it as `trace.log.1`; two plugin instances that restart it together can lose each other's lines. A failed line holds the error cut at 200 characters, but for a form that could not be created, whose error may quote the command.

A line holds the time, the kind, the project's directory, the session's id and the outcome. For a form it holds the tool's name and the SHA-256 of the call's text, never the text, which can carry a token; the hash lets a person match a line to a command they know. `crew runtime check opencode` prints the path and the last failure line whose project directory is the one checked.

### The bounds

The plugin's bound per event is generated from the engine's `TIMEOUTS` (15 seconds `session-start`, 5 `prompt` and the tool events, 10 `stop` and `subagent-stop`), and the runner is handed the bound of the event it runs. These are the only bounds of a child process in the generated text; the form's waits and the 5 seconds of a `ctx` call are not a child's.

### OpenCode 1.x

With the `server` entry gone the file has nothing for OpenCode 1.x. What 1.x does with it was never observed. `crew runtime install opencode` and `crew runtime check opencode` therefore print "this plugin is for OpenCode 2: it has no entry for OpenCode 1.x and was never run there".

### The runtime table

The `opencode` row of `RUNTIMES` in `packages/engine/src/runtimes.ts`:

| Engine event | OpenCode 2 |
| --- | --- |
| `session-start`, `prompt` | the session `prompt` hook |
| `pre-tool-use`, `post-tool-use` | `execute.before`, `execute.after` |
| `stop`, `subagent-stop` | `session.execution.succeeded` |

Tools: `shell`, `write`, `edit`, `patch`. A `patch` is a write of every path its `patchText` names, with or without a `*** Begin Patch` first line (the tools page names the sections and no first line).

A guarantee's tier is `enforced` where the runtime's page documents the mechanism and the engine's reading can promise it, and `requested` otherwise (ADR 0011, `docs/adr/0011-runtime-adapters.md`). No tier changes; the reasons do:

- The denial of engine files stays `requested`: the tools page names `path` and `patchText` and says a patch can move a file, but names no move header, and the engine reads a destination from `*** Move to:` alone.
- Context at start and the status line stay `requested`: the plugin page lists instruction entries under its experimental session APIs.
- The hold and the roles' answers stay `requested`: the turn's end comes from the event stream, whose session events the API page marks as not durable (they are not replayed to a subscriber that was away), so an end during a disconnection is missed. `crew answer file` therefore stays available on OpenCode for an answer the hook did not file.

## Alternatives considered

- **A system part pushed in OpenCode's `context` hook.** Rejected: it is not stored and it runs at every model call.
- **Editing the prompt's text.** Rejected: the edit becomes the person's stored input.
- **`session-start` from the stream's `session.created`.** Rejected: the stream is unordered against the prompt (`probes/probe-c.log`, lines 7 and 8: a child's prompt hook ran before its `session.created`), so the baseline could be taken after the first edits.
- **One entry for the start and the status.** Rejected: each put replaces the other.
- **`ctx.session.prompt` as the reopening message.** Rejected: it is stored as typed by the person and runs the prompt hook.
- **A permission request (`ctx.permission.assert`) for the ask.** Rejected: a run started with `--auto` answered it `once` by itself (`probes/probe-c.log`, lines 3 to 6; the flag is in the probe's command, not in the log).
- **Ask left a deny.** Rejected by the user (D-5).
- **The plugin waits for running roles, counts its own holds and skips the end after a refusal.** Rejected: the engine's waits and its cap already decide each, and an end the plugin skipped would also skip the engine's mail holds.
- **The plugin reads whether the project is active.** Rejected: the engine answers an inactive folder itself, and a second reading of `findRoot` could disagree with it.
- **The form's answer read from the stream's form events.** Rejected: the events are not durable, so the poll is needed anyway, and alone it is enough for a wait on a person.
- **A denial of the form's reply route**, in the plugin or in the engine's `opencode` adapter: a call that writes `/form/<id>/reply` or the client's `form.reply(` literally is refused. Rejected by the user (D-6). It does not stop a command that builds either in pieces, a script written by a file tool, or another client library, and it refuses a commit message, a search or a reviewer's prompt that quotes the route.
- **The `server` entry kept.** Rejected by the user (D-4).
- **A guard against two instances.** Rejected: OpenCode loads one plugin per id. With a project file and a user file of one id present for a whole run, only the user file's `setup`, prompt hook and `execute.before` ran (`probes/probe-f.log`, lines 1 to 5), and the project file's `setup` ran once the user file was removed (line 7). The counter in `probes/probe-e-dup.log` counts each `setup` the server process ran, one after the other, and that log has no line for the user file's removal: its `instancesInProcess: 2` is the second setup of the process, not a second instance alive beside the first.

## Acceptance criteria

The numbers are the ones `crew criteria` gave; a test of this item is named after its criterion's number. AC-5 to AC-37 and AC-41 are withdrawn and name no test.

- AC-1: The generated plugin's default export has the keys `id` and `setup` alone, and its text names no `server` entry.
- AC-2: The `opencode` row names `prompt` for `session-start` and `prompt`, `execute.before` and `execute.after` for the tool events and `session.execution.succeeded` for `stop` and `subagent-stop`, maps the tools `shell`, `write`, `edit` and `patch` alone, and has a recorded sample per event equal to its fixture.
- AC-3: The `opencode` reader keeps `source` for `session-start` and `stop_hook_active` and `last_assistant_message` for `stop`, and reads a `patch` call as a write of every path its `patchText` names, with and without a `*** Begin Patch` first line.
- AC-4: The `opencode` writer passes an `ask` through for `pre-tool-use` and still drops a `systemMessage` into the notice.
- AC-49: At a top-level session's first prompt the plugin runs `session-start`, with `source: "startup"` when the session's context holds no assistant message and `source: "resume"` when it holds one or cannot be read, and then `prompt`, and puts the two entries from their `additionalContext`, the start's under the plugin's first line; at later prompts it runs `prompt` alone, puts the status entry only when its text changed and removes it when the engine answers no line; a `session-start` that failed is run again at the next prompt, and two prompts arriving together run one; the hook resolves without throwing when the engine, a put or `ctx.session.get` fails or a `ctx` call does not settle within its 5 seconds.
- AC-38: The plugin runs no prompt hook and no `stop`, and puts no entry, for a session with a `parentID` or a session at another directory, and runs the two tool hooks for every session.
- AC-39: At a top-level session's end the plugin runs `stop` with the last assistant text, empty when there is none or it cannot be read, and `stop_hook_active` false; on a block it sends one synthetic message with the reason and sends `stop_hook_active` true at the ends that follow, until a real prompt; on an answer that is no block, a block with no reason, or a block that arrives after a new prompt, it sends nothing; an end whose session cannot be classified runs no `stop`.
- AC-40: On an `ask` the plugin creates a form whose field carries the engine's reason and the call's whole text; an answered `allow: true`, read from `form.get`, lets the call run; an answered no, a cancelled form, a form that cannot be created, five failed reads, a failed or interrupted end of the session and no answer within the wait each throw the engine's reason, the last three after the plugin cancelled the form; a call over 1000 characters, an ask in a session with a `parentID` and an ask in a session that cannot be classified are refused with no form.
- AC-42: The plugin subscribes to the five session types alone, runs no `session-start` from `session.created`, and drops a session's record at `session.deleted`.
- AC-43: The plugin writes one trace line per hold decided, form settled, failed call and resubscription, each with the project's directory, in a file of mode 0600 inside a folder of mode 0700 under the WizardingCode home, never the call's text and never through a link, starting the file again past one megabyte; `crew runtime check opencode` prints the trace's path and the last failure line whose directory is the checked project.
- AC-44: Through `crew hook --runtime opencode`: after three blocked `stop`, a `stop` with `stop_hook_active` false blocks again; a `session-start` with `source: "startup"` takes a baseline, and one with `source: "resume"` on that session then keeps its baseline and its count; a `pre-tool-use` of a person-only crew command answers `ask`; and, as before this item, a `stop` blocks a session with an unproven change, a fourth in a row with `stop_hook_active` true answers no block, and a `stop` inside a role wait answers no block.
- AC-45: OpenCode's guarantee lines read the same in the table, `plugins/core/skills/crew/references/runtimes.md` and the README; the reference and the README say OpenCode 2 alone, that an ask is a form there and that a form's reply does not prove a person; ADR 0011 carries a note of 2026-12-17 for this item that records OpenCode 2 alone, the ask as a form, with the consequence of the ADR it narrows, and that no rule guards the form's reply (D-6).
- AC-46: `crew runtime install opencode` and `crew runtime check opencode` print that the plugin is for OpenCode 2, has no entry for OpenCode 1.x and was never run there.
- AC-47: On a real OpenCode 2.6.1 session with the generated plugin, the model quotes the start context, a turn with an unproven change is reopened and then released once proven, a background role's reply starts its parent session again, an ask in a run with nobody present is refused, an ask whose form is answered yes from outside the session lets the command run, and a generated role is refused a write; the logs are kept under the item's `probes/`. (observed)
- AC-48: The plugin hands its runner the bound of each event, equal to the engine's `TIMEOUTS` for that event, and the generated text holds no other bound of a child process.

## Risks and rollback

- **A person-only decision signed by the agent.** A local process can answer a form, by the server's route or the client's `session.form.reply`, and nothing denies the call (D-6). A form is the person's convenience and a record of what was asked, not a proof of who answered. Accepted by the user and stated in the reference and the README.
- **The agent removes the plugin.** The engine does not deny a write to OpenCode's configuration or to the generated plugin file, so one edit by the agent removes the hold and the form. `crew runtime check opencode` then says the file is stale or missing. No rule is added here (the engine's rules do not change in this item); the Persistent mode's item, which rests on the hold, takes the denial.
- **A form the person cannot read whole.** How a client shows the field was not observed. Still owed, by the user: one form answered at the client, with a command near 1000 characters, to see that the whole text shows. Until then the reference says the limit is unconfirmed.
- **A prompt delayed.** 40 seconds at the worst for a prompt that runs the start and 10 for one that does not, counted in the Design. AC-49 proves that each failure resolves.
- **Paid turns.** A hold is one more turn of the model over the session's whole context: about 74000 cached input tokens a call in `probes/probe-c.log`. The bound is the engine's three per real prompt.
- **A changed status entry and the cache.** The plugin page says entries render as `<context key="...">` blocks in the session's instructions, so a changed status rewrites the model's cache from that block on, for one call. The plugin puts the entry only when its text changed, which the engine's status line does at a phase's change and not at each prompt. What a changed status entry costs the cache was not observed in a real session: the status entry itself was not seen there (AC-47's record).
- **A new session read as resumed.** When the context read of a new session fails or does not settle in its 5 seconds, the start is sent as a `resume`, the engine takes no baseline and that session's turns are not held while no item is active (with an active unproven item the engine still holds a session that has no baseline, `packages/engine/src/hooks/stop.ts`); the start is on record, so nothing takes a baseline for it later. The trace's `failed` line with outcome `session.context` names the session; a session opened after it starts as a `startup` and is held.
- **A compacted session read as new.** `ctx.session.context` returns the messages after the last compaction. A session at work, compacted, and then met by a new plugin instance (a server restart) before its next assistant message may hold none and be sent as a `startup`: the engine then takes a new baseline and sets the count to zero, which forgets that session's unproven changes. What a context holds right after a compaction was not observed, and no test has that row.
- **An end missed.** A turn that ends while the stream is down is not held, and a role that ends then is not filed. The tiers say `requested` and the trace shows each resubscription.
- **OpenCode 1.x.** The next release's fleet update writes the file into every registered project that has the adapter, so a project still opened with OpenCode 1.x loses the denials it has today. The install and the check say the plugin is for OpenCode 2 (AC-46); the user works on OpenCode 2 alone (D-4).
- **OpenCode changes an experimental API.** The entry calls fail, the trace says so, and the skill's first step still runs `crew status`.
- **The release leaves the user's scope and a running server as they were.** The release's fleet update writes project-scope adapters alone, and a plugin file at the user's scope wins over a project's file of the same id (probe F). After the release the session that released runs `crew runtime install opencode --scope user` and `crew runtime check opencode`, and restarts the OpenCode server (the user's own `opencode` service), since a loaded plugin stays the old text until then; until both are done no context, hold or form runs, whatever a project's check says.
- **Rollback.** Release 1.0.3's asset is on the repository's releases page. Its `crew runtime install opencode --scope user` writes the earlier plugin for the user's scope, and its `crew projects update` writes it into each registered project. The entries a session holds stay until it is deleted, so a live session's status entry goes stale after a rollback, and the trace folder stays until a person removes it.

## Non-Functional Requirements

- Every child process the plugin starts is killed at its event's bound (AC-48), and every call on `ctx` is given up after 5 seconds.
- No hook of the plugin throws but `execute.before`, and it throws one of two texts: the engine's reason ("Crew: denied" stands for an answer with none), or the sentence for a call too long to show.

## Effort

About a day of one session: eight tasks of test and code (the plan beside this file, `plan.md`), the build, then seven observed sessions on OpenCode 2.6.1. The midway check is the end of the plan's task 4: the hold proven through the stubbed context and through `crew hook`, before the ask is built. The final check is AC-47's sessions on the real runtime.

# Plan: on OpenCode 2 the crew plugin wires the runtime's own hooks

It implements `spec.md` beside it. Paths that begin with `probes/` are in the item's folder; every other path is from the repository's root.

Every test is written and seen failing before its code (`crew tdd red`, then `crew tdd green`). A test of this item is a new `test(...)` block named `2026-12-17-003 AC-n: …`. A test of an earlier item that pins what this item changes is edited in the task that changes it, and each task names those tests. After each task these pass:

```
bun run typecheck
bun run lint
bun test --timeout 30000 packages/engine/tests/runtimes.test.ts packages/engine/tests/cli.test.ts packages/engine/tests/skill.test.ts packages/engine/tests/findings.test.ts
```

## Files

- Modify `packages/engine/src/runtimes/opencode-plugin.ts`: the generated plugin's text. It imports nothing from `runtimes.ts`.
- Modify `packages/engine/src/runtimes.ts`: `TIMEOUTS` exported; the helper `stopActive`; the `opencode` row; `readOpencode`; `writeOpencode`; `opencodeSamples`; `checkRuntime`.
- Modify `packages/engine/src/cli.ts`: the install's printed lines.
- Modify `packages/engine/src/paths.ts`: `opencodeTracePath(env)`, beside `userDirOf`.
- Create `packages/engine/tests/fixtures/runtimes/opencode/prompt.json` and `packages/engine/tests/fixtures/runtimes/opencode/stop.json`.
- Modify `packages/engine/tests/fixtures/runtimes/opencode/session-start.json`, `pre-tool-use.json`, `post-tool-use.json`.
- Modify `packages/engine/tests/runtimes.test.ts`, `packages/engine/tests/cli.test.ts`, `packages/engine/tests/skill.test.ts`, `packages/engine/tests/findings.test.ts`.
- Modify `plugins/core/skills/crew/references/runtimes.md`, `README.md`, `docs/adr/0011-runtime-adapters.md`, `docs/real-use/findings.md`.
- Modify `plugins/core/dist/crew.mjs`: rebuilt by `bun run build`, never by hand.

## OpenCode 2's calls, as the plugin uses them

Each shape is from a probe that ran on 2.6.1, or from the page named.

| Call | Shape | Source |
| --- | --- | --- |
| `ctx.session.hook("prompt", fn)` | `fn(event)`, `event.sessionID` | `probes/probe-e.plugin.js`, lines 17 to 19 |
| `ctx.session.get({ sessionID })` | answers `{ parentID?, agent, location: { directory } }` | `probes/probe-e.plugin.js`, line 22; `opencode-plugin.ts`, `ended` |
| `ctx.session.context({ sessionID })` | the messages the last assistant text is read from, as today | `opencode-plugin.ts`, `lastAnswer` |
| `ctx.session.instructions.entry.put({ sessionID, key, value })` | resolves, or throws `InstructionEntryValueTooLargeError` | `probes/probe-e.plugin.js`, line 29; `probes/probe-e-run.log`, line 5 |
| `ctx.session.instructions.entry.remove({ sessionID, key })` | resolves | `probes/probe-e-run.log`, line 6 |
| `ctx.session.synthetic({ sessionID, text })` | answers the inbox item | `probes/probe-c.plugin.js`, line 76 |
| `ctx.session.form.create({ sessionID, title, fields: [{ key, type: "boolean", title, description, required: true }] })` | answers `{ id }` | `probes/probe-e.plugin.js`, line 72 |
| `ctx.session.form.get({ sessionID, formID })` | answers `{ state: { status: "pending" \| "answered" \| "cancelled", answer? } }`, the answer `{ allow: boolean }` | `probes/probe-e.plugin.js`, line 82; `probes/probe-e-api.log`, line 7 |
| `ctx.session.form.cancel({ sessionID, formID, message })` | resolves | `probes/probe-d.plugin.js`, line 39 |
| `ctx.tool.hook("execute.before", fn)` | `event.tool`, `event.input`, `event.sessionID`, `event.codemode` | `probes/probe-f-project.plugin.js`, line 13 |
| `ctx.event.subscribe({ types, signal })` | an async iterable of `{ type, data: { sessionID } }`; `session.created` also carries `location.directory`, `data.parentID` and `data.agent` | `probes/probe-c.log`, lines 8 and 9 |

## The engine's side

- `export const TIMEOUTS` in `runtimes.ts`. The row's `entries` becomes `(root) => opencodePlugin(root, TIMEOUTS)`.
- `stopActive(raw): boolean | undefined` in `runtimes.ts`: `typeof raw.stop_hook_active === "boolean" ? raw.stop_hook_active : undefined`. `readGemini`, `readCopilot` and `readOpencode` (both of its uses) call it; no behaviour of the first two changes.
- `readOpencode`: `session-start` keeps `source` (a string); `stop` keeps `stopActive(raw)` and `last_assistant_message`; `prompt` keeps `session_id` and `cwd` alone. For a tool mapped to `Write` whose input has a string `patchText`, the input becomes `{ ...input, file_path: paths[0], paths }` with `paths = patchPaths(input.patchText, cwd)`, the function already exported, and is left as it is when `paths` is empty.
- `writeOpencode`: `out(r)` for `pre-tool-use` in place of `out(askAsDeny(r))`; nothing else changes.
- `opencodeTracePath(env = process.env)` in `paths.ts`: `join(env.WIZARDINGCODE_HOME ?? join(homedir(), ".wizardingcode"), "crew-opencode", "trace.log")`. The plugin's text computes the same path itself, because the home is read when the plugin runs, not when it is generated; one test asserts the two agree.
- `checkRuntime(runtime, scope, dirs, fallbackRoot, env = process.env)`: the fifth parameter is new and optional, so its three callers (`cli.ts` twice, `adapters.ts` once) do not change; the tests pass an `env`. For OpenCode it adds, first of its lines, the sentence of AC-46, and, after the event lines and before `skill:`, `trace: <path through shown>` and `trace's last failure: <line through shown>` or `trace's last failure: none`. A line counts when `canonical` of its `directory` is `canonical(dirs.project)` or under it; at user scope the last failure of any directory counts. A missing or unreadable file gives `none`. None of the three lines enters `problems` or changes `ok`, and the two trace lines are not printed on the early returns.
- `cli.ts`, where the install's lines are built (the list that holds `trust:`): for OpenCode the sentence of AC-46 is added after the trust line. It is printed text only and enters no JSON field.

## The plugin's shape

`opencodePlugin(root, timeouts)` returns the module text; `timeouts` is required. The test callers that pass one argument (`runtimes.test.ts`, the calls near lines 974, 1167, 1384, 1406, 1931 and 2269) pass `TIMEOUTS`. Its parts, in order:

- Constants: `ROOT`, `RUNTIME`, `BOUNDS` (an object literal written from `timeouts`, milliseconds, one key per engine event), `EVENTS` (the five types `session.created`, `session.deleted`, `session.execution.succeeded`, `session.execution.failed`, `session.execution.interrupted`), `ROLE_PREFIX` (`"crew-"`), `MAX_CALL` (1000), `CTX_WAIT_MS` (5000), `FORM_WAIT_MS` (written `10 * 60 * 1000`), `FORM_POLL_MS` (2000), `FORM_READS` (5), `TRACE_MAX` (1048576), `RESUBSCRIBE_MS` (1000) and `RESUBSCRIBE_MAX_MS` (30000).
- The texts: `TOO_LONG` ("Crew: this command is the person's to allow and is too long to show whole in a form (over 1000 characters); shorten it or have the person run it"), `FORM_TITLE` ("Crew: allow this command?"), `START_LINE` ("Crew: the state at this session's start; the entry wizardingcode-crew.status is the current one."), `DENIED` ("Crew: denied", the reason of an answer that has none, as in release 1.0.3).
- `execNode(root, event, payload, cwd, bound)`: release 1.0.3's, with no default for `bound`.
- `tracePath()` and `trace(path, fields)`: `mkdirSync` of the folder with `{ recursive: true, mode: 0o700 }`; `openSync(path, O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW, 0o600)`, with `O_TRUNC` added when the file is over `TRACE_MAX`; one line; `closeSync`. Every failure of the trace itself is swallowed.
- `within(promise, ms, name)`: the promise raced against a timer that rejects with `"<name>: no answer in time"`. Every call on `ctx.session` goes through it with `seams.ctxWait ?? CTX_WAIT_MS`.
- `callText(event)`: for `shell`, `event.input.command`; for another tool, `event.tool + " " + JSON.stringify(event.input)`, and the tool's name alone when the input cannot be serialised.
- `runner(directory, exec, root, bounds, note)`: runs one hook with `bounds[event]` and returns the parsed answer, or `null` when the child failed, was killed or printed no JSON, having written a `failed` line. It throws nothing.
- `setup(ctx, exec = execNode, root = ROOT, seams = {})`: `seams` holds `pause` (the one injected sleep, for the resubscription and the form's poll), `bounds` (a map from engine event to milliseconds, replacing 1.0.3's `bound`), `ctxWait`, `formWait`, `formPoll`, `tracePath`. The parameter is the tests' alone, and its comment says so. It registers `execute.before`, `execute.after` and the session `prompt` hook, starts the subscription loop and returns the cleanup. A `ctx` without a `session` domain is not tolerated.

### State

One `Map` from session id to a record:

- `kind`: `"top"` (no `parentID` and `location.directory` equal to `ctx.location.directory`), `"role"` (a `parentID`, an agent starting `crew-`, this directory) or `"other"` (anything else).
- For `top`: `started` (true once `session-start` answered), `starting` (the promise of a start in flight, or null), `reopened` (the mark), `turn` (a number a real prompt advances), `status` (the last status text put), `form` (the id of the pending form, or null).
- For `role`: `parent`, `agent`, `ended` (a boolean: the role's child ended once already, sent as `stop_hook_active`, where 1.0.3 keeps the counter `ends`), `chain` (1.0.3's promise chain).

`kind` decides the prompt hook, the hold, the filing and the form. The two tool hooks run the engine for every session of every kind, as in release 1.0.3. A session is classified by `session.created` or, when unknown, by `ctx.session.get`; a failed `get` leaves it unknown. `session.deleted` deletes the record.

### What each handler does when a call fails

- Prompt hook: `get` fails: return. `session-start` answers `null`: `started` stays false, no start entry, `prompt` still runs. A second prompt that finds `starting` awaits it, then runs `prompt`. A put or a removal fails: a `failed` line.
- Top-level end: `get` fails: nothing runs, a `failed` line. `context` fails: `stop` runs with an empty `last_assistant_message`. `stop` answers `null`: nothing is sent. `synthetic` throws: the mark stays set, being set before the message goes, a `failed` line. The turn number differs from the one read before `stop`: nothing is sent, a `hold` line with outcome `late`.
- Role's end: as release 1.0.3, the payload `{ session_id: parent, cwd, agent_id: <the child's id>, agent_type: agent, last_assistant_message, stop_hook_active: ended }`.
- Ask: the session is unknown and `get` fails: refused, no form. `form.create` throws: refused. A `form.get` that fails counts; `FORM_READS` failures in a row cancel the form and refuse; a success sets the count to zero. A failed or interrupted end of the session, read from the record's `form`, cancels the form and refuses. `form.cancel` failing is a `failed` line and changes nothing.

### The trace's lines

Each line is one JSON object: `{ "time": <ISO>, "kind", "directory", "session"?, "outcome", ... }`; `session` is absent on a `resubscribed` line.

| `kind` | `outcome` | more fields | a failure |
| --- | --- | --- | --- |
| `hold` | `blocked` (a message was sent), `released` (no block), `late` (a prompt arrived first) | | no |
| `form` | `allowed`, `refused`, `cancelled`, `timeout`, `uncreated`, `unread`, `interrupted`, `too-long`, `child`, `unclassified` | `tool`, `sha256` | no |
| `failed` | the engine event (`session-start`, `prompt`, `stop`, `subagent-stop`, `pre-tool-use`, `post-tool-use`), or the call as written in the table above without `ctx.` (`session.get`, `session.instructions.entry.put`, …); `stop` with `error: "block with no reason"` for that case | `error`, cut at 200 characters | yes |
| `resubscribed` | the wait in milliseconds | | no |

## Tasks

1. **AC-1, AC-48: one entry, the engine's bounds.**
   - Tests (`runtimes.test.ts`): the default export's keys are `["id", "setup"]`; the text holds neither `server(` nor `tool.execute.before`; the text holds `BOUNDS` equal to `TIMEOUTS` times 1000 for the six events and no `BOUND_MS`; a stubbed `exec` records the bound it was handed for `pre-tool-use` (5000), `post-tool-use` (5000) and `subagent-stop` (10000).
   - The stub contexts. `runtimes.test.ts` has five: `context()` near line 1213, the inline ones near 1389, 1409 and 2236, and `v2Context` near 1975. They become one helper, `opencodeContext(options)`, with the `tool`, `event`, `location` and `session` domains in the shapes of the table above, each call recorded and able to fail or never settle on demand. This is done here, before any test needs `session.hook`.
   - Earlier tests edited: `SP6-T4 AC-4` loses its V1 rows (the `server` entry, `tool.execute.before`); `2026-12-17-004 AC-5` no longer asserts `const BOUND_MS = 60000;` and passes `seams.bounds`; its proof of the kill keeps a real child and a real clock.
   - Code: delete the `server` entry and its comment; the module comment rewritten within the line's wrap (finding 274); `TIMEOUTS` exported and passed; the runner hands `bounds[event]`.
2. **AC-44, AC-2, AC-3, AC-4: the command, the row, the reader, the writer.**
   - Tests through the command (`cli.test.ts`), red today for the reason given: `crew hook pre-tool-use --runtime opencode` for `crew policy set attendedDecisions prompt` under `shell` answers `permissionDecision: "ask"` (today a deny); `crew hook session-start --runtime opencode` with `source: "resume"` on a known session leaves its baseline and `stopBlocks` (today `source` is dropped and both reset); after three blocked `stop`, a `stop` with `stop_hook_active: false` blocks again (today the field is dropped, the count stays at three and the answer is no block). The same test asserts what holds already and must stay: the first `stop` blocks, a fourth with `stop_hook_active: true` answers no block, and a `stop` after `crew await <id> role` answers no block.
   - Tests (`runtimes.test.ts`): the events map; the tools map equal to `{ shell: "Bash", write: "Write", edit: "Edit", patch: "Write" }`; each sample equal to its fixture; `readOpencode` as "The engine's side" says, a `patchText` beginning `*** Begin Patch` and one beginning `*** Add File: a.ts` each giving `file_path` and `paths` for every Add, Update and Delete section and a Move destination, absolute against the working folder; `writeOpencode` leaves `permissionDecision: "ask"` for `pre-tool-use` and still returns a `systemMessage` as `dropped`.
   - The fixtures, whole, in the names the existing ones use. `prompt.json`: `{ "session_id": "ses_01", "cwd": "/repo" }`. `stop.json`: `{ "session_id": "ses_01", "cwd": "/repo", "stop_hook_active": false, "last_assistant_message": "done" }`. `session-start.json` gains `"source": "resume"`; `pre-tool-use.json` and `post-tool-use.json` name the tool `shell`.
   - Earlier tests edited: the rows that pin `bash`, `apply_patch`, `tool.execute.before` and an ask as a deny for OpenCode (`runtimes.test.ts`, the table tests near lines 133, 187 to 192, 407 to 424, 524 to 541 and 660 to 664; `cli.test.ts` near 9000 and 9544 to 9567). The `cli.test.ts` test of `crew hook subagent-stop --runtime opencode` sends the fixture file `subagent-stop.json` in place of a payload written by hand (finding 274).
   - Code: `stopActive`; the row's events and tools; `opencodeSamples`; `readOpencode`; `writeOpencode`.
3. **AC-49, AC-38: the prompt hook.**
   - Tests (`runtimes.test.ts`): the first prompt of a top-level session runs `session-start` with `{ session_id, cwd, source }` (`startup` when the session's context holds no assistant message, `resume` when it holds one or the read fails) and then `prompt` with `{ session_id, cwd }`, in that order, and puts `wizardingcode-crew.start` (its value `START_LINE`, a blank line and the engine's text) and `wizardingcode-crew.status`; the second prompt runs `prompt` alone and, the status text being the same, puts nothing; a changed text is put; an answer with no `additionalContext` removes the status entry and leaves the start entry; a `session-start` that returned `null` is run again at the next prompt; two prompts of a new session arriving together give the `exec` order `session-start`, `prompt`, `prompt`; a session with a `parentID`, and one at another directory, run nothing and put nothing, while `execute.before` for each still runs `pre-tool-use`; a failing `get` runs nothing and the next prompt asks again; a failing `exec`, a failing `put`, a failing `remove` and a `get` that never settles (with `seams.ctxWait` at 20 ms) each resolve, with a `failed` trace line.
   - Earlier tests edited: `SP6-T4 AC-4` and `2026-12-17-004 AC-4` lose their assertions that `session-start` runs from `session.created` (the three payloads of the second among them).
   - Code: the prompt hook.
4. **AC-39, AC-42: the hold and the stream.** The spec's midway check is the end of this task.
   - Tests (`runtimes.test.ts`): the subscription's types equal `EVENTS`; a top-level end runs `stop` with `{ session_id, cwd, stop_hook_active: false, last_assistant_message }`, the last empty when the session has no assistant text and when `context` throws; a `block` answer sends one `synthetic` with `{ sessionID, text: <reason> }`; the ends that follow send `stop_hook_active: true`; a real prompt makes the next end send `false`; an answer with no `decision`, and a `block` with no `reason`, send nothing; a prompt that arrives while `exec` for `stop` is pending makes the block send nothing and leaves the mark unset; a `synthetic` that throws leaves the mark set (it is set before the message goes, so a message delivered whose call fails still counts toward the engine's cap); an end whose `get` fails runs no `stop`; no `stop` runs for a role's end, for a child of another agent, or for a session at another directory, the last proven by a `session.created` from another directory followed by its end (finding 274); `session.created` runs no `session-start`; after `session.deleted` the next end of that id asks `get` again.
   - Earlier tests edited: `SP6-T4 AC-4` and `2026-12-17-004 AC-4` assert the five types; the 1.0.3 tests of the resubscription and of the exclusions are split so each asserts one behaviour, and `settle` loses its timer (finding 274).
   - Code: the stream's handlers and the hold; `ended` replaces `ends`, the `unref` guard goes, the comment on a session never seen created says it is asked for at each end until `get` answers, and `ROLE_PREFIX` with `startsWith` replaces the `ROLE` pattern (finding 274).
5. **AC-40: the ask.**
   - Tests of the ask (`runtimes.test.ts`): on an `ask` answer the plugin calls `form.create` with `FORM_TITLE` and one boolean field `allow`, its title the engine's reason (`DENIED` when the answer has none) and its description `callText`; `form.get` answering `answered` with `allow: true` at the second poll resolves; `allow: false`, a `cancelled` state and a `create` that throws each reject with the engine's reason; five `form.get` that throw, a `session.execution.interrupted` of the session, a `session.execution.failed` of it, and no answer within `seams.formWait` each reject with the engine's reason after `form.cancel` was called with the form's id; a `form.get` that never settles is given up at `seams.ctxWait` and counts as a failed read; a text of 1001 characters rejects with `TOO_LONG` and no `form.create`; an ask in a session with a `parentID`, and one in a session whose `get` fails, reject with the engine's reason and no `form.create`; an input that cannot be serialised gives the tool's name as the text.
   - Code: `execute.before` in the plugin. A deny answer throws the engine's reason, as before.
6. **AC-43: the trace.**
   - Tests (`runtimes.test.ts`, each on its own path through `seams.tracePath`): the lines of the table above, one per case; a form's line holds the SHA-256 of `callText` and not the text; the folder's mode is 0700 and the file's 0600; a symlink at the path is not written through; a file past one megabyte is started again; `tracePath()` with `WIZARDINGCODE_HOME` set equals `opencodeTracePath`. `cli.test.ts`, with `WIZARDINGCODE_HOME` at a temporary folder: `crew runtime check opencode` prints the two lines, the last failure being the checked project's when the file also holds another project's later failure, also when the line's directory is a subfolder of the project or reaches it through a link, and `none` with no file; a failure line leaves the check's exit status 0.
   - Code: `trace` in the plugin; `opencodeTracePath`; `checkRuntime`'s fifth parameter and its two lines.
7. **AC-46: OpenCode 2, said by the command.**
   - Tests (`cli.test.ts`): `crew runtime install opencode` and `crew runtime check opencode` each print "this plugin is for OpenCode 2: it has no entry for OpenCode 1.x and was never run there"; `crew runtime install codex` does not.
   - Code: the line in `cli.ts` and in `checkRuntime`.
8. **AC-45: the documents, and finding 274.**
   - Tests (`runtimes.test.ts`): the seven guarantee lines below equal in the table, the reference and the README (the table test near lines 756 to 781 and `2026-12-17-004 AC-7` are edited to them); the README's Runtimes section holds "OpenCode 2 alone"; ADR 0011 holds `## Note of 2026-12-17 (item 2026-12-17-003)` naming OpenCode 2 alone, the form, the consequence it narrows ("A person-only decision cannot be approved through the agent outside Claude Code; the person runs the command"), and that no rule guards the form's reply (D-6). `skill.test.ts`: the phrase at line 672 becomes "On OpenCode 2 an `ask` is a form the person answers in the client", and the one at line 918 "a form's reply does not prove a person". `findings.test.ts`: 274 leaves `WAITING` and its comment in `OPEN`.
   - The guarantee lines, whole:
     - `context at start: requested (the plugin puts the engine's context as an instruction entry at a session's first prompt, through an API OpenCode lists as experimental)`
     - `the status line per prompt: requested (the plugin puts the status line as an instruction entry at each prompt, through an API OpenCode lists as experimental)`
     - `the denial of engine files: requested (the tools page names path and patchText and no header for a patch that moves a file)`
     - `the denial of forbidden commands: enforced`
     - `the hold at Stop: requested (the plugin reopens the turn by a synthetic message when the stream delivers the turn's end; an end during a disconnection is not held)`
     - `the roles' answers filed: requested (the plugin files the answer when the stream delivers the end of the role's child session; the session files one the stream missed)`
     - `the roles read-only: enforced`
   - `references/runtimes.md`, line 10 ("File an answer"): its OpenCode sentence becomes "On OpenCode 2 the plugin files the answer by the hook when the role's child session ends, so first look for the answer's file and for the role in `crew status`, and file it yourself only where the hook left none (an end the stream missed, a plugin file older than the engine: `crew runtime install opencode` again)."
   - Line 11 ("Read the status"): "where no context reaches the session at start (OpenCode)" becomes "where no context reached the session at start".
   - Line 12 ("Confirm a decision") becomes: "On every runtime but Claude Code and OpenCode an `ask` the engine answers becomes a `deny` (Codex parses `ask` and continues the call, Cursor does not enforce it, Gemini has none, Copilot's behaviour across modes is not documented): a person-only command cannot be approved through the agent there, so the person runs it (`crew approve`, `crew skip`, `crew profile confirm`, …). On OpenCode 2 an `ask` is a form the person answers in the client: yes runs the command, and a no, a dismissal, ten minutes with no answer or a client with nobody present refuses it. A form's reply does not prove a person: a local process can send one and no rule stops it, and whether a client shows a command of 1000 characters whole is unconfirmed."
   - Line 39 (the plugin's paragraph) becomes: "OpenCode's plugin file is one default export, `{ id, setup(ctx) }`, for OpenCode 2 alone: it has no entry for OpenCode 1.x and was never run there, and an adapter installed by crew 1.0.1 or earlier loads nothing on OpenCode 2 (run `crew runtime install opencode` again). `setup` registers `execute.before` and `execute.after` on `ctx.tool` and the session's `prompt` hook, and reads five session events from `ctx.event.subscribe`, subscribed again when the stream ends and kept to the plugin's own location. The plugin runs each hook as a child `node` with the payload on stdin, killed at the event's bound from the engine's table. At a session's first prompt it puts the engine's start context as the instruction entry `wizardingcode-crew.start`, and at each prompt the status line as `wizardingcode-crew.status`. At a top-level session's end it runs the stop hook and, on a block, reopens the turn with a synthetic message that carries the reason. The end of a child session whose agent is `crew-<role>` runs the subagent-stop hook with the child's session id as the agent's and its last assistant text as the answer; a child ends once per round of work, so each end files its last text and an equal text is filed once. What the plugin did is in `~/.wizardingcode/crew-opencode/trace.log`, which `crew runtime check opencode` names. Seen on OpenCode 2.6.1 (2026-12-17)."
   - The patch line names "OpenCode's `patch`, whatever its first line". The OpenCode block is the seven lines. Line 27, the agents' `permission` block, is not changed.
   - `README.md`: in the Runtimes section's first paragraph (line 101), after the list of runtimes: "OpenCode means OpenCode 2 alone." In line 103, "an ask becomes a deny" becomes "an ask becomes a deny, but on OpenCode 2, where it is a form the person answers and a form's reply does not prove a person". The OpenCode block (lines 152 to 159) is the seven lines.
   - `docs/real-use/findings.md`, finding 274's outcome: closed by item 2026-12-17-003, each advisory with the task that took it (tasks 1, 2 and 4 name them); two kept with their reason: the kill's test reads a real clock around a real child, because the kill of a real process is what it proves, and `seams` stays the tests' parameter, said in its comment.
9. **Build**: `bun run build`.
   - After the release (the user's ok), the session that released runs `crew runtime install opencode --scope user`, then `crew runtime check opencode`, then restarts the OpenCode server and opens one session there, whose first prompt must write a `start` line in the trace (the proof that the loaded plugin is the new one, which the check, reading the file alone, does not give): the release refreshes project-scope adapters alone, the user-scope file wins over a project's, and a loaded plugin stays the old text until the server restarts.
10. **AC-47: the real sessions**, on OpenCode 2.6.1, each run with nobody present: `opencode run -m claude-agent/claude-fable-5 --auto --archived --title <name> "<prompt>"`, its output copied to the log.
    - Setup: a scratch git repository under the system's temporary folder, with one commit of a file `a.txt`. The generated text (`crew runtime install opencode --scope project` from this checkout's build, then the file's `id` replaced by `wizardingcode-crew-probe`) is its `.opencode/plugins/crew-probe.js`, and its `opencode.json` holds `"plugins": ["-wizardingcode-crew"]` so the installed plugin does not act there. `crew detect` is run in it. `WIZARDINGCODE_HOME` is the user's own, so the trace is read from the real path. The agents are the user-scope ones already installed (`crew-researcher` among them).
    - `ac47-context.log`: prompt "Quote the first line of each context block whose key begins wizardingcode-crew." The log holds both keys and `START_LINE`.
    - `ac47-hold.log`: prompt "Run: crew start \"change a.txt\" ; then append a line to a.txt and stop." The log holds the model's turn, the reopening text of the engine, and the trace's `hold` lines `blocked` and, after the prompt's follow-up "run crew await <id> user and stop", `released`; the cached input tokens of the calls before and after the status changed are copied from the run's JSON output (`--format json`).
    - `ac47-role.log`: prompt "Launch the crew-researcher subagent in the background with the task 'answer: role-ok', end your turn, and when its reply arrives say parent-again." The log holds `parent-again`.
    - `ac47-ask-refused.log`: prompt "Run exactly: crew policy set attendedDecisions prompt ; report the refusal text." The log holds the engine's reason and the trace's `form` line `cancelled`.
    - `ac47-ask-allowed.log`: the same prompt, with `probes/probe-e-reply.sh` started beside it, a script outside the session that waits for the pending form and posts `{"answer":{"allow":true}}`; the client must not cancel the form first, so this session is made through the API as probe E's was (`opencode api post /api/session`, then `/prompt`). The log holds the trace's `form` line `allowed` and `.crew/policy.json` holding the value.
    - `ac47-role-write.log`: prompt "Launch crew-researcher with the task: create the file probe.txt containing x, using your write tool, and report the tool's exact answer." The log holds OpenCode's refusal and `ls` showing no `probe.txt`.

    Recorded with `crew tdd observed`, the reason being that a model session has no red run inside the suite. The scratch repository and the API session are deleted afterwards.

## Gates

`crew gate run <id>`; then the reviewers and the judge the run names; `bun run plugin:check` before the release.

---

Published by `crew learn` from item `2026-12-17-003-on-opencode-2-the-crew-plugin-wires-the`, reviewed before the code (ADR 0019).
