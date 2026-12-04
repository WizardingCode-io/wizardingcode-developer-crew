// Item 2026-12-03-008: the user's decisions of 2026-12-03 on how "the right decision, repeated" is
// carried in a client project (inventory item 34), recorded as ADR 0029 and given to a session by
// five rows of the agentic-os team's skill of routing and measurement.

import { expect, test } from "bun:test";
import { repoFile, run, skillFile, tableRows, under } from "./team-skills-kit.ts";

const ITEM = "2026-12-03-008";
const ADR = "docs/adr/0029-the-right-decision-repeated-in-a-client-project.md";
const SKILL = "wizardingcode-agentic-routing-measurement";
/** The ADR's five sentences, in its order: what the skill's rows quote. */
const SENTENCES = [
  "The project's person supplies or approves each case. The team may draft a case from a real failure the project already recorded, and no case counts until the person approved it.",
  "The set of tools and flows is closed by the project's person, on the team's proposal, before the first run.",
  "Each case is run five times and counts as right only if it is right all five times.",
  "Where a model is the judge, the person labels a sample of at least 20 cases, and the judge's grades count only where it agrees with the person on 90% or more of the sample; below that the grades are said as not calibrated.",
  "No figure is fixed: the session says the estimate before every run, runs only on the person's yes for that run, and sets the runner's own cap to the figure said; with no person present no run starts.",
];
/** The first cells of the five rows, in the same order. */
const FIRST_CELLS = [
  "A case enters a client's eval only once the project's person supplied or approved it; the team may draft one from a failure the project recorded.",
  "The project's person closes the set of tools and flows before the first run, on the team's proposal.",
  "A case is run five times and is right only if right all five.",
  "A model judge's grades count only once it agrees with the person on 90% or more of a sample of at least 20 cases the person labelled; below that they are said as not calibrated.",
  "No cost figure is fixed: the estimate is said before every run, the run waits for the person's yes, the runner's cap is set to the figure said, and with no person present no run starts.",
];
const PHRASES = [
  "accepted (the user, 2026-12-03)",
  "docs/specs/2026-11-16-agentic-os-team-design.md",
  "the user chose five over the three",
  "the session took this point under the crew's rule",
  "the user confirmed it on 2026-12-03",
  "no hook enforces",
  "adr 0026",
  "actingcommands",
  "a reminder and no security boundary",
  "held by the session, not by the hook",
  "no validator's answer is that yes",
  "on the cost alone",
  "never against the client's real data",
  "written only in the client's repository",
  "no secret's value is copied into it",
  "about five times one pass",
  "no cap of its own",
  "keeps three runs",
  "with no person present no eval of a client runs",
  "the definition's text is not edited",
];
/** The seven rows the skill held before the item, as its file gave them. */
const STANDING = [
  "| The form is the simplest that does the work: a function, a single call, a workflow, an agent or several agents. | `plugins/core/teams/agentic-os.md` | A function, a single call, a workflow, an agent, several agents: the simplest that does the work. |",
  "| What is measured, per project: the client's real cases and a closed set of tools and flows, the right tool or flow chosen in more than 90% of the cases, each case run several times and counted right only if right every time, and the task's final outcome measured apart. | `plugins/core/teams/agentic-os.md` | per project, a set of the client's real cases and a closed set of tools and flows; the assistant chooses the right tool or flow in more than 90% of the cases; each case is run several times and counted right only if right every time; the task's final outcome is measured apart |",
  "| The eval runner keeps its suite in files in the client's repository, what the project has coming first; each case is run several times, with a cost bound said first. | `plugins/core/teams/agentic-os.md` | An eval runner with the suite in files in the client's repository, what the project has first; each case run several times, with a cost bound said first. |",
  "| The team never runs a command with `--remote` nor calls `share_evaluation`, so nothing of the client leaves for Promptfoo's service; red team runs stay the security team's. | `plugins/core/teams/agentic-os.md` | The team never runs a command with `--remote` nor calls `share_evaluation`: nothing of the client leaves for Promptfoo's service. Red team runs stay the security team's. |",
  "| One run of a non-deterministic agent tells little, and what the agent produced is graded, not the path it took. | `packs/agentic-os/knowledge/agentic.md` | One run of a non-deterministic agent tells little: a plugin eval runs each case three times by default, and the runs are repeated with no plugin loaded so that the difference between the two scores is what the plugin contributed. What the agent produced is graded, not the path it took. |",
  "| Success criteria are defined before the work, evaluations automated where possible, and volume preferred over hand-made quality. | `packs/agentic-os/knowledge/agentic.md` | Success criteria defined before the work, evaluations automated where possible, volume preferred over hand-made quality. |",
  "| An agent has an eval with a with-and-without comparison, each case run more than once, before it ships. | `packs/agentic-os/checklists/agent.md` | An eval with a with-and-without comparison, each case run more than once, before it ships. |",
];

test(`${ITEM} AC-1: ADR 0029 holds the five sentences as written and says what the engine enforces and what follows`, () => {
  const text = run(repoFile(ADR));
  for (const sentence of SENTENCES) expect(text, sentence).toContain(sentence);
  const folded = text.toLowerCase();
  for (const phrase of PHRASES) expect(folded, phrase).toContain(phrase);
  expect(folded).not.toContain("the user may replace it");
});

test(`${ITEM} AC-2: the skill's last five rows quote the ADR's five sentences in its order under the five first cells, after the seven rows it held`, () => {
  const rules = under(skillFile(SKILL), "## The crew's rules");
  const lines = rules.filter((line) => line.startsWith("| "));
  expect(lines.slice(2, 9)).toEqual(STANDING);
  const { rows } = tableRows(rules);
  expect(rows).toHaveLength(12);
  expect(rows.slice(7)).toEqual(
    SENTENCES.map((sentence, at) => [FIRST_CELLS[at] ?? "", `\`${ADR}\``, sentence]),
  );
});
