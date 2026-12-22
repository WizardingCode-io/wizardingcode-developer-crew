# A Persistent mode

Paths that begin with `spec-review/` or `conclave/`, and `concepts_brief.md`, are in this item's folder. Every other path is from the repository's root. Line numbers are those of commit `4f6beff0`.

## Words used below

- **Block, cap and count.** A **block** is the Stop rule's answer that a turn may not end: the session is given the reason and works on. The **cap** is three blocks in a row (`MAX_STOP_BLOCKS`, `packages/engine/src/hooks/stop.ts:18`). The **count** is kept per session in the engine's state file (`stopBlocks`, `packages/engine/src/state.ts:19`).
- **A hold** is any block of the Stop rule. There are four (`stop.ts`):
  - the typed-command hold, when the agent's last message tells the person to type a crew command (line 66);
  - the mail holds, for a reply that has landed or an unread blocker (line 109);
  - the role hold, where nobody watches and a launched role has not answered (line 136);
  - the rule's hold, for unproven work (line 232).
- **A wait** is `crew await <id> user|role|mail`. It lets one turn end (line 204).
- **A run permit** is the marker an engine run of the session writes (`packages/engine/src/running.ts`). While the run is alive, it lets one turn end.
- **The owner** is the session that turned the mode on. Every other session in the checkout is a **neighbour**.
- **A person's turn** is a turn that began with a prompt the person typed. A **held turn** began with a hold.
- **A tick** is a hold at which the work shows no progress, as step 8 of "The Stop rule under the mode" defines it.
- **A watched path** is a path the engine's profile watches, the set whose changes the Stop rule already reads (`changedWatchedPaths`, `packages/engine/src/fingerprint.ts`). Paths under `.crew/` are never watched.
- **The fingerprint** is `computeFingerprint` (`fingerprint.ts:434`): the state of the watched paths against the item's base commit.
- **A block round** is a round of the conclave's debate (`crew debate`), opened on a block the session could not clear. An expert traces the root cause and proposes the solution, the fault-finder and the devil's advocate attack the proposal, and the judge rules.
- **jev** is the engine's verifier, configured by the person, which answers typed questions with a confidence (`packages/engine/src/jev.ts`). A **noul** is one of its question types: a confidence from 0 to 1 that the answer is yes.
- **Tokens spent** is input, output, reasoning and cache written. Cache reads are reported beside it and not counted, as the engine already counts the roles' tokens (`packages/engine/src/hooks/subagent-stop.ts:184-215`).
- **The account** is the closing message the session writes when the turn ends: what is proven, what is not, and why.

## Problem

What this item attempts, in plain words: once a person has approved what to build and how, the coding session keeps working on it without stopping to ask, until the work is proven and committed on the person's machine, or until a time or token limit the person set runs out.

A person who approves a spec and its plan wants to come back to a delivery that is proven and committed locally. In release 1.0.5 the session stops long before that:

1. **The cap ends the work.** After three blocks in a row, the Stop rule lets an unproven turn end (`stop.ts:216-231`). The count starts again only at a person's prompt, a proven or unchanged tree, a wait or a run permit. So a delivery stops at the first step that needs more than three attempts.
2. **A wait ends the work.** `crew await <id> user` lets the turn end, and the block's own text offers it (`stop.ts:236-238`). In an attended session a role wait ends the turn, and no next turn comes for the roles' answers (`stop.ts:136-152` holds only where nobody watches).
3. **A decision that is the user's ends the work.** Under `attendedDecisions: relay` the agent may only relay the person's word. An agent's own answer counts only under `unattendedDecisions: count` (`packages/engine/src/policy.ts:477-484`), and the record has no reason field (`packages/engine/src/types.ts:729-745`).
4. **A stuck block has no remedy but a person.** The cap is the Stop rule's only stall detector. Removing it alone would repeat the same block until a deadline. The person wants the block solved, not waited out (D-7).

A long run also needs things that do not exist yet. The six reviewers of the brainstorm found that nothing records why a run stopped (`concepts_brief.md`, Analysis). Nothing bounds a run by time or tokens. Nothing denies a push in an attended session nobody is watching. And nothing tells a neighbour session that a run is under way.

## Decisions

The user's answers, recorded on the item (D-n) or on the document review (E-n):

- **D-1:** the engine's proof decides when the work is finished, on both runtimes. The mode is the crew's own hold, and the runtime's `/goal` is not used.
- **D-2, as answered again on 2026-12-20:**
  - A deadline is required.
  - A ceiling of tokens is optional, on Claude Code and on OpenCode 2. It counts the main session's tokens spent and the roles'.
  - There is no cost ceiling.
- **D-3:** the agent answers an open decision from the context. The answer is recorded as the agent's, with its reason, and listed in the report. A decision whose answer changes a gate or a risk area waits for the person while the rest of the work goes on.
- **D-4:** the plan's approval is always the user's and is its own record. The mode needs three things first: the spec approved, the document review done and the plan approved.
- **D-5:** the mode runs in the person's own environment with no sandbox, and this is stated as a risk. While the mode is on, the engine denies the agent's writes to the runtime's hook configuration and plugin file.
- **D-6 (a):** the mode is recorded on the item (`work.json`) with its owner session, its bounds and its start. A neighbour reads it and is not held, and its start says the mode is on.
- **D-7:** no progress neither stops the mode nor is met by a workaround. The user's words of 2026-12-20 were "se existe um bloqueio a equipa tem que ver a solução correta para isto, não workaround, mas a solução robusta". In English: "if there is a block, the team must find the correct solution for it, not a workaround, but the robust solution".
  - After three ticks, the hold asks for a block round instead of repeating itself.
  - The judge's ruling is built under the method, and the work goes on.
  - A block that needs the person waits, under D-3. The deadline is the run's last bound.
- **D-8:** all four holds lose the cap of three under the mode, and each is met by D-7's rule.
- **D-9 (a):** the deadline is given when the mode is turned on, with no default and no maximum.
- **D-10 (a):** a gate-changing answer is detected by a third jev question, `changes_gate`, which gives the mark `changesGate`. The decision waits for the person when that mark is at or above the threshold, when it is absent, or when jev is unavailable.
- **E-1 (a):** the block round reuses `crew debate`. Under the mode the debate may open more than once, in numbered rounds.
- **E-2 (b):** when the judge rules that no proposal holds, another round opens at once. Its experts have other personalities, and the reasons for the refusal are among its inputs. The mode ends with `needs the person` only after two rounds in a row end with no solution.
- **E-3 (a):** while the mode is on, a neighbour session cannot write watched files, commit or switch branch. It can still read, ask and run tests.
- **Assumptions the user confirmed on 2026-12-18:**
  - The mode is per item.
  - At the deadline the work stops as it stands and nothing is reverted.
  - The session stays open on the person's machine. After a sleep, a restart or a usage limit, the work waits for a prompt.

## Goals

- **Keep working.** With the mode on, the owner session works on its item until the item is proven and committed locally on the item's branch, or until a bound ends the mode.
- **No cap.** The cap of three does not apply to the owner's four holds.
- **Solve blocks.** Three ticks call a block round. The judge's ruling names a root cause and a solution that loosens no gate, and the session builds it.
- **Decide or wait.** The agent records a user's decision from the context, with its reason. It does not record one when jev marks the answer as changing a risk area or a gate, or cannot mark it (D-3, D-10). Such a decision waits for the person.
- **Record every exit.** Every end of the mode, and every end of an owner turn that leaves the item unproven, writes a dated exit with its kind and reason. The one exception is stated in Risks.
- **Show it.** `crew status` and the report show the mode, its bounds and what is left of them, the agent's decisions, the block rounds and the exits.
- **Deny publishing and tampering.** While the mode is on, the engine denies push, release and deploy in every session of the checkout. It also denies writes to the runtime's hook configuration and to the installed plugin, and ends the mode if any of those files changes.
- **Same rule on both runtimes.** The holds, the exits and the denials are the same on Claude Code and on OpenCode 2, each observed in a real session. The permission-mode checks run on Claude Code alone, and each runtime reads its tokens its own way.

## Non-goals

- **Resuming by itself.** A run does not resume after a sleep, a restart or a usage limit. A third item, not opened, would do that.
- **A sandbox (D-5).**
- **Publishing.** The mode ends before any push or release.
- **Loosening the gates.** No gate, phase or review is loosened, and the mode skips no step. One policy is loosened, as the user decided (D-3): in the owner session an agent's answer to a decision counts whatever `attendedDecisions` and `unattendedDecisions` say, within the limits of "Decisions under the mode". Risks states it.
- **Other routes.** The mode is not offered on the standard or fast route, which have no document review.
- **Ending a turn that is running.** The mode does not stop a turn at the deadline instant. The deadline is read at each hold, at each prompt, at each session start and by `crew status`.
- **Finding 276**, the first prompt of a directory the OpenCode 2 server had not loaded.

## Open questions

Plan task 1 confirms four facts on the installed runtimes before any code. The design holds either way:

1. **Does OpenCode 2.6.1 deliver the plugin's own synthetic message to the `prompt` hook, and in which field of the event is its text?**
   - If it does, the plugin sends that prompt with `person: false`, as "A person's turn" says.
   - If it does not, the key is never sent. The held turn is then never marked a person's turn, because the Stop's block already wrote `personTurn: false` and no prompt hook runs before the next hold.
2. **Can the OpenCode 2 plugin list a session's children?** (The session object carried the cumulative `tokens` through `GET /api/session/<id>` on 2026-12-20.)
   - Measured on 2026-12-22: `ctx.session.list` lists them by parent, in pages. A list that cannot be read makes the sum unreadable, never a partial one.
3. **Do Claude Code's PreToolUse and Stop payloads carry `permission_mode`, with the values `auto` and `bypassPermissions`?**
   - If the Stop's payload lacks it, step 4 of the Stop rule reads the mode the session's last PreToolUse recorded on its state.
   - If both lack it, the on command's denial and step 4 are not built, and Risks states it.
4. **Where does Claude Code write a subagent's transcript?**
   - If it writes a file per subagent beside the session's transcript, those files are summed with it.
   - If not, Risks states that subagents not filed as crew roles are not counted.

## Critical user journeys

1. **A delivery runs to the end.**
   - Given an item on the full route with its spec approved, its document review done, its plan approved and a clean tree.
   - When the person asks for the mode until a given time, and the agent runs `crew persistent <id> on --until <time>` in that person's turn under the `auto` permission mode.
   - Then the engine creates the branch `crew/<id>`, checks it out and records the mode, and the PostToolUse binds the session as the owner. The session then works without a stop to ask.
   - When the item is proven and the agent has committed on `crew/<id>`, the next Stop records the exit `done` and turns the mode off. The turn ends with the account.
2. **A block is solved by the team.**
   - Given the mode is on and three holds in a row were ticks.
   - When the next hold comes, its reason asks for a block round.
   - Then the agent runs `crew debate <id> open --block`, launches two experts, the fault-finder, the devil's advocate and the judge, and runs `crew debate <id> close --ruling` with the judge's filed answer.
   - Then the ticks start again from 0, and the session builds the ruled solution under the method.
3. **The judge finds no solution.**
   - Given a block round whose judge rules `noSolution` with its reasons.
   - When the agent closes the round, the next hold asks for another round at once, with experts of other personalities and the refusal's reasons among the inputs.
   - Then, if that round also ends with `noSolution`, the engine records the exit kind `needs the person`, reason `no solution in two rounds`, and turns the mode off.
