# Roles and teams

The crew works as an organization: roles with their own contexts, grouped in teams, seated on an item by the engine and never by themselves.

## The roles

Twenty-three subagents under [`plugins/core/agents`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/tree/main/plugins/core/agents). Each runs in a clean context, none holds the Write or the Edit tool, and each returns text that the session files through `crew`, so nothing a role says becomes a verdict without the engine. The model is the one each role's file names.

| Role | Job | Model |
| :- | :- | :- |
| `judge` | Rules the judgement gates from the reviewers' findings and the rubrics, closes a debate, and acts as validator for one named rule where nobody watches | fable |
| `tech-lead` | A team's lead: validates an item's spec and its delivery for its team, with returns tied to a file and a line | fable |
| `cto` | Reads the workspace's metrics and returns an improvement plan; reviews a strategy on the full route | fable |
| `review-code-quality` | The change against SOLID and KISS as questions | sonnet |
| `review-test-quality` | The tests the item added: one per criterion, each failing if the behaviour broke | sonnet |
| `review-security` | The change against the security rubric, scaled to the risk areas it touches | sonnet |
| `review-ui-ux` | The pages the item changed, from the evidence the e2e gate produced | sonnet |
| `review-risk` | What goes wrong in production and what undoes it | sonnet |
| `review-architecture` | Drift from the project's own architecture, data model, contracts and integrations | sonnet |
| `review-data` | Schema and migrations, queries, transactions, indexes | sonnet |
| `review-infra` | Pipelines, deployment, hosts, secrets handling, rollbacks | sonnet |
| `researcher` | Facts with sources, from the repository and the current documentation, before anyone proposes | opus |
| `expert` | Proposes one solution for one open decision of a debate | opus |
| `devils-advocate` | The strongest honest case for the opposite of each proposal | opus |
| `fault-finder` | Defects in the proposals, filed as objections | opus |
| `goldfish-zoom-out`, `-comprehension`, `-design`, `-structural`, `-style`, `-readiness`, `-codebase` | The seven readers of the document review: each reads a spec or a plan with no context, through one lens | opus |
| `goldfish-explorer` | A scout that reads one directory and returns its public symbols, invariants and side effects | opus |

In Claude Code the plugin's mod moves a role to the next model when its own is at its usage limit, and brings it back later; the report's Roles table shows the model each role ran on.

The debate's experts each take one of five personalities, so that no two share a lens: conservative, creative, adventurous, sceptical and professional.

## Who sits on an item

`crew team <id>` prints the seats the engine planned, each with its reason.

| Route | Seats |
| :- | :- |
| Fast | No role: the criterion, the test-first record and the deterministic gates |
| Standard | The researcher, the code-quality and test-quality reviewers and the judge; the tech leads of QA and security when a risk area is named or the policy keeps them (ADR 0035) |
| Full | The standard seats, with the tech leads of QA, security and the architects, the risk reviewer, the document review's readers, and the teams the risk areas call |

Beside the route, the change's own files add seats: the UI/UX reviewer when interface files change, the security reviewer on a risk area, and the architecture, data and infra reviewers where the change or the team's policy asks for them. A policy can seat a team always, and you can seat one more judgement gate on an item with `crew team <id> seat <gate> --reason "<why>"`.

## Rounds are bounded

A reviewer is never launched again for a different answer. A judgement runs at most two rounds, a lead's validation at most two, a todo's gate at most two; one more needs your decision (`crew continue`), unless the team's policy holds a standing grant.

## The nine teams

| Team | What it holds |
| :- | :- |
| Architects | Boundaries, contracts, views of a system, decisions on architecture and technology, quality and risk |
| Researchers | Eight kinds of research, their sources and how a fact is verified |
| ETL | Pipelines, schema changes, data tests, lineage, the choice of a solution by measured volume |
| Security | The engine's six risk areas, with dependencies and supply chain, secrets, cryptography, and AI and agents |
| DevOps | Pipelines, deployment and rollback, environments, infrastructure as code, operation, secrets and identities |
| QA | Test design, test-first, end-to-end and API tests, evals, measuring, proof |
| Backend | Five stacks, each with its official documentation, source, packages and guides of practice |
| Frontend | Strategy, visual craft, screens, engineering, verification and the playbooks per kind of project |
| Agentic OS | Agents, tools and prompts, skills and plugins, MCP servers, memory, knowledge, the improvement loop |

Each team has a declaration under [`plugins/core/teams`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/tree/main/plugins/core/teams): its subjects and where their information comes from, the tools it runs, and the servers and skills its definition names. The declarations are generated from the team definitions in [`docs/specs`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/tree/main/docs/specs) and never edited by hand.

`crew sources` lists the teams, `crew sources <team>` a team's index, `crew sources <team> <n>` one section. These commands print and install nothing.

## A team's tools are installed at your yes

`crew sources <team> --project` reads the project and says of each row of the team's install tables whether it is ready, in the project already, or held, and why. The session presents a ready row once: what it installs, its page, its line. It runs the line only after your own yes in that session, records it (`--installed`), and records a no as well (`--declined`). Nothing is installed with nobody present. A row whose server is hosted is held until you consent that it may receive what a session asks in this project ([ADR 0025](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/docs/adr/0025-the-session-installs-a-row-at-the-persons-yes.md)).

The teams' own rules, as the skills the agent reads, are in [Skills](Skills).
