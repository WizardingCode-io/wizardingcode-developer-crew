# Packs

A pack is knowledge that installs apart from the core plugin. It is data the engine serves and never code: a folder with a `pack.json`, checklists the gap round reads, knowledge files the debate's expert reads, a detector rule and a team template. A pack has no agent, no hook and no skill.

There are two kinds:

- A **stack pack** has a detector rule: on a project of its stack it proposes the stack's test, lint and type-check commands and serves the stack's knowledge.
- A **team pack** has a team template: it seats a team as the expert's knowledge seat on the paths where that team's files live.

## The six packs

| Pack | Kind | What it brings |
| :- | :- | :- |
| `wizardingcode-pack-laravel` | Stack | Laravel's test, lint and type-check commands proposed on a tree with `artisan`, checklists, and the knowledge of Laravel with Blade, Livewire and Dusk |
| `wizardingcode-pack-nuxt` | Stack | Nuxt's test, lint and type-check commands proposed, with the knowledge of Nuxt 4 |
| `wizardingcode-pack-next` | Stack | Next's test and lint commands proposed, with the knowledge of Next 16 |
| `wizardingcode-pack-rust` | Stack | The knowledge of Rust 1.100 and Cargo for any Rust target, of Axum, Actix Web, Rocket and Tokio by key, four checklists, and a rule that tells a Laravel for Rust application, tags it and proposes its lint command |
| `wizardingcode-pack-frontend` | Team | The frontend team's expert seated on the component and page paths, with the knowledge of motion and of the interface floor, and the checklists `screen`, `motion` and `design-contract` |
| `wizardingcode-pack-agentic-os` | Team | The agentic team seated on the paths where agents, skills, prompts and hooks live |

Each pack's own page says what it was verified against and what it changes in a project: [`packs/laravel`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/packs/laravel/README.md), [`packs/nuxt`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/packs/nuxt/README.md), [`packs/next`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/packs/next/README.md), [`packs/rust`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/packs/rust/README.md), [`packs/frontend`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/packs/frontend/README.md), [`packs/agentic-os`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/packs/agentic-os/README.md).

## Install

From the marketplace, in Claude Code:

```sh
claude plugin install wizardingcode-pack-laravel@wizardingcode-plugins
```

The engine registers the pack at the next session start. From a checkout of the repository, in any runtime:

```sh
crew pack add packs/laravel
```

`crew pack list` says the state of each registered pack, `crew pack show <name>` prints one, and `crew pack remove <name>` takes it out.

## What a pack can and cannot do

- A pack's gate command enters the profile as **proposed**. It runs only once a person confirmed it in the project (`crew profile confirm <gate>`).
- A team pack's template adds path globs to a team and nothing else: no cap, no team removed, nothing seated always. The engine refuses a template that would.
- A team pack is used once the project's policy names its template and its knowledge files; the pack's own page gives the two lines.
- A pack is checked when it is registered: its shape, the range of core versions it supports, its files and its secrets.

## How a pack is measured

Each pack ships with a pair of eval cases that run the same tree with the pack and without it, so its difference is shown and not claimed. How a pack is written and measured is in [`packs.md`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/plugins/core/skills/crew/references/packs.md).