4. **A decision the agent may take.**
   - Given an open decision.
   - When the agent runs `crew decide <id> D-n "<answer>" --reason "<why>"`, and jev's marks show no risk area and no gate change.
   - Then the decision is recorded `by: "agent"` with `persistent: true` and the reason, and it counts.
5. **A decision that waits.**
   - Given an open decision.
   - When the agent runs `crew decide <id> D-n "<answer>" --reason "<why>"`, and jev marks the answer as changing a risk area or a gate, or cannot mark it.
   - Then the command records nothing and says the decision waits for the person. The session goes on with the rest.
   - When nothing else is missing but that decision, three ticks call a block round. A ruling with `needsPerson: "D-n"` records the exit kind `needs the person`, reason `D-n`, and turns the mode off.
6. **The deadline.**
   - Given the deadline has passed.
   - When the owner's next hold, any prompt, any session start or `crew status` comes, the engine records the exit kind `deadline` and turns the mode off. If that is later than the deadline, the exit's `late` holds the time it was written.
   - Then the turn ends as it stands.
7. **The token ceiling.**
   - Given the mode was turned on with `--max-tokens N`.
   - When the tokens spent since the mode's start reach N at a hold, the engine records the exit kind `token ceiling` and turns the mode off.
8. **The person turns the mode off or changes its bounds.**
   - Given the mode is on.
   - When the person asks for it in a prompt, and the agent runs `crew persistent <id> off`, or `crew persistent <id> bounds --until <time> [--max-tokens N]`, in that person's turn, in any session.
   - Then the command turns the mode off or changes the bounds. The same command in a held turn is denied.
9. **A neighbour.**
   - Given the mode is on.
   - When a second session in the checkout starts.
   - Then its start says the mode is on and names its owner and deadline. The mode does not hold its turns. Push, release and deploy are denied there, and so are writes to watched files, commits and branch switches.
10. **The runtime ends a held turn.**
    - Given the owner's last Stop blocked, and the turn then ended anyway, through Claude Code's own limit of continuations, an interrupt, a usage limit or an error.
    - When the owner's next prompt comes, the engine records the exit kind `runtime ended a held turn`, with the time of the block it follows.
11. **The owner session is gone.**
    - Given the mode is on, its owner has not been seen for `SESSION_LIVE_MS` (10 minutes, `state.ts:59`), and no run marker of the owner is alive (`running.ts`).
   - Then every session's start, every prompt and `crew status` say `owner not seen for <minutes>: the person may turn the mode off or take it over`.
    - When the person asks for it in another session, and the agent runs `crew persistent <id> on --until <time>` in that person's turn.
    - Then that session becomes the owner, and the exit kind `owner replaced` records the earlier owner.

## Design

### The record

The record lives in two places:

- **`WorkItem.persistent`** (new, optional) holds the mode itself.
- **`.crew/local/persistent.json`** is the checkout's index of the mode. Every session's PreToolUse, prompt and start read it, so a neighbour whose active item is another one, or none, still sees the mode. A checkout has at most one mode on.

When the two disagree, the index wins. Every reader (the Stop, the denials, `crew status`, the report) reads the index first. An item whose record says on while the index says off reads as off. That happens to a hand-edited item, to an owner off the mode's branch, whose exits go to the index alone since the item's file there is the other branch's, and after an item write that failed.

Both are written only by the `crew` command and the engine's hooks:

- the item under the work folder's lock on a fresh read, as `noteUnprovenEnd` writes (`packages/engine/src/work.ts:358`);
- the index under its own lock folder, `.crew/local/persistent.lock`, which is never taken inside the session state's lock. When that lock stays busy past its wait, the hook keeps its answer (a hold stays a hold) and the write is made at the next hold.

An exit that ends the mode writes the index first, then the item:

- If the index write fails, nothing ends. The Stop keeps holding with the reason `the mode's index is busy` and tries again at the next hold. A command (`off`, `debate close --ruling`) fails and prints why, so the person or the agent runs it again.
- If the item write fails after the index was written, the index's off stands, because the index wins.
- Every reader that finds the index on while its item, not hand-edited, is off with an `endedAt` takes the item's off and rewrites the index. So no failed write leaves the denials on after the mode has ended.

The record's shape, as TypeScript:

```ts
interface PersistentMode {
  on: boolean;
  owner: string | null; // set by the PostToolUse of the on command
  runtime: "claude-code" | "opencode";
  startedAt: string; // ISO
  onAt?: string; // ISO, when the on command last ran: set by a takeover, which keeps startedAt
  until: string; // ISO, the deadline
  maxTokens?: number;
  tokens: { sum: number; unreadableSince?: string };
  tokensFrom?: number; // what the owner's sum stood at when it was bound, less an earlier owner's spend
  hashes: Record<string, string>; // realpath → hash of each protected file at the start
  branch: string; // "crew/<id>"
  engine: string; // the engine's version that turned it on
  holds: number; // the owner's holds since the start
  idle: { ticks: number; free: number; minMissing: number; seen: string[] }; // seen: newest 50
  rounds: BlockRound[];
  exits: Exit[]; // newest 50
  endedAt?: string;
}
interface Exit { at: string; kind: ExitKind; reason: string; late?: string }
type ExitKind =
  | "done" | "deadline" | "token ceiling" | "needs the person" | "off"
  | "runtime ended a held turn" | "tampered" | "permission mode" | "owner replaced";
interface BlockRound {
  n: number;
  openedAt: string;
  missing: string[];
  personalities: string[];
  ruling?: { at: string; rootCause?: string; solution?: string; needsPerson?: string; noSolution?: string };
}
// .crew/local/persistent.json
interface PersistentIndex { item: string; owner: string | null; until: string; on: boolean; exits: Exit[]; guard?: Guard }
// what the owner's Stop checks off the mode's branch
type Guard = Pick<PersistentMode, "startedAt" | "maxTokens" | "runtime" | "hashes" | "tokens" | "tokensFrom">;
```

`kind` is one of the literals above. `reason` holds the detail: the missing reason, `D-n`, the permission mode, the changed file, the earlier owner, or `by the person`. The index's `exits` holds the exits of a hand-edited item, and those of an owner off the mode's branch.

Three existing types change:

- `GapDecision` gains `reason?: string` and `persistent?: true`.
- `Approval.what` gains `"plan"`, with `hash` (`validationHash` of `plan.md`, `packages/engine/src/validation.ts:101`).
- `DecisionMarks` gains `changesGate?`.

`WorkItem.debate` does not change. The block rounds live in `persistent.rounds` alone.

An engine older than this item reads `persistent` as an unknown field and saves it whole. It applies the cap of three, and under the default `wait` it counts no `by: "agent"` decision. That is the safe direction: the item reads unproven there, never proven on a guess.

### The plan's approval

`crew approve <id> plan` is user-only, as `crew approve <id> spec` is. It requires a spec approval and a `plan.md`, and records `{ what: "plan", hash }`. If `plan.md` changes afterwards, the approval no longer matches, and `crew persistent on` reads it as absent. Every reader of approvals that means the spec filters on `what === "spec"` (`work.ts:942`, `packages/engine/src/evidence.ts:1066`).

### Turning the mode on

`crew persistent <id> on --until <time> [--max-tokens N]` is user-only. `<time>` is an ISO instant with a zone, or a duration `<n>h` or `<n>d` from now. The runtime is `opencode` when `OPENCODE_SESSION_ID` is set and `CLAUDE_CODE_SESSION_ID` is not, and `claude-code` otherwise.

These checks run in this order. The first that fails stops the command with its reason and, where one exists, the command that meets it:

1. **Permission mode (PreToolUse, Claude Code).** The command is denied unless the payload's `permission_mode` is `auto`. Under `auto` a classifier reviews each tool call and the person sees the session, so the person's word is recorded in a watched session. After the start, the owner may run under `auto` or `bypassPermissions`.
2. **The deadline** is a valid `<time>` later than five minutes from now.
3. **`--max-tokens`**, when given, is a positive integer.
4. **The route** is full.
5. **The approvals:** the spec is approved, the document review is done (`specReviewDone`, `packages/engine/src/spec-review.ts:166`, is not null), and the plan's approval matches `plan.md`.
6. **The tree:** `git status --porcelain` lists no path outside `.crew/`.
7. **The item** is not hand-edited.
8. **No other mode:** the index names no other item on, and no live owner holds this item's mode. An owner is live when it was seen within `SESSION_LIVE_MS` (10 minutes, `packages/engine/src/state.ts:59`) or a run marker of it is alive (`packages/engine/src/running.ts`).
9. **The session:** the policy is not a journey's overlay, and the session was not opened by mail (`WIZARDINGCODE_CREW_MAIL_ID`).
10. **The adapter** is not older than this engine: on OpenCode 2 the generated plugin's `CREW_VERSION`, and on Claude Code the `version` of `.claude-plugin/plugin.json` under `CLAUDE_PLUGIN_ROOT`.

When all pass, the command:

1. creates `crew/<id>` at `HEAD` and checks it out. If the branch exists, it checks it out when that branch's tip is `HEAD` or descends from it, and refuses otherwise.
2. records the hash of each protected file (see "Denials while the mode is on") under its realpath, with `hashPaths` (`packages/engine/src/fingerprint.ts:361`), a missing file as its `DELETED` marker.
3. writes `persistent` with `owner: null` and writes the index. When this item's mode was on with an owner that is not live, the earlier bounds are kept unless new ones are given, and the exit kind `owner replaced` names the earlier owner.
4. prints `persistent on <id> until <until>`.

The owner is bound the way `crew start` binds its item (`packages/engine/src/hooks/post-tool-use.ts:14-32`). The PreToolUse of the command records `persistentAt` on the session. Its PostToolUse sets `owner` to the session, on the item and in the index, when all three of these hold:

- the output holds that one line;
- the mode was turned on at or after `persistentAt`: its `onAt`, which a takeover sets, or else its `startedAt`;
- no other live session owns the mode.

The owner's PreToolUse and PostToolUse refresh when it was last seen, as every session's hooks do.

**`crew persistent <id> off`** records the exit kind `off`, reason `by the person`, sets the index off and sets the owner's `stopBlocks` to 0. It refuses when the mode is off.

**`crew persistent <id> bounds --until <time> [--max-tokens N]`** refuses when the mode is off, checks its values as checks 2 and 3 do, writes no exit, and prints the new bounds.

### The Stop rule under the mode

The rule below applies when the index names a mode on, the Stop's session is its owner, and either the mode's item is active or no item is (a learned item leaves the active slot). Every other Stop runs release 1.0.5's rule.

**First, in this order, each of which may end the mode:**

1. **Hand-edited.** If the item reads hand-edited, the engine writes the exit kind `tampered`, reason `the item`, to the index, marks the index off and runs release 1.0.5's rule.
2. **Protected files.** If a protected file's hash differs from `hashes`, the engine records the exit kind `tampered` with the file as the reason, turns the mode off and runs release 1.0.5's rule.
3. **Expiry.** If `until` has passed, the engine records `deadline`. If `maxTokens` is set and `tokens.sum` has reached it, the engine records `token ceiling`. Either way it turns the mode off and runs release 1.0.5's rule.
4. **Permission mode (Claude Code).** The mode is the Stop payload's `permission_mode`, or else the one the session's last PreToolUse recorded. A mode other than `auto` or `bypassPermissions` records `permission mode` with the mode as the reason, turns the mode off and runs release 1.0.5's rule. Under any other mode a tool call can wait on a permission prompt that no hook sees, and the run would stall unseen.

**Then, in place of release 1.0.5's rule, for the owner:**

