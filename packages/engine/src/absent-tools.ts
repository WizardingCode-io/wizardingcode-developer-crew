// Item 2026-12-01-006: a gate does not pass because its tool is absent (the security definition,
// docs/specs/2026-11-15-security-team-design.md:123, and ETL's, line 231; the user's decision of
// 2026-12-01). In the e2e gate axe always counts; a DevTools or Lighthouse step counts where the
// profile configures it by the steps' own run rule (a confirmed, non-empty command), and is named
// otherwise. The check stands down when the e2e command itself failed: its reason is the run's.

import type { GateCommand, Profile, UiArtifact } from "./types.ts";

/** A step of the e2e run as the gate reads it: its status and, when not captured, why. */
export interface StepState {
  status: string;
  reason?: string | null;
}

/** Configured as the steps run it (devtools.ts and lighthouse.ts): confirmed, with a command. */
const configured = (command: GateCommand | undefined): boolean =>
  command !== undefined && command.source === "confirmed" && command.command.trim() !== "";

/** The e2e gate's offence when a tool it needs did not run, and the lines naming a tool it was not given. */
export function absentToolCheck(
  profile: Profile,
  ui: Pick<UiArtifact, "axe" | "axeMissing"> | null,
  audit: StepState | null,
  performance: (StepState & { pages?: { reason?: string | null }[] }) | null,
  e2ePassed: boolean,
): { offence: string | null; lines: string[] } {
  const offences: string[] = [];
  const lines: string[] = [];
  if (ui?.axe === "not captured") {
    // A partial run names its first missing capture (item 2026-12-02-001).
    const first = ui.axeMissing?.[0]?.replace(":", "-");
    offences.push(
      `axe: not captured${first ? ` on ${first}` : ""}; the e2e gate's accessibility check did not run`,
    );
  }
  // A whole step not captured is the tool that did not run; a page of a captured step is the
  // step's own advisory.
  if (configured(profile.browser?.devtools)) {
    if (audit?.status === "not captured")
      offences.push(`devtools: configured but not captured (${audit.reason ?? "no reason given"})`);
  } else lines.push("devtools: not configured, not part of this gate");
  if (configured(profile.browser?.lighthouse)) {
    if (performance?.status === "not captured")
      offences.push(
        `lighthouse: configured but not captured (${performance.reason ?? "no reason given"})`,
      );
  } else lines.push("lighthouse: not configured, not part of this gate");
  return { offence: e2ePassed ? (offences[0] ?? null) : null, lines };
}

/** The secrets gate's line when gitleaks did not finish a scan: the built-in scan decides alone. */
export const GITLEAKS_ABSENT =
  "gitleaks: did not finish a scan (not on PATH, no stdin command, or it failed); the built-in scan decides";
