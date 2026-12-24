# Persistent mode

Full route only. Once the user has approved the spec and the plan, the user's word can turn the mode on. The owner session then works the item until it is proven and committed on its branch. A Stop cannot end that session's turn before then, and the cap of three blocks does not apply. The mode ends at the proof, at the deadline, at the token ceiling, at the user's `off`, or at one of the exits below.

## Turning it on

1. `crew approve <id> plan` records the user's approval of `plan.md` with its hash. A plan changed after it reads as not approved. The user approves it in words. Then you run the command, as rule 4 of the skill says.
2. `crew persistent <id> on --until <time> [--max-tokens N]` is the user's decision too. `<time>` is an ISO instant with a zone, or `<n>h` or `<n>d` from now, more than five minutes ahead. On Claude Code the session must be in `auto` permission mode when the command runs. Afterwards the owner may run under `auto` or `bypassPermissions`. A refusal names its reason and the command that meets it. The checks are: the route, the approvals (spec, a done document review, the plan), a tree with no change outside `.crew/`, an item not hand-edited, no other mode on, not a journey or a mail session, and an adapter no older than the engine. Run it by its name (`crew persistent …`, or `CREW=<path>; $CREW persistent …` on one line): it refuses a command the hook did not read as one, since no session would own the mode.
3. The command checks out `crew/<id>` and records the protected files' hashes. The session that ran it becomes the owner.

`crew persistent <id> off` ends the mode and records `off`, `by the person`. `crew persistent <id> bounds [--until <time>] [--max-tokens N]` changes either bound or both. Both are the user's decisions.

## Working under it

- Commit on `crew/<id>` alone. Publishing (`git push`, a merge, a pull, a release) is denied while the mode is on. The user runs it once the mode is off.
- The turn ends when the item is proven, `git status` lists nothing outside `.crew/`, and `HEAD` is on `crew/<id>`. The engine then records `done`. A hold that says "commit the proven work" or "return to `crew/<id>`" means what it says.
- On Claude Code a wait does not end the turn. A role out still holds it: `crew await <id> role --here`.
- On OpenCode 2 end the turn to wait for a role you launched or for `crew gate run` in the background: the runtime wakes the session when either ends, and the crew does not hold that end. If nothing arrived in 30 minutes the crew reopens the turn and names what it waited for. A role launched more than 2 hours ago no longer counts (ADR 0042).
- `crew await <id> user` is denied in a held turn, and in the turn that follows such a wait.
- A person's command runs in a person's turn alone, in every session of the checkout: another session needs a person's prompt of its own first, and a child session never has one. Without it that session schedules no prompt and starts no agent session either. The crew command checks this by itself as well, so a script that runs it is refused the same way. A shell that takes its commands from a pipe (`… | sh`) is denied there too.
- In a held turn every command that records the person's word is denied: `crew skip`, `accept`, `objection waive`, `approve`, `decide` without `--reason`, `continue`, `abandon`, `resume --clear-dispute`, `spec-review … answer|accept`, `policy`, `profile`, `persistent on|off|bounds`, `await <id> user` and the rest rule 4 names. A command whose program, or a runner's target (`node $X`), the hook cannot read (`$X` with no plain one-word `X=` before it on the line, with only top-level plain assignments, separated by `;` or newlines, before the command on the line; an expansion or a pattern inside the word, a substitution) is denied too. A decision the item needs goes through `crew decide … --reason` (below); a doubt is `crew question <id> add`. In a turn the person started, these relay as rule 4 says.
- The files that decide whether the hook runs are protected: the hook keys of `.claude/settings.json`, `.claude/settings.local.json` and `~/.claude/settings.json`; the `plugins` and `policies` keys of `opencode.json` and `opencode.jsonc`, in the project and under `~/.config/opencode`; the OpenCode plugin file; the running `crew.mjs`; its `hooks.json`; the `crew` launcher. A write to one is denied. A change found at a Stop records `tampered` and ends the mode. A permission saved by "don't ask again" changes no protected key.
- On Claude Code the owner schedules no prompt while the mode is on: `CronCreate` and `ScheduleWakeup` are denied, since a scheduled prompt would read as the person's. On both runtimes it starts and continues no agent session from its shell either (`claude -p`, `opencode run`), since what that session is told would pass for the person's word; on OpenCode 2 code for the `execute` tool that names `opencode` or `automation` is denied for the same reason. Roles are launched through the runtime's own tool.
- Every other session of the checkout is read-only while the mode is on: no write to a watched path, no commit, no checkout, switch, reset, stash, rebase, cherry-pick, revert, `branch -f|-D|-m` or `worktree add`. Reading, `crew status` and the tests stay allowed.