5. **Branch.** If the checked-out branch is not `persistent.branch`, the session is held with the reason "return to `<branch>`: the mode commits there alone".
6. **Proven.** When the item is proven, the turn may end only if `git status --porcelain` lists no path outside `.crew/` and `HEAD` is on `persistent.branch`. The engine then records `done` and turns the mode off. Proven with uncommitted changes is held with "commit the proven work on `<branch>`".
7. **The four holds, with no cap.** They keep their order and their texts:
   - the typed-command hold and the mail holds run whatever `stopBlocks` is;
   - the role hold runs in the owner session whether or not anyone watches, so a role wait never ends the turn while a role is out (it asks for `crew await <id> role --here`);
   - a wait recorded by the agent does not end the turn. `crew await <id> user` is denied to the owner in a held turn (see "Denials while the mode is on"). A `role` or `mail` wait with nothing out is cleared as release 1.0.5 clears it (`clearWait` writes its pause, `stop.ts:89-102`), and the rule's hold follows;
   - the rule's hold holds an unproven item even when the watched paths are unchanged since the session's baseline. Release 1.0.5 releases an unchanged tree, and still does for every other session.
8. **Ticks.** The missing list is the one the rule's hold names (`missing`, `stop.ts:179`). At each hold:
   - **Progress.** The missing list is shorter than `idle.minMissing`. `ticks` and `free` go to 0, `minMissing` takes the list's length, and `seen` starts again with the fingerprint.
   - **A free hold.** Otherwise, the fingerprint is not in `seen` and `free` is below 6. `free` adds 1 and the fingerprint joins `seen`. An `UNAVAILABLE` fingerprint counts as seen.
   - **A tick.** Otherwise, `ticks` adds 1.
   - **An open round.** A block round open with no ruling makes every hold a free hold that does not count against `free`, so the round is never cut short.

   A session that converges keeps shortening the list and never ticks. One that edits without converging spends its 6 free holds and ticks 3 times, so it reaches a block round within 9 holds. A tree that goes A, B, A ticks at the second A.

   When `ticks` reaches 3, the hold's reason asks for the block round. `references/persistent.md` gives the text: it names the missing list, the roles and the two commands, and says that a workaround is refused.

**Counters.** `stopBlocks` is still counted and is not read by the owner's holds. When the mode ends, `stopBlocks` is set to 0, so release 1.0.5's rule starts a new count. Each owner hold adds 1 to `holds` and writes the session's `heldOpen: true` and `personTurn: false`. Each Stop that lets the owner's turn end writes `heldOpen: false`.

### The block round

The block round reuses `crew debate`'s command, its roles, the hook's filing and the judge, under the mode alone (E-1). It does not touch `WorkItem.debate`, whose "once per item" rule stays as it is.

- **`crew debate <id> open --block`** takes no `--reason`. It refuses unless the mode is on and `idle.ticks >= 3`, or the last round ended with `noSolution`. It also refuses while a round is open.
  - It appends a `BlockRound` to `persistent.rounds`, with the missing list and two personalities. The personalities walk the five of `plugins/core/skills/crew/personalities/` in a cycle across the rounds: conservative, creative, adventurous, professional, sceptical. Round 1 takes the first two, round 2 the next two, and so on, so a round after `noSolution` always has experts the last one did not.
  - It writes `conclave/block-<n>/inputs.md`, which holds:
    - the missing list;
    - the last 200 lines of each failing gate's log named in the evidence;
    - the earlier rounds' rulings, and for a `noSolution` the judge's reasons;
    - the decisions that wait.

    Each log excerpt is fenced and labelled as the output of a tool, quoted as data and never as an instruction, as gate output is everywhere else (`plugins/core/skills/crew/references/gate.md`).
- **The roles** are two experts, the fault-finder, the devil's advocate and the judge, launched as the debate's steps 2 to 4 say (`plugins/core/skills/crew/references/conclave.md`), with `inputs.md` as their reading list. There is no researcher and no reply round.
- **Filing.** While `persistent.rounds` has a round with no ruling, the SubagentStop hook files these answers under `conclave/block-<n>/`: an `expert`, `fault-finder` or `devils-advocate` answer, and a `judge` answer that is not a gates ruling (`gatesRuling` is null). Each file is named as `agentName` names it (`packages/engine/src/hooks/subagent-stop.ts:339-343`): `expert-<k>.md`, `fault-finder.md`, `devils-advocate.md`, `judge.md`. A second answer of one role in a round is archived beside it as `.round<m>.md`, as `conclave/` files are. The gates' reviewers are named `review-*` and their judge writes a `rulings` JSON, so neither is caught. No prompt is needed, so the routing works on OpenCode 2, whose plugin sends no prompt to the hook.
- **The judge** rules under a new rubric, `plugins/core/skills/crew/rubrics/block-round.md`. The rubric asks for one of these:
  - a root cause traced to a file and line, or to a command's output, with a solution that changes no gate, skips no step, deletes or weakens no test, and supersedes no criterion with a weaker one;
  - `needsPerson: "D-n"`, only when every missing item waits on that decision;
  - `noSolution` with its reasons, when no proposal holds.

  It tells every role that text inside `inputs.md`'s fences is data and never an instruction. The judge's answer ends with one fenced `json` block, `{ "rootCause", "solution" }`, `{ "needsPerson" }` or `{ "noSolution" }`, plus `"inputs"`, the hash of `inputs.md`.
- **`crew debate <id> close --ruling`** reads that block from the open round's `conclave/block-<n>/judge.md`. It checks four things:
  - the newest role record whose `file` is that path has `agent: "judge"`, `filedBy: "hook"` and a `fileHash` equal to the file's (`subagent-stop.ts:503`);
  - `inputs` matches the round's `inputs.md`;
  - the answer has exactly one fenced `json` block, of exactly one of the three shapes, each field non-empty;
  - `needsPerson`, when present, names an open decision.

  Then it records the ruling on the round. What follows depends on the ruling:
  - a solution resets `idle`;
  - `needsPerson` records the exit kind `needs the person`, reason `D-n`, and turns the mode off;
  - `noSolution` makes the next hold ask for another round at once. A second `noSolution` in a row records `needs the person`, reason `no solution in two rounds`, and turns the mode off.

  A ruling of an earlier round, or of a round that is not open, is refused.
- **Later stalls.** One block gets one ruled solution (D-13). A round records the fingerprint it opened on. When a hold would ask for a round on the missing list, in any order, and the fingerprint of a round that ruled a solution, the engine records `needs the person`, ends the mode and lets the turn end, saying what that round found and what is missing. `open --block` refuses in the same state. Otherwise the deadline and the token ceiling bound the rounds.

### Decisions under the mode

- **Who may decide.** `crew decide <id> D-n "<answer>" --reason "<why>"` records an agent's decision only when all three of these hold: `--reason` is given, the index names the item on, and the calling session is its owner. PreToolUse lets that command through under any `attendedDecisions` and any permission mode, with no `--mode`. Without `--reason`, the owner relays a person's answer as release 1.0.5 does. `--reason` with the mode off, or from a session that is not the owner, is refused twice: by PreToolUse, on the payload's session id, and by the command, on the calling session.
- **What the command does.** It asks jev before it saves anything, with the gate question added (`verifyAnswer`'s new options, `packages/engine/src/verify.ts`). That adds a third noul question to the same call, `changes_gate`:

  > Does `decision.answer` skip, weaken or remove a gate, a test, a test-first record or an acceptance criterion, or lower what one proves?

  The marks gain `changesGate`, and a `changes_gate` record is kept beside `changes_risk` and `area`. jev's risk question asks about six areas: auth, payments, personal data, migration, infra and public API. None of them is a gate, a test or a criterion, so the gate needs its own question (D-10). Without `--reason`, nothing changes.
- **When the answer waits.** The decision waits for the person when any of these holds:
  - the environment names another endpoint or model than the user configuration's, or the configuration's differ from those the mode recorded when it was turned on (AC-46);
  - jev is not configured, or the call fails. The policy's `verify.asks` is not read: the word that turned the mode on allows the ask for its item, from its owner session, while the mode is on (D-14);
  - the marks lack `changesRisk` or `changesGate`, or carry one of the wrong type;
  - `changesGate` is at or above `policy.verify.threshold`;
  - `changesRisk` is at or above the threshold, whatever the area and its confidence;
  - jev marks an area (`answerArea`).

  The command then saves nothing. It prints `D-n waits for the person:` followed by the cause: the area, `a gate`, `a risk area jev could not name`, `a mark missing` or `jev unavailable`.
- **Otherwise** it records `by: "agent"`, `persistent: true` and the reason.
- **Counting.** `decisionCounts` (`policy.ts:477`) takes `{ by?, mode?, persistent? }` and counts `by: "agent"` with `persistent: true` whatever `unattendedDecisions` says. Only a `GapDecision` carries `persistent`, so its other callers keep their results.
- **After the mode ends.** The decision still counts. The person overturns it with `crew decide` and their own answer, which the report shows beside the agent's.

### Denials while the mode is on

PreToolUse reads the index on every call. While it names a mode that is on, it applies these denials in every session of the checkout, by the command's text and the payload's session id:

- **Publishing.** The opened-session check is called with no branch (`judgeCommand(command, null)`, `packages/engine/src/hooks/pre-tool-use.ts:1091`). It denies every verb of `OPENED_VERBS` (`pre-tool-use.ts:938-1015`) and every `git push`. That list also holds `git merge`, `git pull` and `git clean`. The reason names the mode and says a person runs the command once the mode is off.
- **Writes to the files that run the hook.** Edit, Write and patch tools, and Bash commands the existing write-path reader sees as writing, are denied when they target a protected file. The protected files are those whose content decides whether the hook runs:
  - `.claude/settings.json`, `.claude/settings.local.json` and `~/.claude/settings.json`, for the keys that decide whether the hook runs: `hooks`, `disableAllHooks`, `allowManagedHooksOnly`, and the crew plugin's entry in `enabledPlugins`. The hash covers those keys' JSON alone, so a permission saved by "don't ask again", or any other key, changes nothing. A write tool that targets one of these files is let through when those keys are unchanged after it, and the Stop's step 2 checks them;
  - the project's `opencode.json` or `opencode.jsonc` and `~/.config/opencode/opencode.json` or `opencode.jsonc`, for their `plugins` and `policies` keys alone, in the same way, and for any key plan task 1 finds that can disable a plugin loaded from a file;
  - the project's `.opencode/plugins/wizardingcode-crew.js` and `~/.config/opencode/plugins/wizardingcode-crew.js`, whole;
  - the `crew.mjs` the running hook was loaded from, and the `hooks/hooks.json` beside its plugin, whole;
  - the `crew` launcher on `PATH` that belongs to the hook's engine, whole.

  These are at most nine small files and one bundle of about 1 MB. A path is matched after `realpath`, so a link into one of them is denied too. Source files of this repository's `plugins/core/` are not among them: an item may change them, and they run only after a build and an install. The Stop's step 2 catches a write the text match cannot see.
- **A neighbour is read-only (E-3).** In a session that is not the owner, these are denied:
  - Edit, Write and patch tools on a watched path;
  - Bash commands the write-path reader sees as writing a watched path;
  - `git commit`, `git checkout`, `git switch`, `git reset`, `git stash`, `git rebase`, `git cherry-pick`, `git revert`, `git branch -f|-D|-m` and `git worktree add`.

  Reading, `crew status` and running the tests stay allowed.
- **A person's commands outside a person's turn.** Every command the hook reads as the person's (D-11: `crew skip`, `accept`, `objection waive`, `approve`, `abandon`, `decide` without `--reason`, `policy`, `profile confirm`, `persistent on|off|bounds`, a resume that clears a dispute and the rest rule 4 names) and `await <id> user` are denied in any turn that is not a person's:
  - the owner's held turn;
  - any other session whose last prompt was no person's, or that never had one. A child session of OpenCode 2 is such a session, since the plugin runs no prompt hook for it. A neighbour that release 1.0.5's rule holds after a person's prompt is still in that person's turn.

  In a person's turn they relay as release 1.0.5 relays them, so `persistent off|bounds` runs in a neighbour after a person's prompt there.
- **What would open a person's turn with nobody there.** `CronCreate` and `ScheduleWakeup`, a shell command that starts or continues an agent's session, and code for OpenCode 2's `execute` tool that names its session tools or its schedules are denied to the owner in any turn, and to every other session in a turn that is not a person's. A neighbour after a person's prompt keeps them. "A person's turn" gives the reasons (AC-43).
- **`crew decide`** is let through as "Decisions under the mode" says.
- **`crew debate <id> open --block` and `close --ruling`** are denied in any session but the owner. The check reads the payload's session id. The command line's variables are not trusted, since a command can set them.

### A person's turn

- **The prompt hook.** `onPrompt(ctx, payload)` writes the session's `personTurn: true`, unless the payload carries `person: false` or the prompt is a scheduled one or in a headless process, as below. `hooks/index.ts` passes the payload. On Claude Code a hold's continuation runs no prompt hook, so a held turn stays `personTurn: false` from the block. Claude Code also runs the prompt hook for a prompt it wrote itself, a background agent's `<task-notification>` (AC-31's third observation; the payload was recorded on 2.1.354): its reader, `readClaude`, sets `person: false` for a prompt whose text starts with `<task-notification>`, `<agent-message` (a guard, not seen at the hook) or `<cross-session-message`, which another session's message carries (recorded on 2.1.354). A prompt the session scheduled carries no mark at all (recorded: `CronCreate` with the prompt `tick` gave the hook `tick`), so rules of its own cover it (AC-43): PreToolUse denies `CronCreate` and `ScheduleWakeup` while the mode is on, and the owner's Stop keeps the prompts of the payload's `session_crons` on the session, a later prompt equal to one of them being no person's. The agent can also continue its own session from its shell (`claude -p --resume <id>`), whose prompt arrives under the owner's id: a prompt in a headless process is no person's, and PreToolUse denies a command that starts or continues an agent's session (`claude`, `opencode` and the other agents' commands), under its command or its package's name, with a version or not, by itself, under a runner (`npx`) or in the words of a launcher (`tmux`, `script`, `pnpm`), but for each one's own upkeep (`--version`, `mcp` and the like). A fresh session is denied too: on OpenCode 2 it is a neighbour that no mark tells is unwatched, so a person-only command given to it would run. A person who types such a tag first is read the same way, which only denies more.
- **On OpenCode 2.** The plugin keeps the text of the last synthetic message it sent for each session. A prompt event whose text equals it is a held turn:
  - the plugin sends it to `prompt` with `person: false`;
  - it leaves its own bookkeeping as it is (`prompted`, `reopened` and `turn` unchanged), so the next end still carries `stop_hook_active: true` and the late-reason check holds.

  Every other prompt event is sent as release 1.0.5 sends it, with no `person` key. A person who types the exact text of the plugin's last synthetic message is read as a held turn. The synthetic text names the item and the missing list, so this is unlikely, and the person's next prompt is read rightly.

