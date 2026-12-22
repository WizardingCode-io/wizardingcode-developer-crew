# 0040. A line the hook cannot read goes back to the agent

- Status: accepted (item 2026-12-22-002; the user approved the contract and D-1 on 2026-12-22).
- Date: 2026-12-22
- Amends ADR 0025.

## Context

The PreToolUse hook answered `ask` for two different things: a command that records the person's word, and a command it could not read (an expansion, a pattern or a list where a crew command's word stands, a quote or a substitution left open). The person saw the same unread text and could judge it no better. On OpenCode 2 an `ask` is a form the plugin waits on for 10 minutes, and between 2026-12-18 and 2026-12-22 four sessions waited that long on `crew sources $t` in a loop, a command that only prints. One of them ran under the Persistent mode.

## Decision

1. With a person present, a crew command asked only because of a word the hook cannot read is denied. The hook judges the command a second time with a plain word in that place: when that one would not be asked, the unread word was the only cause. The reason names the word and tells the agent to write the command out, one per value.
2. A shell line the reader cannot close is denied the same way, with its own reason.
3. A command that is the person's whatever the word says (`crew approve $ID spec`, `crew sources backend --consented $P`) is asked or relayed as before.
4. The rule holds in every session, the Persistent mode on or off (D-1), on every runtime.

## Consequences

- ADR 0025 had a `crew sources` command with an unread word asked as a consent. With a person present it is now denied; where nobody watches it is denied as before.
- A denial is stricter than a question, so no line passes that did not pass before. The person can no longer allow an unread line by hand.
- For an unread word, any other denial the line earns is given first, with its own reason. An unclosed line keeps the place its question had, before the phase and neighbour rules.
- Where nobody watches, nothing changes: the denials of before stand, `--mode` opening the same ones.
- The denial names no script file as a way out: the hook reads no script, so that would be a way around it.
- A PowerShell line the hook cannot read is still answered `ask`. Copilot alone has that tool, and its adapter turns an `ask` into a denial, so nobody waits there.
- The table of acting commands (ADR 0026) is not touched: those commands belong to other programs, and a project turns the question on itself.
