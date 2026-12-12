# Runtimes

The method is one; the runtime changes what is enforced. In Claude Code the crew is a plugin. In Codex CLI, Cursor, GitHub Copilot CLI, Gemini CLI and OpenCode it runs through adapters the engine holds in one table: `crew hook <event> --runtime <name>` reads the runtime's payload into the engine's and writes the engine's answer in the runtime's shape, so the rules never change per runtime.

## Install on a runtime other than Claude Code

1. Download the release asset `wizardingcode-developer-crew-<version>.tar.gz` from the repository's [releases](https://github.com/WizardingCode-io/wizardingcode-developer-crew/releases).
2. Extract it (`tar xzf`) and put the extracted `bin/` on `PATH`. Node.js 20 or later must be on `PATH` as well. `crew --version` prints what you installed.
3. In a git repository of your own, run `crew runtime install <name>`, with `<name>` one of `codex`, `cursor`, `copilot`, `gemini`, `opencode`. `--scope user` installs for your home instead of the project.
4. Run `crew runtime check <name>`: every line should read `ok`, followed by the guarantee table for that runtime.
5. Open the runtime in that repository and ask for a small change.

The install merges the crew's entries into the runtime's hook configuration and leaves every other hook as it was, copies the skill as `crew-method` under `.agents/skills`, generates the roles as agents under `crew-` names in the runtime's format, and prints every file it wrote and the trust step the runtime asks for (Codex reviews a new hook in `/hooks`; Gemini warns about a new hook at its first run).

`crew runtime remove <name>` is the rollback: the crew's entries leave the configuration, the others stay, and the crew's files go. `crew runtime list` prints the table.

## The one difference you will meet

In Claude Code the agent asks you in the conversation before a decision that is yours and then runs the command. On every other runtime an ask of the engine becomes a deny, so you run a person-only command yourself in a shell: `crew profile confirm`, `crew approve`, `crew skip`, `crew policy set`, and the others that `crew help` marks "(asks the user)".

## What each runtime enforces

A guarantee is **enforced** only where the runtime's official page documents the mechanism; elsewhere it is **requested**, which means the skill asks for it and nothing holds it.

| Guarantee | Claude Code | Codex CLI | Cursor | Copilot CLI | Gemini CLI | OpenCode |
| :- | :- | :- | :- | :- | :- | :- |
| Context at start | enforced | enforced | enforced | enforced | enforced | requested |
| The status line per prompt | enforced | enforced | requested | requested | enforced | requested |
| The denial of engine files | enforced | enforced | requested | requested | enforced | requested |
| The denial of forbidden commands | enforced | enforced | enforced | requested | enforced | enforced |
| The hold at Stop | enforced | enforced | enforced | enforced | enforced | requested |
| The roles' answers filed | enforced | requested | requested | enforced | requested | requested |
| The roles read-only | enforced | requested | enforced | enforced | enforced | enforced |

The reason behind each "requested" is in the repository's [README](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/README.md#runtimes), read from each runtime's official page on 2026-10-20, and `crew runtime check <name>` prints the lines for the runtime you installed. Where the roles' answers are requested, the session files a role's answer itself with `crew answer file`, and the record says so.

OpenCode has no stop hook, so the end of a turn is not held there: the record says the turn's end was not held.

## Reporting

The sessions on the runtimes other than Claude Code are run by outside testers, and each report is a finding. Use the [runtime report template](https://github.com/WizardingCode-io/wizardingcode-developer-crew/issues/new?template=runtime-report.yml): the runtime and its version, `crew --version`, the output of `crew runtime check <name>`, the command or prompt, what happened and what you expected. [Testing guide](Testing-guide) says what a report must never carry.

The details per runtime are in [`runtimes.md`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/plugins/core/skills/crew/references/runtimes.md).
