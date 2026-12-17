# Skills

The plugin ships eighty skills under [`plugins/core/skills`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/tree/main/plugins/core/skills). You call none of them by hand: the crew skill, the method, reads the others at the step that needs them. In Claude Code each is named `wizardingcode-developer-crew:<skill>`, and the crew skill's command name is `crew-method`.

Only two of them are in the list Claude Code loads into every session: the crew skill and `wizardingcode-journey`. The other seventy-eight carry `disable-model-invocation: true`, so their descriptions cost a session nothing until the method sends it to one: `crew skill <name>` prints the path of a skill's page, and the session reads the file. You can still run any of them yourself as `/wizardingcode-developer-crew:<skill>` (ADR 0036).

The tables below are written from each skill's own description, as its `SKILL.md` gives it at 1.0.0.

Three things hold for all of them:

- A team's skill holds the crew's rule for a subject and says where the rule comes from. Every rule taken from an outside source has a row in [`docs/sources/ledger.json`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/docs/sources/ledger.json) with where it lives and what proves it.
- A skill changes what the agent reads before it acts. It is never what proves the work: the engine's records and gates are ([How it works](How-it-works)).
- The backend team and the security team have no skill folder of their own at this release. Their declarations under [`plugins/core/teams`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/tree/main/plugins/core/teams) name their sources and tools, and security's questions are the security rubric the reviewer is ruled by ([Roles and teams](Roles-and-teams)).

## The method

| Skill | What its description says |
| :- | :- |
| `crew` | Use when the user asks for a code change in this repository: a fix, a feature, a refactor, a chore, a new product or an audit of the codebase. Drives the work through the crew engine so that done is proven: acceptance criteria, a failing test first, the project's real gates, evidence on disk. Not for questions that need no change. |

## Document review

| Skill | What its description says |
| :- | :- |
| `wizardingcode-spec-bootstrap` | Writes README contracts across an existing codebase, deepest directories first, from what read-only scouts cite in the code: interfaces, invariants and side effects, with hard limits. |
| `wizardingcode-spec-brainstorm` | Turns a raw idea into a tested concept before the spec: open questions, a stated hypothesis, six reviewers with no context attacking it, and a brief the draft starts from. |
| `wizardingcode-spec-draft` | Writes the full route's spec and plan so a reader with no context can review them and an engineer can build from them: goals, journeys, alternatives, no choice left open. |
| `wizardingcode-spec-drift` | Compares the documents in a folder with the code as it is now and reports only the differences. Run weekly by recommendation; a person chooses which side changes. |
| `wizardingcode-spec-resolve` | Answers each finding of a document review from the session that wrote the document: fix it, contest it with evidence, give it to the person, or decline a Nit. Never changes a severity. |
| `wizardingcode-spec-review` | Runs three stages of review with no context over the full route's spec and plan, between plan and build, recorded by crew spec-review, at most two rounds. |
| `wizardingcode-spec-review-loop` | The rounds of a document review: what makes a round clean, the settled list, at most two rounds, and churn. Also runs any chosen reviewers over any document. |

## Design: a new site or page

| Skill | What its description says |
| :- | :- |
| `wizardingcode-design-brief` | Before a new site, page or frontend: decides the surface and how much to invent, inventories what only this client has, writes each section as a claim with its proof. |
| `wizardingcode-design-build` | Builds a new site from its contract: still first, then pictures, the live thing and the motion layer, with captures that prove it. Not for a control, a state or a fix whose page keeps its look. |
| `wizardingcode-design-copy` | Before any markup on a new site: writes the whole page as plain text, every section complete, headlines that fit, specific to this client, with no invented proof. |
| `wizardingcode-design-direction` | After the design brief, on a surface or world: excludes the category's obvious page, deals directions from the open library, finds the idea with the competitor test, writes the contract. |
| `wizardingcode-design-film` | Makes the film a new site opens on: one clip, made for this page, that plays with the scroll and rests where the page begins. From the storyboard to the self-test, with the engine and the encode. |
| `wizardingcode-design-loop` | Raises a new site to its reference before the finish review: the reference taken apart into mechanisms, then rounds of three critics with a fresh context, a verdict of two values, one gap each. |
| `wizardingcode-design-media` | Makes and places a new site's generated pictures and a section's scroll clip: the list from the page's slots, a character kept the same, each piece at its slot's ratio, an inventory. |
| `wizardingcode-design-repair` | Repairs a screen that exists and reads as generated: an audit of its signs, a decision of how much to change, then five passes in a fixed order, the product's features and content kept. |
| `wizardingcode-design-review` | Reviews a new site's captures with no inherited context: fourteen passes, a score. Under the references' level, or 8.5 where there are none, or with a cap, it is not proven. |
| `wizardingcode-design-stage` | Builds the 3D stage a new site may open on: one object the scroll walks around, where the project's context asks for it. From the model's review to the self-test, with the engine and the still. |
| `wizardingcode-design-system` | After the direction: turns it into tokens with type, colour, spacing and proportion values, refusing overused fonts and AI palettes, so nothing is out of proportion. |