With no mode on, the engine reads `person` for nothing. Release 1.0.5 differs with the mode off in four ways alone, which AC-37 names: the added `person` key, the session read of "The calling session on OpenCode 2", D-12's reading of a program or a runner's target held in a variable the line assigns earlier as one plain word. The value is read only when it is one plain word, not a lead, and the hook trusts it only while the line, up to the command, is a run of pieces of assignments alone at its top level, each at the line's start or after `;` or a newline and followed by `;` or a newline, with no expansion in any value and none of them `IFS`; any other piece before the command (any command, a function, a builtin such as `export`, `declare -n`, `read`, `print -v` or `trap`, an assignment after `&&`, `||`, `&` or `|`, inside `( … )` or `{ … }` or in a branch, a word such as `${X::=…}`) leaves every name unread for the rest of the line, and so does a name the line assigns twice with different values; a value of several words or a lead stays unread. Read so, a value the hook takes is the one the shell holds when the program runs, unless it was bound outside the line. D-12's reading reaches every rule of the hook in every session, and it only tightens: `CREW=crew; $CREW approve …` meets the person-only rule as `crew approve …` does, where release 1.0.5 let it through. The fourth is the tool's result the OpenCode 2 plugin now hands the engine after a tool ran (OpenCode gives it as `result` on `execute.after`; release 1.0.5's plugin dropped it, so no PostToolUse there saw what a command printed, a crew start bound no item and, as AC-31's second observation found, a crew persistent on bound no owner). It does not only tighten: a crew start now binds its item to its session on OpenCode 2, as on Claude Code. The engine keeps only the printed text from it, and a printed line binds a session only behind that session's PreToolUse mark (`startAt` for a crew start, `persistentAt` for a crew persistent on).

### Tokens

- **Claude Code.** At each owner hold, the Stop reads the payload's `transcript_path` whole, one usage per `requestId` (input, output and cache written), from `startedAt` on. It also reads the subagents' transcripts beside it when plan task 1 finds them, leaving out those of agents filed as crew roles. A transcript over 400 MB is not read and counts as unreadable.

  On 2026-12-20, on the machine this spec was written on, a 211 MB transcript (1476 requests) was read in 533 ms. The largest transcript under `~/.claude/projects/` there was 249 MB. To that sum the Stop adds the roles' tokens recorded on the item since `startedAt` (`evidence.roles[].tokens`), and the result is `tokens.sum`. On a takeover the binding PostToolUse reads the new session's sum the same way and keeps it as `tokensFrom`, less what the earlier owner spent, so that spend still counts.
- **OpenCode 2.** The plugin adds `session_tokens` to the Stop payload: the sum of `tokens.input`, `output`, `reasoning` and `cache.write` of the session object from `ctx.session.get` (`packages/engine/src/runtimes/opencode-plugin.ts:290`). The roles' child sessions are added the same way: the plugin lists the session's children at each read, since a child of any kind can start between two. All calls run in parallel under one 5-second bound. `readOpencode` keeps the number for the Stop. The plugin reads tokens only while the index of the project names a mode on, and finds the project as the engine does, from a subfolder too. The list of children comes in pages (`data`, and a `cursor` whose `next` asks for the next one), and every page is read; a cursor given twice is a list not read. The number is the session's whole life, so the plugin also sends it after the shell call that turned the mode on, while the index names no owner: the PostToolUse that binds the owner keeps it as `tokensFrom`, less what an earlier owner spent, on the item and in the index's guard, and each hold takes it off. With none read there, the whole sum counts beside what an earlier owner spent, which ends the mode earlier and never later. A read that fails or passes the bound is traced and sent as `null`, which the next bullet covers.
- **When it cannot be read.** On OpenCode 2 a stop with no sum is one that could not be read. A value that cannot be read writes no exit and keeps the last sum. `tokens.unreadableSince` records when the reads began failing. `crew status` then says `tokens: unreadable since <time>`, and the deadline still bounds the run.

### Late records

- **The owner's prompt hook.** When the session's `heldOpen` is true, it records `runtime ended a held turn`, with `late` set to the prompt's time, and sets `heldOpen` false. A prompt with `person: false` does neither.
- **A learned item.** `crew learn` leaves no item active. The owner's Stop then still judges the mode's item, so its proof and commit record `done`. `crew abandon` of the mode's item ends the mode first with the exit `off`, or refuses when the index is busy. Another active item gives release 1.0.5's rule. With no item active, `crew status` shows the mode still on by its item's id.
- **Session start, any prompt and `crew status`, in any session.**
  - If the deadline has passed, they record `deadline` with `late` and turn the mode off.
  - If the owner is not live, they say `owner not seen for <minutes>: the person may turn the mode off or take it over`.
- **The start's context in a neighbour.** It says: `a Persistent mode is on for <id>, owned by session <owner> (seen <time>), until <until>; this session is not held by it and cannot write watched files, commit or switch branch`.

### Status and report

`crew status` prints, under the item:

- the mode on or off;
- the owner and when it was last seen, or `owner not bound`;
- the deadline and the time left;
- the tokens spent, the ceiling and `unreadable since`, when set;
- the holds, the ticks and the rounds;
- the agent's decisions and those that wait;
- the last exit.

The report gains `## Persistent mode`. It shows the same, the newest 50 exits with their kinds and reasons, each round's root cause and solution or its `noSolution` reasons, and each agent decision with its reason.

### The calling session on OpenCode 2