## Decisions

The user's word that turns the mode on allows the Jev ask below for that item while the mode is on, whatever `verify.asks` lists, so no `crew policy set` comes before it. Say so when you present the mode: the item's title and risk areas, the question, its default and the answer are sent.

A decision the item needs, which the context answers, the owner records itself:

```
crew decide <id> D-n "<answer>" --reason "<why the context answers it>"
```

The engine asks Jev first. The decision waits for the person, and nothing is saved, when Jev is unavailable, a mark is missing, the answer touches a risk area, or the answer skips, weakens or removes a gate, a test, a test-first record or a criterion. The marks count only on the Jev the mode was turned on with, the user configuration's endpoint and model (`crew config jev.endpoint|jev.model`): the decision waits too when the environment names another (`WIZARDINGCODE_JEV_ENDPOINT`, `WIZARDINGCODE_JEV_MODEL`), or when the configuration changed since `on`. The command prints `D-n waits for the person:` and the cause. Otherwise the decision is recorded as the agent's, with `persistent: true` and the reason, and it counts. The person overturns it later with `crew decide` and their own answer. `--reason` is refused with the mode off and in any session but the owner.

## Ticks and the block round

At each hold the engine compares the missing list with the shortest one seen:

- **Progress.** A shorter list resets the count.
- **A free hold.** Otherwise a tree state not seen before is free, up to 6 per reset.
- **A tick.** Anything else.

Three ticks, or a last round that found no solution, make the hold ask for a block round. The hold's text is:

> 3 holds in a row brought no progress on: `<missing>`. Open block round `<n>` with `crew debate <id> open --block`, launch the roles it names (an expert `<a>`, an expert `<b>`, the fault-finder, the devil's advocate, then the judge), and record the judge's ruling with `crew debate <id> close --ruling` (it reads `.crew/work/<id>/conclave/block-<n>/judge.md`). The round finds the root cause; a workaround (a skipped or deleted test, a loosened gate, a skipped step, a weaker criterion) is refused.

Step by step:

1. `crew debate <id> open --block`. The engine writes `conclave/block-<n>/inputs.md`: the missing list, the tail of each failing gate's log as fenced data, the earlier rulings and the decisions that wait. It prints the two personalities, which cycle through the five so that no round repeats the last one's.
2. Launch the two experts, each with its personality and `inputs.md`. Then launch the fault-finder and the devil's advocate on the experts' proposals. Then launch the judge with `inputs.md`, the answers and `rubrics/block-round.md`. Its answer ends with one fenced `json` block that carries the hash of `inputs.md` that `open` printed. The hook files each answer under `conclave/block-<n>/`. There is no researcher and no reply round.
3. `crew debate <id> close --ruling` reads the judge's JSON block. A solution resets the ticks: apply it. `needsPerson: "D-n"` records `needs the person` and ends the mode. `noSolution` asks for another round at once. A second `noSolution` in a row ends the mode with `needs the person`.

Only the owner opens or closes a round. One block gets one ruled solution. When a hold would ask for a round on the missing list and the tree an earlier solved round was opened on, the engine records `needs the person`, ends the mode and lets the turn end, saying what that round found and what is missing; `open --block` refuses there too. So a wait on something outside the repository costs one round, not one after another. An edit, or another missing list, makes it another block. The deadline and the token ceiling bound the rounds.

## The exits

| Kind | When |
| :- | :- |
| `done` | proven and committed on `crew/<id>` |
| `deadline` | `--until` passed, found at a hold, a prompt, a session start or `crew status` (`late` when found after it) |
| `token ceiling` | the tokens since the start reached `--max-tokens` |
| `needs the person` | a ruling's `needsPerson`, two rounds with no solution, or nothing changed since a round that ruled a solution |
| `off` | the person's `crew persistent <id> off`, or `crew abandon <id>` |
| `runtime ended a held turn` | the runtime ended a turn the engine held |
| `tampered` | the item hand-edited, or a protected file or key changed |
| `permission mode` | on Claude Code, a mode other than `auto` or `bypassPermissions` |
| `owner replaced` | `on` again after the owner was not seen for 10 minutes |

`crew status` shows the owner and when it was last seen, the deadline and the minutes left, the tokens and their ceiling, the holds, ticks and rounds, the decisions, and the last exit. The report's `## Persistent mode` keeps the newest 50 exits, each round's ruling and each decision the agent answered.