## Frontend team

| Skill | What its description says |
| :- | :- |
| `wizardingcode-frontend-b2b-lead-gen` | The playbook of a B2B site that collects leads: the base rate of form tests, what a form asks and why, and what the research did not find, each rule with its proof label, its source and what the source is. |
| `wizardingcode-frontend-brand` | The playbook of a brand, portfolio, agency or campaign site: three adjacent findings, each said as adjacent, and what the research did not find for this kind, each rule with its proof label, its source and what the source is. |
| `wizardingcode-frontend-content-media` | The playbook of a publication: the one source the research read, a vendor's page of publishers' own cases on loading and layout stability, and what the research knows only by a search result, each rule with its proof label, its source and what the source is. |
| `wizardingcode-frontend-donations` | The playbook of a donation page: what an experiment library and one benchmark of non-profits measured on the appeal, the monthly gift and the device, and what stays true of a gift, each rule with its proof label, its source and what the source is. |
| `wizardingcode-frontend-ecommerce` | The playbook of an e-commerce project: what a shop's home, lists, product page, cart and checkout are built from, each rule with its proof label, its source and what the source is. |
| `wizardingcode-frontend-engineering` | The frontend team's engineering rules: frameworks per stack, CSS and Tailwind, components and state, data and rendering, performance, and internationalisation, SEO and security in the browser, each rule with its proof label, its source and what the source is. |
| `wizardingcode-frontend-info-product` | The playbook of a sales page for an info product: what was measured on copy length, video, added offers, proof and traffic, and what was not, each rule with its proof label, its source and what the source is. |
| `wizardingcode-frontend-institutional` | The playbook of an institutional or public-sector site: the principles three institutions publish, one government's own tests of two pages, and two usability studies of corporate pages, each rule with its proof label, its source and what the source is. |
| `wizardingcode-frontend-mobile-app` | The playbook of a mobile app: what one vendor's observational benchmark of subscription apps saw of paywalls, trials and cancellations, and what stays true of a paywall and a subscription, each rule with its proof label, its source and what the source is. |
| `wizardingcode-frontend-motion` | The frontend team's rules for motion: the gate a move passes before it is built, the thesis, roles and origin, springs, interruption, reduced motion and review, with code that needs the browser alone. |
| `wizardingcode-frontend-platforms` | The frontend team's rules for an application on a phone or in a desktop window: iOS and Android with the stores' rules, macOS and Windows, each rule with its proof label, its source and what the source is. |
| `wizardingcode-frontend-product-ui` | The playbook of a web app or a dashboard: what controlled experiments say of onboarding, of the size of real effects, of speed and of reading charts, and what nobody measured, each rule with its proof label, its source and what the source is. |
| `wizardingcode-frontend-saas-marketing` | The playbook of a SaaS marketing and pricing site: the few findings the research read on showing a price, a subscription checkout and landing pages, and what it did not find on pricing-page layout, each rule with its proof label, its source and what the source is. |
| `wizardingcode-frontend-screens` | The frontend team's rules for a screen: its states, keyboard and focus, measured accessibility, responsive layout and forms, each rule with its proof label, its source and what the source is. |
| `wizardingcode-frontend-strategy` | Before the first interface file of any frontend change: declares the project's kind and primary metric, picks the kind's playbook, and records each design choice with one of five proof labels. |
| `wizardingcode-frontend-verification` | The frontend team's verification rules: what the gate measures and what stays a reviewer's or a jury's judgement, the tools' own defaults, a new site's chain of design skills, critique, the jury and the galleries' terms, each rule with its proof label, its source and what the source is. |
| `wizardingcode-frontend-visual-craft` | The frontend team's rules of visual craft: typography, spacing, colour, tokens, pixel precision, motion, copy and the signs of generic design, each rule with its proof label, its source and what the source is. |

## QA team

