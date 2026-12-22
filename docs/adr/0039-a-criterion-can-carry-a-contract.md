# 0039. A criterion can carry a contract

- Status: accepted (the user's decisions D-1 to D-3 of 2026-12-22, item 2026-12-22-001).
- Date: 2026-12-22

## Context

A criterion is one sentence, and its proof is a test the agent wrote, seen failing and then passing. Nothing in the engine asks whether that test would notice the code being wrong, so a weak test is found by a reviewer, one case a round. Item 2026-12-18-001 took six observations and nine criteria added after the last approval of its spec.

## Decision

1. A `behavior` criterion can say what it requires, what it ensures and what never happens. In the code these are its `terms`: `contract` already names a contract of another project's mail.
2. A person approves the contracts, `crew approve <id> contracts`, with a hash of each one's id, text and terms. No mode and no rule stands in for the person. The red waits for it, and a set that changed since, emptied included, is asked again.
3. The test tries generated inputs, or examples with a reason on record. Either names its failing input as `<item number> AC-n counterexample: <input>`, on a line of its own.
4. `crew contract <id> break` changes the item's source lines one spot at a time in a copy of the checkout, at most 10 spots, the same ones on every run, and records which the test noticed. A failure counts as a catch only when it names its input: a first build told a test's failure from a compiler's by the words of the error, and the review found four ways to fool it. The item's number and the criterion's id are in the line because one command can run several tests, and `AC-n` starts again in every item: another test's catch says nothing of this one. A survivor stops the proof until the test catches it or a reason is on record (D-3). A run that cannot judge is `not-run` and proves nothing.
5. A contract is optional (D-2). An item with none reads as in 1.0.6.

## Alternatives rejected

- Changing the code in place and putting it back: a killed run would leave broken code in the person's checkout.
- A mutation tool per language (Stryker, Infection): a dependency for each project, where the engine has none.

## Consequences

- The changes are read from the text of the line, not from a syntax tree, so the engine needs no parser per language. A failure that names no input is recorded `unnamed` and counts for nothing. A string over several lines can be read as code; the change then survives and is explained.
- A changed file that is a link is not broken, since a write through it could land in the person's checkout.
- A person's skip of a criterion's test-first record lets its break run go too: there is no test to try. The approval is still asked.
- The reason for a survivor is the agent's word. It holds for the text of the file it was given on, so an edit of that file asks for it again. The report shows it and the test-quality reviewer reads it.
- The scope of a break run is the agent's choice too, and the report shows it.
- A break run is tied to the whole tree, as the gates are, so any later edit asks for it again. What a later edit makes stale is the next item's subject (D-1).
- A test that reads the checkout by a full path, or keeps state outside the checkout, is not isolated by the copy. A command that names the checkout's path is refused as `not-run`.
- A contract is not handed to an implementer in another checkout: the child numbers its own criteria, and the approval and the break run would not come back with the merge.
- Nobody present means no approval, so a journey writes plain criteria.
