// Item 2026-12-01-002: a research run's claims ledger and coverage table (the researchers' definition,
// docs/specs/2026-11-15-researchers-team-design.md, "The result"). Built from the researcher's facts
// and their verification, which the engine wrote; the claim, the source, the quote and a declared why
// come from conclave/researcher.md, outside pages' words among them, and each goes through `cell`,
// so no text can end a cell or add a row: the state column is the engine's alone.

import { parseFacts } from "./research.ts";
import type { VerificationFile } from "./research-answer.ts";

export interface LedgerCounts {
  claims: number;
  verified: number;
  notVerified: number;
  disputed: number;
  checked: number;
  unavailable: number;
  thin: number;
  notRelevant: number;
}

type Declared = "thin" | "not relevant";

/** A text as one cell of a Markdown table: the backslash, the pipe and the backquote escaped, `<` as an entity, every line break a space. */
export function cell(text: string): string {
  return text
    .replace(/\r\n|\r|\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/`/g, "\\`")
    .replace(/</g, "&lt;");
}

const COVERAGE = /^##\s+Coverage\s*$/;
const DECLARED = /^-\s+(.+?)\s+·\s+(.+?)\s+·\s+(.+?)\s*$/;

/** The optional `## Coverage` section's lines: each source with its declared state and why, and the lines whose state is neither. */
function declaredCoverage(text: string): {
  declared: { source: string; state: Declared; why: string }[];
  faults: string[];
} {
  const declared: { source: string; state: Declared; why: string }[] = [];
  const faults: string[] = [];
  const lines = text.split("\n");
  const start = lines.findIndex((l) => COVERAGE.test(l.trim()));
  if (start === -1) return { declared, faults };
  for (let i = start + 1; i < lines.length; i++) {
    const raw = (lines[i] ?? "").trim();
    if (/^##\s/.test(raw)) break;
    const m = DECLARED.exec(raw);
    if (!m?.[1] || !m[2] || !m[3]) continue;
    if (m[2] !== "thin" && m[2] !== "not relevant") {
      faults.push(`## Coverage line ${i + 1}: the state is neither thin nor not relevant`);
      continue;
    }
    declared.push({ source: m[1], state: m[2], why: m[3] });
  }
  return { declared, faults };
}

/** The faults of the researcher's `## Coverage` section, which the check names. */
export function coverageFaults(researcherText: string): string[] {
  return declaredCoverage(researcherText).faults;
}

/** A source's host where it is a URL, `-` otherwise. */
function hostOf(source: string): string {
  try {
    return /^https?:\/\//i.test(source) ? new URL(source).host : "-";
  } catch {
    return "-";
  }
}

/** A fetch refusal, told from a quote the source does not hold by verify's own wording. */
const notInSource = (reason: string | undefined) =>
  reason === undefined || reason.startsWith("the quote is not in ");

/** The ledger's text and its counts, or null with no verification of the facts. */
export function ledgerText(
  id: string,
  researcherText: string,
  verification: VerificationFile | null,
): { text: string; counts: LedgerCounts } | null {
  if (!verification) return null;
  const facts = parseFacts(researcherText);
  const statuses = new Map(
    (verification.facts ?? []).map((f) => [
      f.id,
      f as { id: string; status?: string; reason?: string },
    ]),
  );
  const accessed = (verification.at ?? "").slice(0, 10) || "unknown";
  const counts: LedgerCounts = {
    claims: facts.length,
    verified: 0,
    notVerified: 0,
    disputed: 0,
    checked: 0,
    unavailable: 0,
    thin: 0,
    notRelevant: 0,
  };
  const claimRows = facts.map((f) => {
    const status = statuses.get(f.id)?.status;
    const state =
      status === "verified" ? "verified" : status === "disputed" ? "disputed" : "not verified";
    if (state === "verified") counts.verified++;
    else if (state === "disputed") counts.disputed++;
    else counts.notVerified++;
    return `| ${f.id} | ${cell(f.claim)} | ${cell(f.source)} | ${cell(hostOf(f.source))} | ${accessed} | ${cell(f.quote)} | ${state} |`;
  });
  const { declared } = declaredCoverage(researcherText);
  const sources = [...new Set(facts.map((f) => f.source))];
  const coverageRows = sources.map((source) => {
    const refused = facts
      .filter((f) => f.source === source)
      .map((f) => statuses.get(f.id))
      .find((s) => s?.status === "not-found" && !notInSource(s.reason));
    if (refused) {
      counts.unavailable++;
      return `| ${cell(source)} | unavailable (${cell(refused.reason ?? "")}) |`;
    }
    const said = declared.find((d) => d.source === source);
    if (said) {
      if (said.state === "thin") counts.thin++;
      else counts.notRelevant++;
      return `| ${cell(source)} | ${said.state}: ${cell(said.why)} |`;
    }
    counts.checked++;
    return `| ${cell(source)} | checked |`;
  });
  for (const said of declared) {
    if (sources.includes(said.source)) continue;
    if (said.state === "thin") counts.thin++;
    else counts.notRelevant++;
    coverageRows.push(`| ${cell(said.source)} | ${said.state}: ${cell(said.why)} |`);
  }
  const text = [
    `# Research ledger: ${id}`,
    "",
    `Written by crew research check from conclave/researcher.md and conclave/researcher.verification.json (verified ${accessed}).`,
    "",
    "## Claims",
    "",
    "| Id | Claim | Source | Host | Accessed | Quote | State |",
    "| :- | :- | :- | :- | :- | :- | :- |",
    ...claimRows,
    "",
    "## Coverage",
    "",
    "| Source | State |",
    "| :- | :- |",
    ...coverageRows,
    "",
  ].join("\n");
  return { text, counts };
}

/** The status line of a ledger's counts. */
export function ledgerLine(c: LedgerCounts): string {
  return `  ledger: ${c.claims} claims (${c.verified} verified, ${c.notVerified} not verified, ${c.disputed} disputed); coverage: ${c.checked} checked, ${c.unavailable} unavailable, ${c.thin} thin, ${c.notRelevant} not relevant`;
}