| Skill | What its description says |
| :- | :- |
| `wizardingcode-qa-e2e-api` | The QA team's rules for end to end and API tests as the crew's own files hold them: the environment, the run's verdict, the console and the logs. |
| `wizardingcode-qa-evals` | The QA team's rules for testing systems with AI as the crew's own files hold them: the cases, their graders and the judge. |
| `wizardingcode-qa-measuring` | The QA team's rules for measuring the tests as the crew's own files hold them: the mutation report, what a survived mutant is and what is debt. |
| `wizardingcode-qa-proof` | The QA team's rules of proof as the crew's own files hold them: a test per criterion red first, preserve and observed criteria, and criteria a test can check. |
| `wizardingcode-qa-test-design` | The QA team's rules of test design as the crew's own files hold them: nothing true by construction, behaviour and not implementation, neutral fixtures and levels. |
| `wizardingcode-qa-testing` | The QA team's entry: the sixteen subjects of its definition, each with the skill that holds the crew's rule for it and where its sources stand. |

## Architects team

| Skill | What its description says |
| :- | :- |
| `wizardingcode-architecture` | The entry to the architects team's skills: sends each of the thirteen subjects of the team's definition to the skill that holds the crew's rule for it and to the section of its sources. |
| `wizardingcode-architecture-boundaries-contracts` | The architects team's rules for boundaries and contracts as the crew's architecture gate asks them: layers, the data model, contracts, integrations, the spec's Design and the neighbouring code, with what the user's links ask of a boundary, of a name and of an HTTP interface. |
| `wizardingcode-architecture-decision` | The architects team's rules for a decision on the architecture or on a technology: the solution chosen by the case measured, the decision recorded in the project's own form, and what the user's links ask of an option, a tradeoff and a split into services. |
| `wizardingcode-architecture-quality-risk` | The architects team's rules for quality attributes and for risk in production: what the crew's risk gate asks of the first hour, of rollback and of third parties, where a measuring tool may run, and what the user's links ask of a quality scenario, of a risk and of scale. |
| `wizardingcode-architecture-views` | The architects team's rules for the views of an architecture: what a runtime view, a deployment view and a diagram at each level of zoom show, written from the user's links, drawn with the tools the project already uses. |

## Researchers team

| Skill | What its description says |
| :- | :- |
| `wizardingcode-research` | The entry to the researchers team's skills and its method: the rules a research follows from the decision it serves to its claims and its table of coverage, the eight kinds of research with their sources, and the way to a verification, an evidence map and a selection. |
| `wizardingcode-research-evidence-map` | The researchers team's rules for an evidence map: one question and one position, four kinds of node and four kinds of edge, evidence held to a bounded region of a source, and what is not known written as unknown and never as a number. |
| `wizardingcode-research-selection` | The researchers team's rules for choosing a library, a tool or a provider: requirements first, three to five finalists, a weighted matrix and the cost of leaving, with each deciding fact read at its primary source. |
| `wizardingcode-research-verification` | The researchers team's rules for verifying a text that makes claims: a step apart from synthesis by someone who did not write the text, taken claim by claim, with the states a checked claim ends in and what a reader is given to judge by. |

## ETL team

| Skill | What its description says |
| :- | :- |
| `wizardingcode-etl` | The ETL team's entry: the interview and the choice of how to store, move and process data, by a volume measured or estimated in writing, and where each of the team's thirteen subjects is held. |
| `wizardingcode-etl-catalogue` | The ETL team's rules for a catalogue of the datasets: what each holds and who owns it, read from the catalogue the project already has. |
| `wizardingcode-etl-data-tests` | The ETL team's rules for the tests a table's schema and data call for: uniqueness, ranges and consistency between fields, on fixtures and never on live data. |
| `wizardingcode-etl-documentation` | The ETL team's rules for a table's documentation and data dictionary: written from its schema and its data, and kept current when the schema changes. |
| `wizardingcode-etl-lineage` | The ETL team's rules for tracing a number in a report back to its origin through the queries and the transformations that made it. |
| `wizardingcode-etl-pandas-polars` | The ETL team's rules for data frames in Python: pandas, and when it stops being enough and Polars or DuckDB take over, read from the projects' own documentation. |
| `wizardingcode-etl-performance` | The ETL team's rules for timing a query or a pipeline at a stated volume and keeping the measure to compare against. |
| `wizardingcode-etl-pipeline` | The ETL team's rules for writing a pipeline from its source data: the schema and the keys inferred, the transformation and its tests written, sized to the volume. |
| `wizardingcode-etl-quality-monitor` | The ETL team's rules for checking data that arrives: against its expected schema, for completeness, duplicates and outliers, with what failed reported. |
| `wizardingcode-etl-query-optimiser` | The ETL team's rules for a slow query: its plan read, the index or the rewrite proposed, with the plan before and after, and how queries, the ORM and transactions are used. |
| `wizardingcode-etl-schema-evolution` | The ETL team's rules for a schema that changes: what arrived set beside what was expected, migrations that can be undone, data copied before a destructive step, backups and availability. |

