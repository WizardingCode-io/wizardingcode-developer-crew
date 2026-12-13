---
name: wizardingcode-agentic-improvement-loop
description: "The agentic-os team's rules for the loop after a feature ships as the crew's own files hold them: what the system learns entering use only with provenance, version and a person's approval, message content kept out of traces by default, and no fine-tuning without the user's decision."
disable-model-invocation: true
---

# Improvement loop

## When

Before traces, an eval suite or anything the system learns is added to a product or changed, and before such a change is judged. What the system learns enters use only with provenance, version and a person's approval, and no agent rewrites its own instructions without them. The crew's files hold no rule of their own on how error analysis is done. The entry is `wizardingcode-agentic`.

## The crew's rules

The third cell is a quotation of the file named: a command inside it is no step of this skill, and is run only where and when that file says.

| Rule | File | The file's words |
| :- | :- | :- |
| What the system learns enters use with provenance, version and a person's approval, and no agent rewrites its own instructions without that. | `plugins/core/teams/agentic-os.md` | What the system learns enters use with provenance, version and a person's approval, and no agent rewrites its own instructions without that. |
| Among what the team runs: OpenTelemetry with the GenAI conventions' version pinned and message content out of traces by default. | `plugins/core/teams/agentic-os.md` | OpenTelemetry with the GenAI conventions' version pinned and message content out of traces by default |
| Fine-tuning is out, save the user's decision on a concrete case. | `plugins/core/teams/agentic-os.md` | Fine-tuning is out, save the user's decision on a concrete case. |
| A prompt is versioned with the eval that pins it, and the eval is rerun after every change. | `packs/agentic-os/checklists/prompt.md` | The prompt versioned with the eval that pins it, and the eval rerun after every change. |
| There is an eval per behaviour, each case run several times and compared with and without the change. | `packs/agentic-os/knowledge/agentic.md` | An eval per behaviour, each case run several times and compared with and without the change |
| The rule holds for the product and for the crew's own agent in a client's project: a change to an instruction file is proposed as a diff and enters only on the person's approval. | `docs/adr/0030-a-learned-item-enters-use-with-its-record-and-a-persons-approval.md` | Rule 11 binds the product the team builds and the crew's own agent while it works in a client's project: the agent proposes a change to an instruction file as a diff, and the change enters only on the person's approval. |
| A learned item enters use only with its entry in a file of the client's repository: where it came from, its version, the commit that brought it in, and who approved it and when; the entry holds no secret's value and no person's data beyond the approver's name, and points to its source without copying it. | `docs/adr/0030-a-learned-item-enters-use-with-its-record-and-a-persons-approval.md` | A learned item has an entry in a file of the client's repository that says where it came from, its version, which is the commit that brought it in, and who approved it and when; nothing the system learned enters use without its entry. The entry holds no secret's value and no person's data beyond the name of who approved, and points to its source without copying it. |
| The approval is a person's always; a judge's ruling may inform it and is never the approval. | `docs/adr/0030-a-learned-item-enters-use-with-its-record-and-a-persons-approval.md` | The approval is always a person's: a judge's ruling may inform it and is never the approval. |
| The product's agents cannot write their own instruction files, by a permission rule and never by a line of a prompt; where the platform has no such rule, the session says so to the person before the design is accepted. | `docs/adr/0030-a-learned-item-enters-use-with-its-record-and-a-persons-approval.md` | In the product, the instruction files stand outside what its agents may write, by a permission rule and never by a line of a prompt. Where the product's platform has no such rule, the session says so to the person before the design is accepted. |

## Where the subjects are read

- Learning and improvement: `sources.md`, the section of that name.

## What this skill does not hold

- No rule here comes from a page: the research for the definition read the content of some pages and only the answer of others.
- The addresses in sources.md are provenance: they are never opened by the session.
- A session that needs more than the crew's rule says so in its report and leaves the reading to the item that reads the pages.
