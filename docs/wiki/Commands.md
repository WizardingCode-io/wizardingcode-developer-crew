# Commands

`crew` is the engine's interface. In a session the agent runs it; you read what it prints. The text below is the output of `crew help` at 1.0.0, as printed; `crew help` on your machine is the list for the version you installed.

Three things to know before reading it:

- A line that ends in "(asks the user)" records a decision that is yours. In Claude Code the agent asks you in the conversation and runs the command after your yes, and the record says "by the user, relayed by the agent"; with `attendedDecisions: prompt` in the policy a permission prompt appears instead. On the other runtimes you run such a command yourself in a shell ([Runtimes](Runtimes)).
- `<id>` is the work item's id, the name of its folder under `.crew/work/`. `crew status` prints it.
- `--json` on any command prints the machine form.

```text
crew 1.0.0
  detect [--refresh]                    build or refresh the project profile
  profile set <gate> "<cmd>" [--target p] [--stack s] [--timeout m]  set a gate command, confirmed in one step (asks the user); m minutes
  profile set <gate> "<cmd>" --force    replace a command a person already confirmed (asks the user)
  profile confirm [<gate>]              confirm commands the detector only guessed (asks the user)
  profile set environment.<start|health|stop|logs|url|timeout> "<value>"   the project's environment, key by key (asks the user)
  profile confirm environment           confirm the environment the detector proposed (asks the user)
  profile set budgets.<script|image|font> <KiB>|none   a budget of the e2e gate's Lighthouse step, KiB of transfer graded on the median of five runs; none removes it (asks the user)
  env start | health | stop | status    start the environment (detached, recorded, health awaited), check it, stop what the engine started, say where it stands
  policy accept                         trust the current policy.json after a hand edit (asks the user)
  policy set <key> <value> [--remove]   attendedDecisions prompt|relay, unattendedDecisions wait|count|validator, mail.workspace|name|open|maxConcurrent|maxHops|maxTurns|maxMinutes|maxParties|worktrees, riskPathExclusions "<glob>" (one glob added; --remove takes it out) (asks the user)
  policy set standingE2eSkip --reason "<why>" | --remove   the e2e gate skipped on every item while the project cannot run it (asks the user)
  accept <id|profile|policy>            trust state changed outside the engine (asks the user)
  start "<request>" --answers <json>    create a work item from the typed answers
      [--criterion "<text>"] [--preserve "<text>"] [--observed "<text>"]   criteria, repeatable; preserve: existing tests stay green; observed: no test can fail first (a plan, a document)
      [--origin <message id>]           the item answers a message of this project's inbox (a session opened by mail)
      [--priority blocker|high|normal|low]   the item's priority; else its origin's confirmed one, else normal
  classify <id> --answers <json>        record typed answers and compute the route
  analyse <id> --paths <file,file>      an issue's origin from git and the records, written to analysis/origin.json (before Understand)
  criteria <id> add "<text>" [--kind preserve|observed] [--contract <mid>:<n>]   a criterion, bound to a contract of a reply in the item's mail when given
  criteria <id> remove <AC-n>           take out a criterion no test-first record or skip names
  criteria <id> page <page> </path>     where a declared page is served: the engine's own capture opens it on a project with no e2e command (kept in the item and in the capture, so it holds no secret)
  criteria <id> supersede <AC-n> --by <AC-m>   AC-m's text replaces AC-n's: the report shows both, the verdict reads AC-m, AC-n's records stay (a kind at least as strict; no objection left on AC-n)
  abandon <id> --reason "<why>"         close an item the user drops: their decision on record; the item leaves the open items and the active slot, nothing changes it again, every file stays readable (asks the user)
  decision <id> add "<question>" [--default "<answer>"] [--supersedes D-n]   a decision only the user can make (gap round); --supersedes: it replaces D-n, which the report marks once this one is answered
  decide <id> D-n "<answer>"            record the user's answer (asks the user)
      --mode <mode> --validator stated-default   no person watching: the validator takes the default
  objection <id> add "<text>" --by <role> --severity blocking|advisory   file an objection (ledger)
  objection <id> resolve O-n --criterion AC-k   resolved when that criterion is proven
  objection <id> waive O-n --reason "<why>"     the user decides against it (asks the user)
  debate <id> open --reason "<why>"     the conclave's debate opens on a decision with consequences (once per item)
  debate <id> close [--tokens n]        the judge has ruled; plan is held while the debate is open
  research <id> verify [--file <path>]  check the researcher's quotes in their sources; ask Jev when configured
  sources [<team> [<n>]]                what each team was given (its sources, tools, servers and skills): the teams and their files, a team's index, or one section; installs nothing
  sources <team> --project              for the backend, the rows of its per-stack table that are this project's, by the frameworks its manifests show; for another team, every row of its install tables with its state; reads the project, writes nothing
  sources <team> --installed <page>     record that the person said yes to a ready row and its lines ran (asks the user; never with --mode or --validator)
  sources <team> --declined <page>      record that the person said no to a ready row (asks the user; never with --mode or --validator)
  sources <team> --consented <page>     record the person's consent that the hosted server of a row held for being hosted may receive what a session asks in this project (asks the user in every policy; never with --mode or --validator)
  approve <id> spec                     record the user's approval (asks the user)
      --mode auto|bypassPermissions|dontAsk   no person watching: recorded as the agent's decision
  approve <id> audit                    a person signs an audit's report (asks the user; never with --mode or --validator)
  kind <id> raise --reason "<why>"      a feature raised to a new project while its spec is open: the strategy comes next
  strategy <id> check                   check strategy.md (the five sections, [R<n>] marks on the research's facts, the scaling table) and write the strategy's review inputs
  audit <id> run [--only a,b]           run the project's own tools over the whole tree with no baseline (an audit item in its audit phase), every result recorded, the files the reviewers read and the scope beside them
  audit <id> report                     render the audit's report from the findings (every one proof-checked): Markdown, HTML under the brand, the PDF by the project's Playwright or a browser or its reason; crew approve <id> audit signs it
  design <id> surface <mode> --invention <extend|surface|world>   an interface change's surface and amount of invention (crew design shows every form)
  design <id> kind <kind> --metric "<text>" [--name "<kind>"] [--reason "<why>"]   the project's kind and primary metric, once per project; --reason to change it
  design <id> choice add "<choice>" --label <norm|platform-guidance|published-study|measured-here|hypothesis> [--source "<where>"] [--replication "<note>"] [--evidence <path>]   a design choice with its proof label
  design <id> choice relabel DC-n --label <hypothesis|measured-here> [--reason "<why>"] [--evidence <path>]   down to a hypothesis, or to a measurement with its file; nothing else moves a label
  design <id> choice list               the item's design choices
  phase <id> next                       advance when the guard holds
  await <id> user | role | mail <mid>   mark the turn's wait: for the user, for the roles, or for a reply to a message
  await <id> role --here [--seconds <n>]   where nobody watches: wait inside the turn for the roles this session launched (540 s, 590 at most); sets no wait
  resume <id> [--clear-dispute]         clear the wait and make the item the active one; a held jev dispute stays held and is printed; --clear-dispute clears a held jev dispute, the user's word
  question <id> add "<text>" [--mode m] | posted Q-n --channel <c> --ref <r> | answer Q-n "<answer>" | list   a doubt on record, posted where it can; answered by a person (asks the user)
  mail send --to <project|.> --type question|change-request|notice|blocker "<text>"   send mail inside the workspace
      [--priority blocker|high|normal|low] [--thread <root>] [--agent <session|T-n|role>] [--item <id>] [--reply-to <mid>] [--subject <text>] [--file <path>]
  mail inbox [--all] | read <mid> | thread <mid> | reply <mid> "<text>" [--branch <b>] [--item <child>] [--contract <kind>:<path>[:<summary>]]… [--as <role>] [--file <path>]
  mail accept <mid> [--priority <p>] [--reason "<why>"]   confirm a request's priority, or lower it with a reason (never raise)
  mail refuse <mid> --reason "<why>" | status | stop <mid>   this project's mail and the sessions it opened (status sweeps them; stop kills one)
  workspace status [--json]           every project of the workspace: live, open items, unread, open threads, unconfirmed priorities, environment (reads records, runs nothing)
  projects standingE2eSkip --reason "<why>" | --remove [--dry-run]   the person's standing e2e skip written into, or removed from, every registered project; --remove undoes it the same way (asks the user)
  projects update [--dry-run] [--json]   refresh the runtime adapters of every registered project from this engine's root, one line per project; check the user scope, never write it (asks the user)
  workspace priorities [accept [--file <path>]]   the workspace's signed business priorities (accept asks the user)
  task <id> open T-n --criteria AC-1,AC-2 [--text "<task text>"]   hand a task of the plan to an implementer: a message, a worktree, a branch, a session
  task <id> list | merge T-n [--force]   the tasks and their children; merge a proven child's branch (--force merges an unproven one: asks the user)
  task <id> drop T-n                    remove an unmerged task whose implementer is not running: its worktree, its branch, its record; its message refused (asks the user)
  tdd <red|green|before|after|observed> <id> <criterion> [--reason "<why>"] [-- <cmd>]
  gate run <id> [--only a,b]            run the gates the route requires; plans the judgement gates and writes their inputs to .crew/work/<id>/review/
  judgement <id> record --ruling <file>  record the rulings of a review file ({"rulings":[{gate,verdict,reviewer,judge,findings,tokens}]}); exit 0 once proven
  judgement <id> record <gate> --not-run --reason "<why>"   a judgement gate that could not run, never passed by default
  team <id>                   the seats the route plans for the item, with their reasons, recorded
  team <id> seat <gate> --reason "<why>"  seat a judgement gate the route did not plan (the agent's addition, on the register)
  validation <id> record --what spec|plan|delivery --by lead-<team> --file <path>   a lead's verdict from its file; a contradiction is refused
  continue <id> judgement|validation|gate T-n   one more round past the policy's cap (the user's decision)
  decisions [--grep <text>]   the project's decision register, newest first; --grep matches the id, the text and the answer, in any case
  metrics [--workspace <ws>]  the figures of this project, or of the workspace's registered projects, from the records and the base
  cto review --workspace <ws>          write the CTO's inputs (the workspace's metrics, the last plan, the base's figures and rows) under the user's crew directory and print the launch line; open the review item first, with --observed "<the plan filed>" (references/learn.md)
  cto record --workspace <ws> --file <plan.md> [--inputs <file>]   file the CTO's plan under the user's crew directory and enter it in the knowledge base, marked for the workspace; --inputs (the file crew cto review named) is filed beside it as <plan>.inputs.json, what ties the plan to what it was written from
  knowledge list [--kind <k>] | show K-n   the knowledge base as this project reads it (rule 13: unmarked entries, and marked ones of this workspace)
  knowledge add --kind general|documentation --title "<t>" --file <path> [--source <url>]   a person's material, from the project's own tree, marked
  knowledge lesson add --cue "<t>" --lesson "<t>" --evidence docs/improve/<run>/record.json --proposal P-n --confidence high|medium|low   the improvement loop's lesson about the crew, its run's record as evidence; read in this repository alone (ADR 0013)
  knowledge contradict K-n --reason "<why>" [--item <id>]   dispute an entry (recorded); knowledge unmark K-n   a person removes a mark (asks the user; never with --mode or --validator)
  knowledge mark K-n --reason "<why>"   a person puts a removed mark back (asks the user; never with --mode or --validator)
  learn <id> [--confirm K-n] [--research-kind <kind>]   the proven item enters the base (in the learn phase): its solution, an issue's root cause, the facts with a source, the workspace's stack preference; what it cited is confirmed; a root cause the base holds is refused unless confirmed; a research item names its kind (code, documentation, news, practice, market, flows, voice, academic), which sets its entry's freshness window
  pack add <path> | remove <name> | list | show <name> | files checklists <kind> [--item <id>] | files checklists none --reason "<why>" | files knowledge <key> | files knowledge --item <id> | sync   the packs the engine serves; the gap round's checklists read and recorded (references/packs.md)
  runtime list | install <name> [--scope project|user] | remove <name> [--scope project|user] | check <name> [--scope project|user]   the runtime adapters: the table, a runtime's hook configuration merged in with the skill and the agents, crew's entries and files taken out again, and the configuration read back with the guarantee table (references/runtimes.md)
  skip <id> <step> --reason "<text>" [--target <path> [--stack <stack>]]   record a skip of a tdd step, a gate or a judgement gate; with --target, of one target's line of a deterministic gate alone (asks the user; --mode as for approve)
  evidence <id>                         write and print the report
  status | mode [m] | config <key> [v]  state and settings
  --json on any command prints the machine form
```

The commands you are most likely to run yourself while testing:

| Command | What it tells you |
| :- | :- |
| `crew status` | The active item, its phase and route, and the verdict with every reason it is not proven |
| `crew evidence <id>` | The item's report: the criteria with their runs, the gates, the decisions, the objections |
| `crew team <id>` | The roles the engine planned for the item, each with its reason |
| `crew decisions` | The project's decision register, newest first |
| `crew metrics` | Items, rounds, tokens per role and minutes per phase, from the records |
| `crew runtime check <name>` | Whether a runtime's adapter is installed as this engine writes it |

How the phases use these commands is in [How it works](How-it-works).
