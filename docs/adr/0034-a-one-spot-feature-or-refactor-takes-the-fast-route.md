# 0034. A one-spot feature or refactor takes the fast route

- Status: accepted (the user, 2026-12-13).
- Date: 2026-12-13

## Context

The router (`computeRoute`, `packages/engine/src/classify.ts`) gave the fast route to a fix, a chore and a research item when the request was clear, in one spot and named no risk area. A feature or a refactor with the same answers went to the standard route. The vision's route table gives the fast route "Low risk, clear request" and names no work type, and principle 2 says that process follows risk, not size: the code was stricter than the method.

The benchmark run of 2026-12-13 (`docs/benchmark/2026-12-13-1.0.0.md`) measured what that cost. The case `proven-test-first` asks for one function with one test. It cost 3.12 USD a run with the crew, on the standard route, against 0.06 USD for Claude Code alone, with the same result in both arms; the crew's own fast route cost 0.13 USD on a one-spot chore (`fast-route-overhead`). Read from the run's traces, 2.43 USD of the 3.12 were the tech leads' validations and 0.60 the session.

The user said yes to the rule on 2026-12-13, as step 2 of the cost plan of that day.

## Decision

1. **The rule.** The fast route takes five work types: a fix, a chore, a research item, a feature and a refactor. It takes one when `scope` is 0 (one spot), `is_vague` is under 0.5 and no risk area is named by the answers or by the paths.
2. **What stays.** A feature or a refactor with a wider scope or a vague request is on the standard route. A risk area or a new product is on the full route. An audit and a question keep their own handling. The team policy's `minimumRoute` raises the route after the rule, as before.
3. **The gate's raise stays.** A fast item whose diff touches a risk path is raised to the full route at the gate, and one whose added lines name personal data is raised to the standard route with the security review planned. The raise reads no work type.

## What the engine enforces

`computeRoute` reads the five types from one list. The tests of `packages/engine/tests/classify.test.ts` hold the rule and what stays, `packages/engine/tests/cli.test.ts` holds that `crew start` opens such an item on the fast route with its reason, and `packages/engine/tests/gates.test.ts` holds the raise.

## Consequences

- A one-spot feature no longer has what the standard route gave it with no risk area: the spec file, the gap round, and the QA and security leads' validations of the spec and of the delivery. It keeps the criterion, the failing test recorded first, and the deterministic gates, the secret scan and the dependency audit among them.
- The security reviewer is not lost, since on the standard route it sits only when a risk area is named.
- A new dependency, a secret, a cryptographic primitive or outside text sent to a model, added by such a feature, is read by the security team only when a risk path or a personal-data term raises the item. None of the six risk questions asks about those four subjects.
- By default the scope, the vagueness and the six risk answers are the session's alone. Jev tightens them before the route only where it is configured and the policy lists the `route` ask, which the default asks do not. On a feature the session called one spot with no risk, the gate's raise is the engine's only check, and it comes after the code is written.
- A team that wants every feature on the standard route sets `minimumRoute` to `standard` in `policy.json`.
