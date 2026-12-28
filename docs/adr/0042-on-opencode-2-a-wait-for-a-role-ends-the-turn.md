# 0042. On OpenCode 2 a wait for a role ends the turn

- Status: accepted (item 2026-12-24-001; the user approved the option and its contract on 2026-12-24).
- Date: 2026-12-24

## Context

Under the Persistent mode (ADR 0038) no wait ends the owner's turn. That rule is written for Claude Code, where the owner waits inside its turn with `crew await <id> role --here`. On OpenCode 2 roles always run in the background, a long command is moved there too, and the runtime wakes the session when either ends. The plugin never told the engine of a launch, so the engine saw no role out, held the turn, and the agent ended it again. On 2026-12-22 a scratch project was held 28 times in 321 seconds.

## Decision

1. The OpenCode 2 plugin tells the engine of each crew role's launch (`agent-spawn`), a follow-up to a role included, and of an end with no answer when the role failed, was interrupted or left no text.
2. On OpenCode 2 the owner's Stop lets the turn end while a role this session launched, or its own run of the item's gates, is at work. The mode's exits, the branch, the proof and the mail are read before it.
3. The answer carries `wakeAfterSeconds`: 30 minutes, or the time left to the deadline when that is less. The plugin keeps the timer. Unless the session starts a turn before it, the plugin asks the engine again, and the engine holds the turn and names what did not arrive.
4. The turn that follows such an end is no person's, so a person's commands are denied in it as in a held turn.
5. A role launched more than 2 hours ago no longer counts as at work.
6. The witness log marks a role's entry when the role stops, whatever was filed. A role that repeats its answer records nothing, and an end with no answer can be recorded on another item, so the item's record alone would keep the role out.
7. A model step takes the wake away, not a busy period: a compaction during the wait leaves it due.
8. A turn cut short during the wait leaves a new wake of the wait's length, counted from the cut (item 2026-12-25-001; the user approved the contract on 2026-12-25). It covers a failure and the runtime's own interruptions (`inactivity`, `shutdown`), and the turn a wake reopened too. A turn the person stopped (`user`) ends the wait, and a replaced one (`superseded`) goes on in the next. A compaction the person asked for (`session.compaction.started`, `manual`) is no turn, so however it ends the wait stays as it is. Without this a failed turn left the session with nobody to start the next one.

The alternative was to wait inside the turn, as on Claude Code. It costs a call every 10 minutes at most, and OpenCode 2 may move that call to the background, which brings the loop back.

## Consequences

- A wait spends no tokens, and the hold's ticks do not count it.
- Role filings on OpenCode 2 are recorded `witnessed`, and `crew await <id> role --here` finds the roles there.
- A server that stops during a wait takes the timer with it, as it takes a held turn today. The session goes on at the next prompt.
- A turn that fails with no wait before it stops the session, as before.
- A role at work for more than 2 hours brings the repeated holds back. The bound is there because an end the plugin missed would leave the owner waiting in turns of 30 minutes until the deadline.
- Claude Code, the other runtimes and a session with no mode keep their Stop rule. One reading changes there too: a role that stopped is no longer out when its end could not be recorded on the item. ADR 0038's open point on the owner's run permit stays open on Claude Code.
