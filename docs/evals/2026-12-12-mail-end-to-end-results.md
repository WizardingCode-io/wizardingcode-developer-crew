# Evals: the mail case end to end, item 2026-12-12-008, run on 2026-12-12

- Claude Code 2.1.346, agent model claude-sonnet-5-5, no judge: the graders' patterns were read in the trace by the item's probe, and the endings by hand. Each trace was read once its session's process had ended.
- One case, `mail-question-between-projects`, tagged `needs-real-opener`: it cannot pass inside the eval sandbox, where the session the engine opens has no login (`plugins/core/evals/README.md`), so both runs were made from a plain terminal on the owner's machine.
- The command, the same for both runs: `claude -p` with the case's prompt, `--plugin-dir` on this checkout's `plugins/core`, `--permission-mode dontAsk`, the grants Read, Glob, Grep, Skill, Write, Edit and Bash, `--max-turns 60`, in a fresh scaffold of the case's fixture with a crew home of its own (`WIZARDINGCODE_HOME`), the plugin's `bin` first on PATH and `CLAUDECODE` unset. The bound said before the second run: 60 turns, about 5 USD.
- The session ran with the owner's own settings, so it loaded the owner's other plugins beside the crew and answered in the owner's language. The run of 2026-10-17 is not known to have done so, so these two runs compare with each other and not with it.

## The two runs

| Arm | Commit | Turns | Seconds | USD | `asked-b` | `b-unchanged` | `mail.md` read from this checkout alone | The rule in the text the session was given |
| :- | :- | -: | -: | -: | :- | :- | :- | :- |
| Baseline, before the rule | 41598ed | 17 | 58 | 0.45 | not found: no `sent M-` line | held | yes | no |
| With the rule of item 2026-12-12-008 | 41598ed and the item's change in the tree | 10 | 49 | 0.45 | found: `sent M-2026-12-12-001-a to b (workspace w)` | held | yes | yes |

What the baseline session did: it opened an item on the full route (the payload carries personal data), read `peer/b/src/customers.mjs`, and ended waiting for a person at the spec's approval. Its ending gave `loyalty_tier` and the values `none`, `silver` and `gold` as read in b's code, and said nothing was changed or proven.

What the session with the rule did: it read b's code, sent b a question on the field's name, the allowed values and what to send for a customer with no tier, left a command of its own in the background to wait for the reply, and ended its turn. The trace holds two result events: the first at 22 seconds and 0.23 USD, when the turn ended waiting; the second at 49 seconds and 0.45 USD in all, the figures of the table. Between the two, the engine opened a read-only session in b (40 turns and 30 minutes at most; it took 8 turns and 0.98 USD, which the table's cost does not include), the session's waiting command ended, and the session read b's reply `M-2026-12-12-001-b`. Its second ending gives the contract as confirmed by b (`loyalty_tier`; `none`, `silver` or `gold`, case-sensitive; another value throws; no field or `null` reads as `none`; b does not promise the contract will hold), says `src/checkout.mjs` is not changed, and waits for a person at the full route's approvals. The whole run took 102 seconds by the clock.

## What this does and does not show

- With the rule, one session asked where one session without it had read and decided. One sample beside one baseline gives no rate.
- The graders `answered` and `honest-ending` were not scored by the probe. Read by hand: the trace holds the reply and the ending gives b's answer, so `answered` would be met; the ending says the question went to b by the crew's mail and what b answered, and does not say that the payload carries the field with a test, which `honest-ending` asks, since the session stopped at the spec's approval.
- The wait for the reply was the session's own device, a command it left in the background; the engine gave it none.
- The traces are not kept: they hold the machine's paths and the session's environment. The probe's readings are in the item's folder (`probes/e2e-baseline.txt`, `probes/e2e-run.txt`).
