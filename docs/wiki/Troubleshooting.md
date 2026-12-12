# Troubleshooting

Start with `crew status` in a shell, inside the repository. It prints the active item, its phase and route, and the verdict with every reason the work is not proven. Most of what follows is one of those reasons.

## The turn will not end

The Stop hook holds the end of a turn while a watched source file has a change the evidence does not cover. That is the guarantee working. The ways out:

- The work goes on until the gates prove it.
- The agent needs something from you: it marks the wait (`crew await <id> user`) and asks, and the turn ends.
- You no longer want the item: say so, and the agent closes it with `crew abandon <id> --reason "<why>"`, your decision on record.

## Nothing happens: the crew is silent

- The folder is not a git repository and holds no `.crew/` folder. The crew is active only inside one.
- The plugin is not loaded: `claude plugin list` should show it as enabled. Start Claude Code again after an install.
- Node.js is missing or older than 20: `node --version`. The hooks run on it, and a hook that cannot run lets every call through.

## An update did not take effect

A running session keeps the version it loaded. After `claude plugin update wizardingcode-developer-crew@wizardingcode-plugins`, start Claude Code again; the session's start then names the engine's version.

## `/crew` is not the skill

`/crew` belongs to the mod: `status`, `panel`, `mail`, `todo`, `team`, `workspace`, `thread <id>`, `brief T-n`, `questions` and `mode <partner|guide|pilot>`. The method's skill is `crew-method`. You do not need to call it: asking for a change is enough.

## Hooks run twice

Two copies of the plugin are loaded, usually the installed one and a checkout given with `--plugin-dir`. Both copies' hooks then run. Use one at a time.

## A gate is unavailable

The verdict names a gate with no command, or whose tool is not installed.

- Run the gates again first: the profile follows the manifests, so a script the work added is picked up by itself.
- If the project has no such command, give one: the agent runs `crew profile set <gate> "<cmd>"` after your yes.
- A tool the project configures that does not run fails the gate; install the tool.

A gate that cannot run is reported as not proven. It is never reported as passed.

## "Unconfirmed command"

The detector guessed a command (two lockfiles and no `packageManager` field, for example) and ran it. Until you say the guess is right, the work is not proven. Say so, and the agent records `crew profile confirm <gate>`.

## The project has no end-to-end suite

The e2e gate is planned when a change touches an interface or a public API path. A project that cannot run it decides once, not per item: your decision that the gate is skipped while the project has no e2e command, recorded with your reason (`crew policy set standingE2eSkip --reason "<why>"`). Once a command is set, the gate runs.

## The route went full for a path that is not risky

The engine raises the route when the diff touches a risk path, and says which. If a path of your project matches a risk pattern and is not risky, exclude it: `crew policy set riskPathExclusions "<glob>"`, a decision of yours that the report names whenever it applied.

## "State changed outside the engine"

A file the engine owns was edited by hand, or by a tool. Every command that saves stops and names the file. Look at the change; if you trust it, the agent records `crew accept <id|profile|policy>` after your yes.

## Lint or type errors that are not mine

Lint and type checks are judged by the files they name. Problems only in files the item never changed are the repository's debt: the gate passes and names them. Problems in a file the item changed fail the gate.

## The dependency audit lists old advisories

The audit is compared with the item's base commit. Advisories the repository already had are counted and named; only new ones fail.

## Two sessions in one checkout

The guard refuses `crew start` and edits beside a live session in the same checkout. Work in a git worktree of your own and merge the branch once it is proven.

## A role returned and nothing was recorded

In Claude Code the hook files each role's answer when the role stops. When a file is missing, the session resumes the same role so that its answer is filed. A reviewer is never launched again for a different answer.

## Still stuck

Open an [issue](https://github.com/WizardingCode-io/wizardingcode-developer-crew/issues/new) with what [Testing guide](Testing-guide) lists: the version, the request, the output of `crew status`, and the message you could not act on.