## DevOps team

| Skill | What its description says |
| :- | :- |
| `wizardingcode-devops` | The entry to the DevOps team's skills: sends each of the fifteen subjects of the team's definition to the skill that holds the crew's rule for it and to the section of its sources. |
| `wizardingcode-devops-deploy-rollback` | The DevOps team's rules for a deployment as the crew's own files hold them: a deploy to production as a person's decision, what undoes a destructive step, a platform chosen by the measured case, and a restore rehearsed away from production. |
| `wizardingcode-devops-environment-containers` | The DevOps team's rules for the project's environment and its images as the crew's own files hold them: `crew env`, nothing tied to one machine, pinned versions, and an image built locally and never pushed. |
| `wizardingcode-devops-iac` | The DevOps team's rules for infrastructure code as the crew's own files hold them: the project's own tool, validated and planned and never applied or destroyed, and a cost measured or estimated in writing. |
| `wizardingcode-devops-operation` | The DevOps team's rules for operation as the crew's own files hold them: how a failure would be seen in the first hour, dashboards and alerts as code, and a service's CLI used only to read and, in a rehearsal, to send sourcemaps or mark a release. |
| `wizardingcode-devops-pipelines` | The DevOps team's rules for a pipeline as the crew's own files hold them: the gates before a deploy step, a job the pipeline can run, a pinned action, and a deploy pipeline the team never triggers. |
| `wizardingcode-devops-secrets-identities` | The DevOps team's rules for secrets and identities as the crew's own files hold them: the reviewer's questions on a credential and on a widened identity, a secret's name listed without its value, and a token never written into a command. |

## Agentic OS team

| Skill | What its description says |
| :- | :- |
| `wizardingcode-agentic` | The entry to the agentic-os team's skills: sends each of the nineteen subjects of the team's definition to the skill that holds the crew's rule for it and to the section of its sources. |
| `wizardingcode-agentic-agents-tools-prompts` | The agentic-os team's rules for an agent, a tool and a prompt as the crew's own files hold them: one purpose and tools named, a permission rule in place of a hope, least privilege, a result treated as data, and instructions apart from untrusted text. |
| `wizardingcode-agentic-improvement-loop` | The agentic-os team's rules for the loop after a feature ships as the crew's own files hold them: what the system learns entering use only with provenance, version and a person's approval, message content kept out of traces by default, and no fine-tuning without the user's decision. |
| `wizardingcode-agentic-knowledge` | The agentic-os team's rules for a product's knowledge as the crew's own files hold them: which engines enter and by what reading, a component built under the product's own access control, and a server that writes tested never against the client's real data. |
| `wizardingcode-agentic-mcp-servers` | The agentic-os team's rules for an MCP server as the crew's own files hold them: built and tested in a local or test environment, a tool's scope proven there, a server that writes held to a reading mode outside the project's own local or test environment, and a server's publication left to a person. |
| `wizardingcode-agentic-memory` | The agentic-os team's rules for a product's memory as the crew's own files hold them: which tools enter and by what reading, a component built under the product's own access control, and a server that writes tested never against the client's real data. |
| `wizardingcode-agentic-proactivity-unattended` | The agentic-os team's rules for a product that acts with nobody asking as the crew's own files hold them: a trigger with a rate limit, active hours and a silent outcome, a person's approval of what sends, buys, deletes or publishes, and what is read treated as data. |
| `wizardingcode-agentic-routing-measurement` | The agentic-os team's rules for routing and its measure as the crew's own files hold them: the simplest form that does the work, the client's cases run several times, the task's outcome measured apart, and nothing of the client sent to Promptfoo's service. |
| `wizardingcode-agentic-skills-plugins` | The agentic-os team's rules for a skill and a plugin as the crew's own files hold them: a set read whole before it enters, the skills alone with no hook that approves by itself, a registry never installed from unread, and a deploy left to a person. |
| `wizardingcode-agentic-watch` | The agentic-os team's rules for keeping current as the crew's own files hold them: a novelty entering only through the sources ledger, the stack's first-party route first, and the reference assistants studied, never installed and never copied. |

## Unattended work

| Skill | What its description says |
| :- | :- |
| `wizardingcode-journey` | For a session of a journey: works a mission with nobody present, as crew items on one branch, recording each part, and waiting for the person instead of guessing. |