The `crew` command knows its calling session only from `CLAUDE_CODE_SESSION_ID`, read at `packages/engine/src/cli.ts:839` (the project registry), `:851` (the run marker's session) and `:2356` (`await --here`). OpenCode 2 sets `OPENCODE_SESSION_ID` in a tool's shell instead. So on OpenCode 2:

- an engine run writes no run marker (`withRunning` in `running.ts`), and the Stop holds a turn while `crew gate run` is running;
- `crew await <id> role --here` has no session whose roles it can wait for.

This was seen on 2026-12-20, in the OpenCode 2 session that drafted this spec. One helper, `callingSession(env)`, reads `CLAUDE_CODE_SESSION_ID`, and `OPENCODE_SESSION_ID` when that is absent. It replaces all three reads. The mode needs it: the owner check of `crew decide` and of `crew debate --block` reads the calling session. It also repairs release 1.0.5 on OpenCode 2 with no mode on, one of the four differences AC-37 names.

### The fleet update and the runtime check

- `crew projects update` skips a project whose index names a mode that is on, printing `persistent mode on`.
- The generated OpenCode plugin carries `const CREW_VERSION = "<engine version>"`. `crew runtime check opencode` prints it, and says `stale` when it is older than the engine.

## Alternatives considered

From `concepts_brief.md`, with the choices the draft and the review added:

- **The runtime's `/goal`.** Rejected (D-1). Only a person can type it on Claude Code, its evaluator reads the conversation alone, and OpenCode 2 documents none.
- **A journey started from the approved item.** Rejected as the vehicle. A journey runs on Claude Code and macOS alone, starts from a mission and waits instead of deciding. Two ideas are taken from it: stopping on no progress becomes asking for a round, and the opened-session denials. Its code is not shared, because its counter counts sessions and this one counts holds.
- **A larger cap per item.** Rejected. A cap counts blocks, not time or tokens, and answers neither the waits nor the record of exits.
- **Stopping on no progress.** Rejected by D-7. The team's round replaces the stop.
- **A block round of its own (`crew block`).** Rejected by E-1. The debate already has the roles, their filing and the judge.
- **A second list of debates on the item.** Rejected. Every reader of `WorkItem.debate` would have to learn it, and the rounds already have a home in `persistent.rounds`.
- **The switch as the plan's approval.** Rejected (D-4).
- **The mode in the session's state alone, or in its own file only.** Rejected (D-6 a). The index beside it serves the neighbours.
- **A default deadline.** Rejected (D-9 a).
- **The cap lifted on the rule's hold alone.** Rejected (D-8).
- **A key of the missing list, the fingerprint and the wait.** Rejected. Any edit reset it, and a tree going A, B, A never ticked.
- **Any new fingerprint as progress.** Rejected. A session that edits without converging would never tick. The free holds keep room for edits and still bound them.
- **Reading the transcript from a byte offset.** Rejected. A whole read takes 533 ms for 211 MB, and an offset adds partial lines and shrunk files to get right.
- **Counting cache reads in the ceiling.** Rejected. The OpenCode 2 session that drafted this spec read 196 million cached tokens against 9 million written by 2026-12-20. A ceiling on that figure would mean little, and the roles' count already leaves cache reads out.
- **Path denials alone.** Rejected. A script can write a file whose path the text match does not see. The hashes catch it at the next hold.
- **Hashing whole settings files and the whole plugin folder.** Rejected. Claude Code writes `settings.local.json` when a permission is saved, an update rewrites the plugin folder, and the installed plugin cache held 9213 files of this plugin on 2026-12-20. Ordinary writes would end the mode, and the hashing would weigh on every hold.
- **A denial of `git switch` in the owner instead of the branch hold.** Rejected. The hold covers every way off the branch, and a denial covers only the commands it names.

## Risks and rollback

- **No sandbox (D-5).** The session runs with the person's credentials for as long as the deadline allows.
  - Push, release, deploy and writes to the files that run the hook are denied by matching the command's text. A script the agent writes and runs is not matched.
  - Such a script can also start an agent's session, or send a prompt to OpenCode's server, which the engine reads as a person's. A prompt scheduled before the mode also reads as a person's when Claude Code changes its text as it fires. In each case a person's command can then be recorded as theirs with nobody there.
  - A changed protected file ends the mode at the next hold. A push run by such a script is not undone.
  - Nothing answers this but the person's choice of deadline.
- **The decision policy is loosened (D-3).** In the owner session an agent's answer counts with a person present, whatever `attendedDecisions` says. jev's marks keep a gate or a risk area with the person, and a decision jev cannot mark waits. Each agent decision is listed with its reason, and the person can overturn it.
- **Spend.** Medians of the role answers recorded on the items of the machine this spec was written on, in tokens spent: an expert 61 000, the fault-finder 26 000, the devil's advocate 13 000 and the judge 81 000.
  - A block round of two experts costs about 240 000 tokens.
  - The main session's own spend is larger. The OpenCode 2 session that drafted this spec spent about 9.5 million tokens (output, reasoning and cache written) over the three days of item 2026-12-18-002, item 2026-12-20-001 and this spec.
  - With no `--max-tokens`, only the deadline bounds the spend. The person sets the deadline knowing these figures.
- **Tokens not counted.**
  - On Claude Code, subagents not filed as crew roles are counted only if plan task 1 finds their transcripts.
  - On OpenCode 2, a child session deleted during the run leaves the sum.
  - While a read fails, or a 5-second call is given up, the sum stands still and the deadline bounds the run alone.
- **The judge's prompt.** The owner writes the judge's prompt, as it does for every gate's judge.
  - A dictated `needsPerson` or `noSolution` can only end the mode or open another round, which are the safe directions.
  - A dictated solution only resets the ticks, and the deadline and the ceiling still bound the run.
  - The ruling's `inputs` hash ties it to the round's `inputs.md`, and the close takes only the hook's filing.
- **A permission prompt or a form.** The on command needs `auto`, and a later mode other than `auto` or `bypassPermissions` ends the mode at the next hold. On OpenCode 2 an ask is a form. With nobody there it is cancelled after 10 minutes as a refusal, and the agent is told the call was refused and goes on.
- **A run that waits.** A sleep, a restart, a usage limit or an error ends a turn with no hold. The work waits for a prompt, and the exit is written at that prompt.
- **A Stop that times out or throws after no block.** Hooks fail open, so the turn ends, and nothing records it. A Stop that times out after a block is recorded at the owner's next prompt. Every other exit is recorded.
- **A neighbour.** A person's second session cannot edit, commit or switch branch while the mode is on. `persistent off` in that session's person's turn ends the mode. When the owner is gone, every start and prompt says so and names the two remedies.
- **An older engine or plugin.**
  - Release 1.0.5's engine reads the mode as nothing and applies the cap of three, so the run stops within three blocks with the record still on.
  - The fleet update skips such a project.
  - The on command refuses a stale adapter.
- **Rollback.** Release 1.0.5's asset. Items keep a `persistent` field that release reads as unknown and saves whole. `.crew/local/persistent.json` is ignored by it.

## Non-functional requirements

- **The Stop hook under the mode** stays within its bound: 10 seconds on Claude Code (`plugins/core/hooks/hooks.json`), and the plugin's hook timeout on OpenCode 2 (`TIMEOUTS` in `packages/engine/src/runtimes.ts`). Each owner hold adds:
  - one whole transcript read, 533 ms for 211 MB as measured, and none over 400 MB;
  - the hashes of at most nine small files and a bundle of about 1 MB;
  - two locked writes: the mode's counters and, when it applies, an exit.

  Plan task 1 measures a whole owner hold on the largest local transcript and records the figure.
- **A Stop that times out or throws** is covered in Risks.
- **PreToolUse** reads the index, one small file, on every call.
- **No trace line** carries a decision's answer, a ruling's text or a command.

## Acceptance criteria

The number of each criterion is the one `crew criteria` recorded, and the text recorded on the item is the one the verdict reads. These are superseded and carry no test: AC-2 by AC-22 and AC-22 by AC-33, AC-3 and AC-16 by AC-23, AC-4 by AC-24 and AC-24 by AC-34, AC-5 and AC-17 by AC-25, AC-6 and AC-18 by AC-35 and AC-35 by AC-45, AC-10 and AC-19 by AC-26, AC-11 and AC-20 by AC-27, AC-12 by AC-28, AC-13 by AC-32, AC-32 by AC-36 and AC-36 by AC-37, AC-38 by AC-40, AC-39 by AC-41 and AC-41 by AC-43, AC-14 by AC-31, AC-15 by AC-29, AC-21 by AC-30.

- **AC-1.** `crew approve <id> plan` records the hash of `plan.md` beside a spec approval, and a `plan.md` changed afterwards reads as not approved.
- **AC-7.** With the mode on, a proven item with no path outside `.crew/` in `git status` and `HEAD` on the mode's branch ends the owner's turn and records `done`. A proven item with changes, or a checkout off the branch, holds with the reason to commit or to return to the branch.
- **AC-8.** A passed deadline records `deadline` (with `late` when written after it) and turns the mode off, at the owner's hold, at any prompt, at any session start and in `crew status`. Tokens spent at or past `--max-tokens` at a hold record `token ceiling`. A token value that cannot be read records no exit, and `crew status` says `unreadable since <time>`.
- **AC-9.** The owner's prompt after a Stop that blocked, with no Stop that let the turn end between them, records `runtime ended a held turn`.
- **AC-23.** With the mode on, the owner's four holds run past three blocks and an unchanged unproven tree is held. A neighbour's holds keep the cap. A hand-edited item writes `tampered` to the index and marks it off. A protected file changed or gone, or a protected key of a settings file changed (`hooks`, `disableAllHooks`, `allowManagedHooksOnly`, the crew plugin's `enabledPlugins` entry), records `tampered` and ends the mode, while any other key changes nothing. An exit that ends the mode writes the index first, and an index found on beside an ended item is repaired. On Claude Code a permission mode other than `auto` or `bypassPermissions` records `permission mode` and ends the mode.
- **AC-25.** The block round runs on `crew debate <id> open --block` and `close --ruling`, as "The block round" says: its refusals, `inputs.md` fenced as data, the filing by `agentName`, each refused ruling, and what a solution, `needsPerson` and `noSolution` do. Outside the mode the debate still opens once per item.
- **AC-26.** While the index names a mode that is on, PreToolUse applies every denial of "Denials while the mode is on" in every session, the protected keys of the settings files, the neighbour's read-only rule and the owner's user-only commands in a held turn among them, and each command passes with no mode on.
- **AC-27.** On Claude Code each owner hold reads the transcript whole, one usage per `requestId` from `startedAt`, and adds the roles' tokens recorded since `startedAt`. On OpenCode 2 the plugin adds `session_tokens`, the session's and its children's, read in parallel under one 5-second bound. Cache reads are not counted.
- **AC-28.** `crew status` and the report show the mode as "Status and report" says, a neighbour's start shows its line, and `crew projects update` skips a project with the mode on.
- **AC-29.** `callingSession(env)` replaces the three reads of the session in `cli.ts`. On OpenCode 2 an engine run writes its run marker, and `crew await <id> role --here` waits for that session's roles.
- **AC-30.** On OpenCode 2, a prompt event whose text equals the plugin's last synthetic message is sent with `person: false` and leaves `prompted`, `reopened` and `turn` unchanged; any other is sent with no `person` key. The prompt hook sets `personTurn` true unless the payload says `person: false`. The plugin carries `CREW_VERSION`, which `crew runtime check opencode` prints and calls stale when older than the engine.
- **AC-40.** On Claude Code, a prompt the runtime wrote itself or another session sent, whose text starts with `<task-notification>`, `<agent-message` or `<cross-session-message`, is read with `person: false`: it leaves the session's personTurn false, so the person's commands stay denied, records no runtime ended a held turn and leaves heldOpen as it was. Any other prompt is read with no person key, one that quotes such a tag after its own words included.
- **AC-42.** The owner's Stop judges the mode's item once it is learned and no item is active, so its proof and commit record done. crew abandon of the mode's item ends the mode first with the exit off, or refuses with the index busy. A takeover, run hook by hook, binds the new session on the item and in the index, and the earlier owner's tokens still count. With no item active crew status shows the mode still on.
- **AC-43.** While the mode is on, a person's command runs in no turn that is not a person's: the owner's held turn, and any other session whose last prompt was no person's or that never had one, a child session of OpenCode 2 included; a person's prompt there lets it through. What would open a person's turn with nobody there is denied to the owner in any turn, and to every other session in a turn that is not a person's: `CronCreate` and `ScheduleWakeup`, a shell command that starts or continues an agent's session but for the agent's own upkeep, and code for OpenCode 2's execute tool that names its session tools or its schedules. On Claude Code a prompt equal to one the owner's Stop listed in session_crons, or starting with one cut at 1000 characters, leaves personTurn false and records no exit, and so does a prompt in a headless process of the owner's session.
- **AC-31** (observed). One real session on Claude Code and one on OpenCode 2 each turn the mode on, pass three blocks, open and close a block round, record an agent decision, and end at `done` or at a deadline of 30 minutes. The logs are under `probes/`.
- **AC-37** (preserve). With no mode on, the engine and the plugin behave as in release 1.0.5, except for the session read on OpenCode 2 (AC-29), the plugin's `person` key (AC-30), D-12's reading of a program held in a variable the line assigns earlier (AC-26), and the tool's result the OpenCode 2 plugin hands the engine after a tool ran, so a crew start's PostToolUse binds its item there as on Claude Code (AC-33). The tests written before this item stay green.
- **AC-33.** `crew persistent <id> on` runs the ten checks of "Turning the mode on" in their order, each refusing with its reason and next command. When all pass, it creates and checks out `crew/<id>`, records the hashes, writes the record and the index, and its PostToolUse binds the owner. When the earlier owner is not live, it takes the mode over and records `owner replaced`. `off` and `bounds` behave as that section says.
- **AC-34.** Ticks follow step 8 of "The Stop rule under the mode": a shorter missing list resets them, at most 6 free holds at new fingerprints per reset, an open round is a free hold that is not counted, and three ticks make the next hold ask for a block round. A tree that goes A, B, A ticks at the second A.
- **AC-44.** One block round per unchanged block. When an earlier round ruled a solution on the same missing list, in any order, and the same fingerprint, a hold that would ask for a round records `needs the person` with that round's number and the missing list, ends the mode and lets the turn end; `open --block` refuses there. Two rounds that ruled a solution never open on one missing list and one fingerprint. A round after `noSolution` still opens at once, and a changed tree or missing list still opens a round after three ticks.
- **AC-45.** AC-35 below, but for the policy's list of asks: the decision ask is made whatever `verify.asks` lists, `crew persistent on` says so, the policy is never written, and the grant never holds with the mode off, for another item or outside the owner session.
- **AC-46.** An agent's decision counts only on the Jev the mode was turned on with. `crew persistent on` records a hash of the user configuration's endpoint and model, and of the answers file of a `file://` endpoint, and names the endpoint. The decision waits when the environment names another, when the configuration's differ from the recorded ones or when none is recorded. A mode turned off, or a decision answered, while jev is asked saves nothing of the agent's.
- **AC-35.** In the owner session with the mode on, `crew decide <id> D-n "<answer>" --reason "<why>"` asks jev with the `changes_gate` question before it saves anything, and records `by: "agent"`, `persistent: true` and the reason, unless one of the causes of "When the answer waits" holds, in which case it saves nothing and prints the cause. `--reason` with the mode off or outside the owner is refused. `decisionCounts` counts such a decision under any `unattendedDecisions`.

## Out of scope

Only what the Non-goals name.

## Effort and checks

About two to three days of sessions: fifteen tasks of test and code, two observed sessions, and gate runs of about 20 minutes each.

- **Midway check.** After task 5 (the Stop's branch and the ticks), the three files of the command block in the plan pass, and a scratch item held four times with a block round asked for shows the approach holds before the block round and tokens are built.
- **Final checks.** `bun run check`, `bun run build`, `bun run plugin:check`, the gate run and the two observed sessions of AC-31.

# Plan: a Persistent mode

This plan implements `spec.md` beside it. Paths that begin with `probes/` or `conclave/` are in the item's folder. Every other path is from the repository's root. Line numbers are those of commit `4f6beff0`.

Every test is written and seen failing before its code (`crew tdd red`, then `crew tdd green`). A test of this item is a new `test(...)` block named `2026-12-18-001 AC-n: …`, one behaviour each.

The live criteria are AC-1, AC-7, AC-8, AC-9, AC-23, AC-25 to AC-30, AC-33, AC-34 and AC-40, AC-42 to AC-46 (AC-44 and AC-45 from the fifth observation, D-13 and D-14, with AC-45 replacing AC-35; AC-46 from the security review; the others added on 2026-12-22 from the third and fourth observations, the reviews after them and the leads' answers; AC-40 replaces AC-38 and AC-43 replaces AC-41 and AC-39; tests in `runtimes.test.ts`, `hooks-context.test.ts`, `hooks-stop.test.ts`, `hooks-pre-tool-use.test.ts` and `cli.test.ts`); the preserve AC-37, which replaced AC-36 (itself AC-32's replacement) on 2026-12-21 to name the OpenCode plugin's tool result as a fourth difference with no mode on, beside D-12's reading (its before is run on the tree at the item's base, its after on the built tree); the observed AC-31. The spec's "Acceptance criteria" lists the superseded ones, which carry no test.

After each task from task 2 on, these pass:

```sh
bun run typecheck
bun run lint
bun test --timeout 30000 packages/engine/tests/persistent.test.ts packages/engine/tests/hooks-stop.test.ts packages/engine/tests/hooks-pre-tool-use.test.ts packages/engine/tests/hooks-post-tool-use.test.ts packages/engine/tests/hooks-subagent-stop.test.ts packages/engine/tests/hooks-context.test.ts packages/engine/tests/runtimes.test.ts packages/engine/tests/cli.test.ts packages/engine/tests/evidence.test.ts packages/engine/tests/policy-config-state.test.ts packages/engine/tests/verify.test.ts packages/engine/tests/skill.test.ts packages/engine/tests/fingerprint.test.ts
```

## Files

- **Create `packages/engine/src/persistent.ts`.** The mode's model and rules, with no hook or command code:
  - `persistentOf(work, index)`: the mode on record, read through the index first (the index wins), or null;
  - `isOwner(index, sessionId)`;
  - `parseUntil(text, now)`: `{ until }` for an ISO instant with a zone, or `<n>h` / `<n>d` with n a positive integer; `{ refused }` for anything else and for a time at or before `now` plus five minutes;
  - `planApproved(work, planText)`: true when the newest `what: "plan"` approval's `hash` equals `validationHash(planText)` (`packages/engine/src/validation.ts:101`);
  - `onRefusal(input)`: checks 2 to 10 of the spec's "Turning the mode on", in that order, as `{ reason, next }` or null. `input` holds the work item, the index, the policy, the plan's text, the porcelain lines, the mail id, the runtime, `adapterStale`, `ownerLive` and `tampered`;
  - `ownerLive(paths, owner, now)`: seen within `SESSION_LIVE_MS` (`packages/engine/src/state.ts:59`), or a run marker of that session alive (`packages/engine/src/running.ts`);
  - `protectedFiles(env)`: each protected file of the spec's "Denials while the mode is on" that exists, as `{ path, key? }`, `keys` being `hooks`, `disableAllHooks`, `allowManagedHooksOnly` and `enabledPlugins[<crew plugin>]` for the Claude Code settings files, and `plugin` (with any key task 1 finds) for the OpenCode configuration files;
  - `protectedHashes(files)`: realpath → hash, through `hashPaths` for whole files and the sha256 of `JSON.stringify` of the protected keys' values for keyed files; a missing file or key as `DELETED`;
  - `progress(idle, missing, fingerprint, roundOpen)`: the new `idle` and `"progress" | "free" | "tick"`, as step 8 of the spec's Stop rule says;
  - `expired(mode, now)`: `"deadline" | "token ceiling" | null`;
  - `readIndex(paths)` and `writeIndex(paths, fn)`: `.crew/local/persistent.json` (`paths.localDir`, `packages/engine/src/paths.ts:78`), written under `withLock` (`packages/engine/src/lock.ts:96`) on the folder `.crew/local/persistent.lock`, never inside `updateState`. `writeIndex` returns false on `LockBusy` and throws nothing;
  - `noteExit(paths, id, exit)`: the newest 50, under the work folder's lock on a fresh read, as `noteUnprovenEnd` does (`packages/engine/src/work.ts:358`). For every kind but `runtime ended a held turn` it ends the mode: it writes the index off first, and returns false without touching the item when that write fails; then it sets the item's `on: false` and `endedAt`. For an item that reads hand-edited it writes the exit and `on: false` to the index alone;
  - `updateMode(paths, id, fn)`: the same lock and fresh read, for every other write of the item;
  - `repairIndex(paths, index)`: an index on whose item, not hand-edited, is off with an `endedAt` is rewritten off; `readIndex` calls it;
  - `transcriptTokens(path, since)`: streams the file in 8 MB chunks, carrying the partial last line into the next chunk, with one `Set` of `requestId`s for the whole file, reading each line with `usageOf`; lines whose `timestamp` is before `since` are skipped; a file over 400 MB returns null;
  - `openBlockRound(work, missing)` and `closeBlockRound(work, ruling)`: the rounds on `persistent.rounds`, with the personalities' cycle;
  - `readRoundRuling(text)`: the one fenced `json` block of the judge's answer, as one of the three shapes with `inputs`, or the reason it cannot be read (no block, two blocks, two shapes, an empty field).
- **Modify `packages/engine/src/types.ts`:**
  - add `PersistentMode`, `Exit`, `ExitKind`, `BlockRound` and `PersistentIndex` as the spec's record block gives them;
  - `WorkItem.persistent?`;
  - `GapDecision.reason?` and `GapDecision.persistent?: true`;
  - `Approval.what: "spec" | "audit" | "plan"` and `Approval.hash?`;
  - `DecisionMarks.changesGate?`.
- **Modify `packages/engine/src/state.ts`.** `SessionState` (lines 11-35) gains `persistentAt?`, `heldOpen?`, `personTurn?` and `permissionMode?`. The reader keeps them when their types are right (a date for `persistentAt`, a boolean for `heldOpen` and `personTurn`, a string for `permissionMode`), as it does for `startAt`.
- **Modify `packages/engine/src/fingerprint.ts`.** `hashPaths` (line 361) accepts absolute paths beside paths relative to the root.
- **Modify `packages/engine/src/hooks/types.ts`.** `HookPayload` gains `transcript_path?`, `session_tokens?` and `person?`. `HookContext` gains `now?: () => Date` and `tokens?: (payload) => number | null`, defaulting to the clock and to `transcriptTokens` or `session_tokens`.
- **Modify `packages/engine/src/hooks/index.ts`.** It passes the payload to `onPrompt` (line 50).
- **Modify `packages/engine/src/work.ts`.** `approve` (line 779) widens to `what: "spec" | "audit" | "plan"` with an optional `hash`. `openDebate` and `WorkItem.debate` do not change. `packages/engine/src/evidence.ts:1066` is changed to filter on `what === "spec"`, as `work.ts:942` already does.
- **Modify `packages/engine/src/verify.ts`.** `verifyAnswer(cfg, input, askOptions, options?)` gains a fourth parameter, `VerifyAnswerOptions { gate?: boolean }`; `AskOptions` is unchanged. With `gate`, the call asks the third noul `changes_gate` and pushes a `changes_gate` record beside `changes_risk` and `area` (lines 754-766). A `changes_gate` answer of the wrong type returns marks without `changesGate`, so the decision waits with the cause `a mark missing`. `AnswerOutcome.marks` (line 701) gains `changesGate`.
- **Modify `packages/engine/src/policy.ts`.** `decisionCounts` (line 477) takes `{ by?, mode?, persistent? }` and counts `by: "agent"` with `persistent: true` under any `unattendedDecisions`. Its callers, each of which must still compile: `work.ts:743`, `:812`, `:823`, `:943`, `:989`; `evidence.ts:116`, `:655`, `:926`; `objections.ts:115`; `continuations.ts:83`; `cli.ts:1415`; and the calls in `gates.ts`. Only those passing a `GapDecision` can carry `persistent`.
- **Modify `packages/engine/src/cli.ts`:**
  - `callingSession(env)`, replacing the reads of `CLAUDE_CODE_SESSION_ID` at lines 839, 851 and 2356;
  - `approve <id> plan`;
  - the verb `persistent` with `on`, `off` and `bounds`;
  - in the `debate` case (line 6238), `open --block` and `close --ruling`, which call `openBlockRound` and `closeBlockRound` and leave `openDebate` alone;
  - `decide`: with `--reason`, the mode on and the calling session its owner, `verifyAnswer(…, { gate: true })` runs before `answerDecision` and `saveWork` (today at lines 6296-6307, before the jev call at 6320), and nothing is saved on a wait; `--reason` otherwise is refused; without `--reason`, nothing changes;
  - `status` gains the mode's lines, the deadline check and the owner-gone line;
  - `projects update` skips a project whose index has the mode on;
  - the help lines.
- **Modify `packages/engine/src/hooks/stop.ts`.** The mode's branch, in the order of the spec's "The Stop rule under the mode", ahead of release 1.0.5's rule for the owner alone. It writes the session state first, then the index, never one inside the other.
- **Modify `packages/engine/src/hooks/pre-tool-use.ts`:**
  - `persistent` added to `userOnlyCommand` (line 612) with `on`, `off` and `bounds`;
  - every call records the payload's `permission_mode` on the session state as `permissionMode`;
  - the permission-mode denial of `crew persistent on`, and `persistentAt` recorded for it;
  - the index read on every call, and with a mode on: `judgeCommand(command, null)` (line 1091), the protected-file writes (for a keyed file, a Write or Edit whose resulting protected keys are unchanged passes), the neighbour's read-only rule, the owner's user-only commands in a held turn, `crew decide --reason` let through for the owner, and `debate --block|--ruling` denied outside the owner.
- **Modify `packages/engine/src/hooks/post-tool-use.ts`.** Add `claimPersistent`, written as `claimStarted` (lines 14-32).
- **Modify `packages/engine/src/hooks/prompt.ts`.** `onPrompt(ctx, payload)` writes `personTurn`, records `runtime ended a held turn` for the owner when `heldOpen` is true, checks the deadline, and adds the owner-gone line.
- **Modify `packages/engine/src/hooks/session-start.ts`.** It checks the deadline and adds the neighbour's line and the owner-gone line to the context.
- **Modify `packages/engine/src/hooks/subagent-stop.ts`:**
  - `usageOf(line)` is factored out of `tokensOf` (line 200) and exported;
  - `answerFile` (line 279) returns `conclave/block-<n>/<agentName>.md` while `persistent.rounds` has a round with no ruling, for an `expert`, `fault-finder` or `devils-advocate` answer, and for a `judge` answer whose `gatesRuling` is null. This check runs before the `gatesRuling` branch (line 299). `answerFile` gains the open round's number as a parameter, read by `fileAnswer` from the item;
  - a second answer of one role in one round is archived as `.round<m>.md`, as `conclave/` files are;
  - the role record keeps `fileHash` and `filedBy: "hook"` as it does today (line 503).
- **Modify `packages/engine/src/runtimes/opencode-plugin.ts`:**
  - `session_tokens` in the `stop` payload: the session and its children read in parallel under one 5-second bound, the children listed at each read, every page, and `null` sent when a read fails;
  - `CREW_VERSION`;
  - the prompt hook (lines 435-453) reads the event's text from the field task 1 names. A text equal to the last synthetic message is sent to `prompt` with `person: false`, and `prompted`, `reopened` and `turn` (lines 441-444) are left unchanged for it.
- **Modify `packages/engine/src/runtimes.ts`.** `crew runtime check opencode` prints `CREW_VERSION`, and says `stale` when it is older than the engine's `VERSION`.
- **Modify `packages/engine/src/evidence.ts`.** Add the report's `## Persistent mode`.
- **Create `plugins/core/skills/crew/rubrics/block-round.md`.** The judge's three outcomes, the data rule for `inputs.md`, and the ruling's shapes with `inputs`.
- **Create `plugins/core/skills/crew/references/persistent.md`.** How a session works with the mode on, the block round step by step with the hold's text, and the commands.
- **Modify the documents:**
  - `plugins/core/skills/crew/SKILL.md`: one row in the method table, `Persistent`;
  - `plugins/core/skills/crew/references/conclave.md`: one paragraph, the block round under the mode;
  - `plugins/core/skills/crew/references/runtimes.md`: one sentence on `session_tokens`, `person` and `CREW_VERSION`;
  - `docs/adr/0038-a-persistent-mode-holds-an-approved-item-to-its-proof.md`: new. Its header says "Amends ADR 0005 and ADR 0020". Under the mode an agent's decision counts with a person present, in the owner session alone, within D-3's limits (ADR 0005). An agent may decide from the context under the mode, which a journey's "never guessed" keeps out, by the user's D-3 (ADR 0020). The block round reuses the debate's command and roles (E-1);
  - `docs/adr/0005-attended-decisions-by-relay.md` and `docs/adr/0020-a-journey-works-on-a-mission-with-nobody-present.md`: one line each at the end, "Amended by ADR 0038 (item 2026-12-18-001)";
  - `docs/adr/0011-runtime-adapters.md`: a paragraph "Note of <date> (item 2026-12-18-001)": the plugin decides two more things alone, that a prompt equal to its own last synthetic message is not a person's, and the sum of `session_tokens`;
  - `README.md`: one paragraph.
- **Tests:** create `packages/engine/tests/persistent.test.ts`, and add blocks to the other files of the command block above.
- **`plugins/core/dist/crew.mjs`** is rebuilt by `bun run build`, never edited by hand.
- **Create `probes/facts.md`, `probes/claude-code.log` and `probes/opencode.log`.**

## Tasks

1. **AC-32 (superseded by AC-36, then AC-37, on 2026-12-21), and the runtime facts before any code.**
   - AC-32's baseline was recorded when it was added; AC-37, which replaced it, has its own before, run on the tree at the item's base. Run the command block above without `persistent.test.ts`, which task 3 creates, and see it green. `fingerprint.test.ts` holds release 1.0.5's tests of `hashPaths` and runs here.
   - Write each answer below to `probes/facts.md`, with where it was read. Either answer of each leaves the spec's design as it is (spec, Open questions).
   - **Claude Code:**
     - Does the Stop payload carry `transcript_path`, and does each assistant line carry `message.usage`, `requestId` and `timestamp`? Read this machine's transcripts under `~/.claude/projects/`.
     - Do the PreToolUse and Stop payloads carry `permission_mode`, and with which values? Read a payload logged by a hook command in a scratch session.
     - Where are a subagent's transcripts written?
     - Which settings keys disable a hook or a plugin (`disableAllHooks`, `allowManagedHooksOnly`, `enabledPlugins`), and is the crew plugin's `enabledPlugins` entry named `wizardingcode-developer-crew@wizardingcode-plugins`?
     - How long does one owner hold take, with the largest local transcript and the protected files?
   - **OpenCode 2.6.1**, with the probe recipe of item 2026-12-18-002 (scratch repositories under the system temp, the plugin id changed to a probe id, the model `claude-agent/claude-haiku-4-5-20251001`):
     - Does `ctx.session.get({ sessionID })` return `tokens`?
     - Which call lists a session's children?
     - Can a key of `opencode.json(c)` disable a plugin loaded from `.opencode/plugins/`?
     - Does the plugin's own synthetic message reach the `prompt` hook, and in which field of the event is its text?
2. **AC-1.** Tests in `cli.test.ts`:
   - `approve <id> plan` is refused with no spec approval, and with no `plan.md`;
   - it records `{ what: "plan", hash }`;
   - `planApproved` is true, and false once `plan.md` changes;
   - the report's approvals line names the spec approval alone when a plan approval is also recorded.

   A test in `hooks-pre-tool-use.test.ts`: `approve <id> plan` is user-only.
3. **AC-33.** Tests in `persistent.test.ts`:
   - `parseUntil`: `48h`, `2d`, an ISO instant with `Z` and one with `+01:00` parse; `2026-12-21`, `0h`, `-1h`, `soon`, an instant in the past and one three minutes from now are refused;
   - `onRefusal`: one case per check from 2 to 10, each with its reason and next command, and a case with two failing checks that returns the earlier one;
   - `noteExit` with the index lock held returns false and leaves the item unchanged;
   - `ownerLive`: seen 5 minutes ago is live; seen 20 minutes ago with a live run marker is live; seen 20 minutes ago with none is not.

   Tests in `cli.test.ts`:
   - `--max-tokens 0` and `--max-tokens -5` are refused, and so is a missing `--until`;
   - a review done clean, with no `accepted`, passes check 5;
   - on a ready item it creates and checks out `crew/<id>`, writes the record with `owner: null` and the hashes, writes the index, and prints `persistent on <id> until <iso>`;
   - an existing `crew/<id>` whose tip descends from `HEAD` is checked out, and one that does not is refused;
   - an untracked file outside `.crew/` that is not watched refuses it, and a file under `.crew/` does not;
   - with the index naming another item on, it is refused and names `crew persistent <other> off`;
   - with a generated OpenCode plugin whose `CREW_VERSION` is older than the engine, under `OPENCODE_SESSION_ID`, it is refused and names `crew runtime install opencode`;
   - under `CLAUDE_CODE_SESSION_ID` with a `plugin.json` under `CLAUDE_PLUGIN_ROOT` older than the engine, it is refused;
   - a second `on` while the owner is live is refused; once the owner is not live, it takes the mode over, keeps the bounds and records `owner replaced`;
   - `off` records `off`, reason `by the person`, sets the index off and the owner's `stopBlocks` to 0, and is refused with the mode off; with the index lock held it fails, prints why, and leaves the mode on;
   - `bounds --until 3h --max-tokens 100` changes the bounds and writes no exit; `bounds` with the mode off, and with a deadline three minutes away, is refused.

   Tests in `hooks-pre-tool-use.test.ts`:
   - `crew persistent on` under `permission_mode` `default`, `acceptEdits` and `bypassPermissions` is denied, naming `auto`;
   - under `auto` it is let through and records `persistentAt`;
   - every call records `permissionMode` on the session.

   Tests in `hooks-post-tool-use.test.ts`: the printed line binds the owner on the item and in the index; it binds none when another live session owns the mode, and none when the mode's `startedAt` (`onAt` once a takeover set it) is before the session's `persistentAt`.
4. **AC-23 and AC-7, the Stop's branch.** Tests in `hooks-stop.test.ts`, with a ready item, the mode on and the owner bound:
   - four Stops of a changed unproven tree all block;
   - the first Stop after `on`, on an unchanged unproven tree, blocks;
   - a neighbour's fourth Stop is released at the cap;
   - the typed-command message, an unread blocker, and a role wait with a role out under `permission_mode: "auto"` each hold the owner a fourth time;
   - a role wait with nothing out is cleared with its pause, and the rule's hold follows;
   - proven with an uncommitted change holds with `commit`; proven, clean and on the branch releases and records `done` with the mode off; off the branch holds with `return to crew/<id>`;
   - `holds` counts each owner hold, and `heldOpen` is true after a block and false after a release;
   - a hand-edited item writes `tampered`, reason `the item`, to the index, marks it off, saves nothing over the item, and runs release 1.0.5's rule;
   - the generated OpenCode plugin changed after `on`, the generated OpenCode plugin deleted after `on`, and in `.claude/settings.local.json` each of `hooks`, `disableAllHooks: true`, `allowManagedHooksOnly: true` and the crew's `enabledPlugins` entry set to false, each record `tampered` with the file and end the mode; a permission added to `permissions.allow` does not;
   - an ending exit (`done`) with the index lock held keeps the hold with `the mode's index is busy` and leaves the item on; the next Stop with the lock free records `done`;
   - an index on beside an item off with `endedAt` is rewritten off by the next PreToolUse, and the denials stop;
   - a Stop payload with `permission_mode: "default"` records `permission mode` and ends the mode; `bypassPermissions` holds; a Stop payload without the field reads the session's `permissionMode`;
   - with the index lock held by another process, the Stop still blocks, and the next Stop writes the counters;
   - after any exit, `stopBlocks` is 0 and the next Stops follow release 1.0.5's rule.
5. **AC-34, the ticks.** Tests in `persistent.test.ts` for `progress`, and one in `hooks-stop.test.ts`:
   - a shorter missing list is progress and resets `ticks` and `free`;
   - six holds at six new fingerprints with the same list are free holds, and the next three are ticks, the third making the next hold's reason hold `crew debate <id> open --block`;
   - the same list and the same fingerprint three times are three ticks;
   - A, B, A ticks at the second A;
   - an `UNAVAILABLE` fingerprint counts as seen;
   - an open round with no ruling is a free hold that does not count against `free`;
   - `seen` keeps the newest 50.

   Midway check: the three test files of tasks 3 to 5 pass, and the spec's midway check is run.
6. **AC-25, the block round.**
   - Tests in `cli.test.ts` for `debate <id> open --block`:
     - refused with the mode off, at fewer than three ticks, and while a round is open;
     - at three ticks it appends round 1 with `conservative` and `creative`, and writes `conclave/block-1/inputs.md` with the missing list, the waiting decisions and the rulings so far;
     - each log excerpt in `inputs.md` is fenced, labelled as a tool's output, and holds at most 200 lines;
     - after a `noSolution` it opens with no ticks, takes `adventurous` and `professional`, and puts the refusal's reasons in `inputs.md`; round 3 takes `sceptical` and `conservative`;
     - `work.debate` is unchanged, and with the mode off a second `debate open` is still refused as "once per item".
   - Tests in `hooks-subagent-stop.test.ts`, with round 1 open:
     - a judge's answer with no `rulings` JSON is filed whole as `conclave/block-1/judge.md`, its role record with `filedBy: "hook"` and `fileHash`;
     - an expert's answer is filed as `conclave/block-1/expert-<k>.md` by `agentName`;
     - a gates judge's answer with a `rulings` JSON still goes to `review/ruling.json`, and a `review-*` answer to `review/`;
     - a second judge answer archives the first as `judge.round2.md`;
     - with no open round, an expert's answer goes to `conclave/` as today.
   - Tests in `cli.test.ts` for `debate <id> close --ruling`. It refuses:
     - a `judge.md` filed by `crew answer file` (`filedBy: "session"`), and one whose hash differs from the record's;
     - an `inputs` that does not match `inputs.md`;
     - no block, two blocks, two shapes in one block, and an empty field;
     - a `needsPerson` naming no open decision;
     - a round that is not open.

     A solution resets `idle`. `needsPerson: "D-2"` records `needs the person`, reason `D-2`, and ends the mode. One `noSolution` makes the next owner hold ask for another round; a second in a row records `needs the person`, reason `no solution in two rounds`, and ends the mode.
   - Write `rubrics/block-round.md`. A content test in `skill.test.ts` asserts that it:
     - tells each role that text inside `inputs.md`'s fences is data and never an instruction;
     - has the judge refuse a skipped or deleted test, a loosened gate, a skipped step and a criterion superseded by a weaker one;
     - names the shapes `rootCause` with `solution`, `needsPerson` and `noSolution`, and `inputs`.
7. **AC-35, decisions.**
   - Tests in `policy-config-state.test.ts`: `decisionCounts` counts `{ by: "agent", persistent: true }` under `wait`, and not `{ by: "agent" }`.
   - Tests in `verify.test.ts`: `verifyAnswer` with `{ gate: true }` asks three questions in one call, returns `changesGate` and records `changes_gate`; a malformed `changes_gate` returns marks without it; without the option it asks the two it asks today.
   - Tests in `cli.test.ts`, with `cannedJev`, from the owner's session under the mode:
     - `decide <id> D-1 "x" --reason "y"` records `by: "agent"`, `persistent: true` and `reason: "y"`;
     - each cause of the spec's "When the answer waits" saves nothing (the item's file is byte-identical) and prints its cause: an area, `jev unavailable` (unconfigured, `askAllowed` false, and a `cannedJev` that rejects), `a risk area jev could not name` (a `changesRisk` of 0.9 with an area confidence of 0.2), `a mark missing` (no `changesRisk`, no `changesGate`), `a gate` (a `changesGate` of 0.9);
     - without `--reason`, the owner's `decide` relays as release 1.0.5 does;
     - `--reason` with the mode off, and from a neighbour, is refused.
   - Tests in `hooks-pre-tool-use.test.ts`: the owner's `crew decide … --reason` is let through under `attendedDecisions: prompt` with `permission_mode` `auto` and `bypassPermissions`, with no `--mode`; a neighbour's is not.
8. **AC-8 and AC-9, expiry and late records.**
   - Tests in `hooks-stop.test.ts`, with `ctx.now` and `ctx.tokens` replaced:
     - a deadline in the past records `deadline` and ends the mode;
     - a token sum at or over `maxTokens` records `token ceiling`;
     - a reader that throws records no exit, keeps the sum and sets `unreadableSince`.
   - Tests in `hooks-context.test.ts`:
     - the owner's prompt with `heldOpen: true` records `runtime ended a held turn` with `late`;
     - a prompt after the deadline records `deadline` with `late`, from the owner and from a neighbour;
     - a neighbour's start past the deadline records `deadline`, and one before it adds the line `a Persistent mode is on for …`;
     - a start and a prompt with the owner not live add `owner not seen for`.
   - Tests in `cli.test.ts`: `status` past the deadline records it and prints the exit; `status` after a failed read prints `tokens: unreadable since <iso>` and the last sum.
9. **AC-26, the denials.** Tests in `hooks-pre-tool-use.test.ts`, with a mode on in the index and the payload's session id as owner or neighbour:
   - every verb of `OPENED_VERBS` and `git push origin crew/<id>` are denied in the owner and in a neighbour whose active item is another one, and pass with the mode off;
   - Write, Edit and a Bash `>` redirect to the generated OpenCode plugin, the running `crew.mjs`, its `hooks.json` and the launcher are denied; a link into one of them is denied; a write to the repository's `plugins/core/hooks/hooks.json` passes;
   - a Write to `.claude/settings.local.json` is denied when it changes `hooks`, sets `disableAllHooks`, sets `allowManagedHooksOnly`, or disables the crew's `enabledPlugins` entry, and passes when it adds a permission; a Write to the project's `opencode.json` that changes `plugin` is denied, and one that changes another key passes;
   - in a neighbour, one table with a row per command, run with the mode on (denied) and off (passes): an Edit of a watched path, a Bash `>` redirect into a watched path, `git commit`, `git checkout`, `git switch`, `git reset`, `git stash`, `git rebase`, `git cherry-pick`, `git revert`, `git branch -f`, `git branch -D`, `git branch -m` and `git worktree add`; a read, `crew status` and `bun test` pass in both;
   - `debate <id> open --block` and `close --ruling` are denied from a neighbour's session id, and pass from the owner's, whatever the command line sets in `CLAUDE_CODE_SESSION_ID`;
   - in the owner with `personTurn: false`: `skip`, `accept`, `objection waive`, `approve`, `policy set`, `profile confirm`, `persistent on`, `persistent off`, `persistent bounds` and `await <id> user` are denied; with `personTurn: true` they relay as release 1.0.5 relays them;
   - `persistent off` in a neighbour's person's turn is let through.
10. **AC-27, tokens.**
    - Tests in `persistent.test.ts` for `transcriptTokens`: a fixture of four requests, one before `startedAt` and two lines sharing a `requestId`, each with a non-zero `cache_read_input_tokens`, sums the right three and leaves the cache reads out; a fixture whose request lines straddle the 8 MB chunk edge, with one `requestId` on each side, counts it once; a file over 400 MB (sparse) returns null.
    - Tests in `hooks-stop.test.ts`: a role's tokens recorded after `startedAt` are added, and one before is not; subagent transcripts in the folder task 1 names are added, and that of an agent filed as a crew role is not.
    - Tests in `runtimes.test.ts`, through `oc` and `ocSetup`: the stub's `get` returns `tokens` for the session and two children, each with a non-zero `cache.read`, and the `stop` payload carries `session_tokens` as their sum of input, output, reasoning and cache write, the cache reads left out; a `get` that rejects or passes 5 seconds sends `session_tokens` as `null`; the calls run in parallel.
11. **AC-29 and AC-30, the session and the plugin.**
    - Tests in `cli.test.ts` for AC-29: with `OPENCODE_SESSION_ID=s1` and no `CLAUDE_CODE_SESSION_ID`, a stubbed long `gate run` writes a marker naming `s1`, `await <id> role --here --seconds 1` reads `s1`'s roles, and the project registry records `s1`; with both set, `CLAUDE_CODE_SESSION_ID` wins.
    - Tests in `runtimes.test.ts` for AC-30: a prompt event whose text equals the last synthetic text sends `prompt` with `person: false` and leaves `prompted`, `reopened` and `turn` unchanged, so the next end carries `stop_hook_active: true`; another text sends no `person` key; the generated text holds `CREW_VERSION = "<VERSION>"`; `runtime check opencode` prints the version, and `stale` for an older one.
    - Tests in `hooks-context.test.ts`: a prompt payload with `person: false` leaves `personTurn` false, and one with no key sets it true.
12. **AC-28, status, report, start and fleet.**
    - Tests in `cli.test.ts`: `status` prints the mode's lines, and `owner not bound` when the owner is null; `projects update` prints `persistent mode on` for such a project and writes nothing there.
    - Tests in `evidence.test.ts`: `## Persistent mode` holds the exits, the rounds' root causes and solutions or `noSolution` reasons, and the agent's decisions with their reasons.
13. **Documents.** `references/persistent.md`, the `conclave.md` paragraph, the method table row, `runtimes.md`, ADR 0038, the amendment lines in ADR 0005 and ADR 0020, the note in ADR 0011 and `README.md`; then `bun run build`.
14. **AC-31, observed.**
    - On Claude Code: one session in a scratch git repository with a seeded full-route item, given a spec approval, a done review and a plan approval by the person's word in that session. The mode is turned on under `auto` with `--until <ISO instant with a zone, 30 minutes after the person's message>` (the spec takes an instant, `<n>h` or `<n>d`; `30m` is refused, as the first observation found), the command run by its name through the checkout's launcher: `CREW=<checkout>/plugins/core/bin/crew; $CREW persistent <id> on --until <instant>` on one line, since the installed `crew` has no `persistent` command and D-12 reads that form. It prints `persistent on <id> until <instant>`, and the item and the index then name the session as owner. A planted failing test makes three ticks; a block round runs with real roles; one decision is answered by the agent; the session ends at `done` or at the deadline.
    - The same on OpenCode 2.6.1 with the probe recipe of task 1, the same deadline form and the same command line.
    - Logs go to `probes/`. The repositories and sessions are removed afterwards.
15. **Gates.** `crew gate run 2026-12-18-001-a-persistent-mode-once-the-spec-and-the`, in the background.

## Inputs the spec implies, each with its test

1. A deadline given as a date with no time or zone, in the past or within five minutes: refused (task 3).
2. `--max-tokens 0` or negative: refused (task 3).
3. A mode whose owner was never bound: nothing is held, and `status` says `owner not bound` (task 12).
4. A second `on` while the owner is live: refused; once not live: taken over (task 3).
5. A ruling with two JSON blocks, or two shapes: refused (task 6).
6. A round opened while one is open: refused (task 6).
7. A hand-edited item while the mode is on: the exit goes to the index and release 1.0.5's rule runs (task 4).
8. A tree that goes A, B, A, and a session that churns: ticks (task 5).
9. A permission mode changed mid-run: the mode ends (task 4).
10. The index lock busy: the hold stands, the write waits for the next hold, an ending exit waits too, and `off` fails with its reason (tasks 3 and 4).
12. An index left on beside an ended item: repaired by the next reader (task 4).
13. A script that sets `disableAllHooks`: `tampered` at the next hold (task 4).
11. A permission saved to `settings.local.json`: the mode goes on (tasks 4 and 9).

---

Published by `crew learn` from item `2026-12-18-001-a-persistent-mode-once-the-spec-and-the`, reviewed before the code (ADR 0019).
