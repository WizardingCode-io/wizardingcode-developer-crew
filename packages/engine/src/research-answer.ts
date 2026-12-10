/**
 * The research item (item 2026-11-29-001, the researchers' definition, section 8, first bullet): a
 * question answered from sources, with no code change. `answer.md` holds the question, the answer
 * (every claim marked with a fact line of `conclave/researcher.md` or a listed entry of the base)
 * and what is not known; the engine checks its shape, its marks and the verification of each cited
 * documentation fact, and the judge rules its substance as verifier. Nobody signs it (D-1).
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { type MapInput, mapFaults, readMap } from "./evidence-map.ts";
import { readJson, readText, sha256 } from "./fs.ts";
import { type CrewPaths, workDir } from "./paths.ts";
import { factIdsByLine, parseFacts } from "./research.ts";
import { factLines } from "./strategy.ts";
import type { Evidence, JudgementRecord, ResearchDepth, RoleRecord, WorkItem } from "./types.ts";
import { fileHash } from "./validation.ts";

export const ANSWER_SECTIONS = ["Question", "Answer", "What is not known"] as const;
export type AnswerSection = (typeof ANSWER_SECTIONS)[number];

export const RESEARCH_FIRST =
  "conclave/researcher.md: the researcher's pass comes before the answer (references/research.md)";
export const ANSWER_FIRST = "answer.md in the work folder (references/research.md)";
export const NOT_FILED =
  "conclave/researcher.md is not the researcher's filed answer: launch the researcher, and the hook files its answer";

const MARK = /\[R(\d+)\]/g;
const KNOWLEDGE_MARK = /\[K:([^\]]+)\]/g;

/** What Jev was for one fact of a verification: the research check reads this, never the reason's words. */
export type FactJev = "not-configured" | "not-asked" | "unavailable" | "answered";

/**
 * Jev's state for a fact whose quote was found: not configured, not asked by the policy, or asked;
 * asked, it answered when the run reached it and gave this fact a mark, else it was unavailable for
 * this fact alone (down for the run, or no answer for this one).
 */
export function factJev(
  configured: boolean,
  asked: boolean,
  runUnavailable: string | null,
  marked: boolean,
): FactJev {
  if (!configured) return "not-configured";
  if (!asked) return "not-asked";
  return !runUnavailable && marked ? "answered" : "unavailable";
}

/** What `crew research verify` wrote, as the check reads it: the hash of the file it read and each fact's status and Jev's state. */
export interface VerificationFile {
  at?: string;
  hash?: string;
  facts?: { id: string; source?: string; status?: string; jev?: string }[];
}

export interface ParsedAnswer {
  /** The sections present, with their lines. */
  sections: Partial<Record<AnswerSection, string[]>>;
}

/** The sections of `answer.md` by their `## ` headings, each with its lines (blank lines dropped). */
export function parseAnswer(text: string): ParsedAnswer {
  const sections: Partial<Record<AnswerSection, string[]>> = {};
  let current: AnswerSection | null = null;
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const heading = /^## (.+)$/.exec(line);
    if (heading) {
      const name = (heading[1] ?? "").trim();
      current = (ANSWER_SECTIONS as readonly string[]).includes(name)
        ? (name as AnswerSection)
        : null;
      if (current && !sections[current]) sections[current] = [];
      continue;
    }
    if (current && line.trim() !== "") sections[current]?.push(line);
  }
  return { sections };
}

/** The bullets of a section, without their `- `. */
export function bulletsOf(parsed: ParsedAnswer, section: AnswerSection): string[] {
  return (parsed.sections[section] ?? [])
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2).trim());
}

/** The question as written, its lines joined. */
export function questionOf(parsed: ParsedAnswer): string {
  return (parsed.sections.Question ?? []).map((l) => l.trim()).join(" ");
}

/** The hash a research check and its ruling are stamped with: both files, so an edit to either makes them stale. */
export function researchHash(
  answerText: string,
  researcherText: string,
  mapText: string | null = null,
): string {
  // With no map the hash of the two files as before, so earlier rulings stay current; with one,
  // each part prefixed by its length, so no bytes can move from one file to the next (item 2026-12-01-003).
  if (mapText === null) return sha256(`${answerText}\n---\n${researcherText}`);
  return sha256([answerText, researcherText, mapText].map((t) => `${t.length}:${t}`).join("\n"));
}

/**
 * The evidence map's faults for a check (item 2026-12-01-003): asked on the normal and deep depths,
 * validated wherever one is given; and its text for the hash, null where there is none.
 */
export function mapState(
  id: string,
  map: MapInput,
  researcherText: string,
  depth: ResearchDepth | null,
): { faults: string[]; text: string | null } {
  if (map === null)
    return {
      faults:
        depth === "normal" || depth === "deep"
          ? [`no evidence map: write .crew/work/${id}/evidence-map.json (references/research.md)`]
          : [],
      text: null,
    };
  if ("fault" in map) return { faults: [map.fault], text: null };
  return {
    faults: mapFaults(
      map.text,
      parseFacts(researcherText).map((f) => f.id),
    ),
    text: map.text,
  };
}

/** Why `conclave/researcher.md` is not the researcher's filed answer, null when a role record filed this content. */
export function filedRefusal(researcherText: string, roles: readonly RoleRecord[]): string | null {
  const hash = fileHash(researcherText);
  const filed = roles.some(
    (r) => r.agent === "researcher" && r.file === "conclave/researcher.md" && r.fileHash === hash,
  );
  return filed ? null : NOT_FILED;
}

/** The faults of an answer against the research and its verification as they stand: none for a sound one. */
export function checkAnswer(
  id: string,
  answerText: string,
  researcherText: string,
  verification: VerificationFile | null,
  listed: readonly string[] = [],
): string[] {
  const faults: string[] = [];
  const parsed = parseAnswer(answerText);
  if (!questionOf(parsed)) faults.push('a "Question" section with content');
  const answer = bulletsOf(parsed, "Answer");
  if (!answer.length) faults.push('an "Answer" section with content');
  if (!bulletsOf(parsed, "What is not known").length)
    faults.push('a "What is not known" section with content (- none when nothing is unknown)');
  const facts = factLines(researcherText);
  const documented = factIdsByLine(researcherText);
  const current = verification?.hash === sha256(researcherText) ? verification : null;
  const statuses = new Map((current?.facts ?? []).map((f) => [f.id, f]));
  for (const bullet of answer) {
    const knowledge = [...bullet.matchAll(KNOWLEDGE_MARK)];
    const marks = [...bullet.matchAll(MARK)].map((m) => Number(m[1]));
    if (!marks.length && !knowledge.length) {
      faults.push(
        `no mark on "${bullet.slice(0, 60)}" in Answer: every claim ends with [R<n>] naming a fact line of conclave/researcher.md, or [K:<id>] naming an entry knowledge.md lists`,
      );
      continue;
    }
    for (const n of marks) {
      if (!facts.has(n)) {
        faults.push(`[R${n}] in Answer is not a fact line of conclave/researcher.md`);
        continue;
      }
      const fault = verificationFault(id, n, documented, researcherText, current, statuses);
      if (fault) faults.push(fault);
    }
    // A knowledge mark counts when the engine listed the entry for this item (rule 13).
    for (const [k, entry] of knowledge)
      if (!listed.includes(entry ?? ""))
        faults.push(
          `${k} in Answer: ${entry} is not listed in knowledge.md (not in the base, or marked for another workspace: rule 13)`,
        );
  }
  return faults;
}

/** The fault of a mark on a documentation fact as the verification left it; null for a code fact or a sound one. */
function verificationFault(
  id: string,
  n: number,
  documented: ReadonlyMap<number, string>,
  researcherText: string,
  current: VerificationFile | null,
  statuses: ReadonlyMap<string, { status?: string; jev?: string }>,
): string | null {
  const factId = documented.get(n);
  if (!factId) {
    // A fact line outside the documentation section is the code's: the judge reads the code.
    if (!underDocumentation(researcherText, n)) return null;
    return `[R${n}] in Answer: the line is not a fact crew research verify reads (- <URL or document> · "<quote>" · <meaning>)`;
  }
  const fact = current ? statuses.get(factId) : undefined;
  if (!fact)
    return `[R${n}] in Answer: no verification of conclave/researcher.md as it is (crew research ${id} verify)`;
  if (fact.status === "not-found")
    return `[R${n}] in Answer: the quote was not found in its source (not-found)`;
  if (fact.status === "disputed")
    return `[R${n}] in Answer: jev disputed the source's support for the claim (disputed)`;
  if (
    fact.status === "unverified" &&
    !["not-configured", "not-asked", "answered"].includes(fact.jev ?? "")
  )
    return `[R${n}] in Answer: unverified with jev unavailable or not recorded (crew research ${id} verify again)`;
  // A fact a person read by hand counts as a verified one (item 2026-12-02-007).
  if (!["verified", "unverified", "read-by-hand"].includes(fact.status ?? ""))
    return `[R${n}] in Answer: no verification of conclave/researcher.md as it is (crew research ${id} verify)`;
  return null;
}

/** Whether line `n` (1-based) sits under a `## What the documentation says` heading. */
function underDocumentation(text: string, n: number): boolean {
  const lines = text.split("\n");
  for (let i = n - 2; i >= 0; i--) {
    const heading = /^## (.+)$/.exec((lines[i] ?? "").trimEnd());
    if (heading) return (heading[1] ?? "").trim() === "What the documentation says";
  }
  return false;
}

/** The claims an answer marks, for the check's line. */
export function claimsOf(answerText: string): number {
  return bulletsOf(parseAnswer(answerText), "Answer").length;
}

/** What the verdict, the guard and the status read of a research item as it stands. */
export interface ResearchState {
  /** The refusal or the faults of the check run on the files as they are; empty when it passes. */
  faults: string[];
  /** The hash of the two files as they are, null when one is missing. */
  hash: string | null;
  /** The hash the last check recorded, null without one. */
  checked: string | null;
  ruling: {
    verdict: JudgementRecord["verdict"];
    stale: boolean;
    findings: number;
    verifier?: JudgementRecord["verifier"];
  } | null;
}

export function researchState(
  id: string,
  answerText: string | null,
  researcherText: string | null,
  verification: VerificationFile | null,
  evidence: Pick<Evidence, "judgement" | "roles"> | null,
  listed: readonly string[],
  checked: string | null,
  map: MapInput = null,
  depth: ResearchDepth | null = null,
): ResearchState {
  const faults: string[] = [];
  let hash: string | null = null;
  let mapText: string | null = null;
  if (researcherText === null) faults.push(RESEARCH_FIRST);
  else {
    const notFiled = filedRefusal(researcherText, evidence?.roles ?? []);
    if (notFiled) faults.push(notFiled);
    else if (answerText === null) faults.push(ANSWER_FIRST);
    else {
      faults.push(...checkAnswer(id, answerText, researcherText, verification, listed));
      const m = mapState(id, map, researcherText, depth);
      faults.push(...m.faults);
      mapText = m.text;
    }
  }
  if (answerText !== null && researcherText !== null)
    hash = researchHash(answerText, researcherText, mapText);
  return { faults, hash, checked, ruling: rulingOf(evidence, hash) };
}

/** The research ruling on record, stale when it was not given at `hash`. */
export function rulingOf(
  evidence: Pick<Evidence, "judgement"> | null,
  hash: string | null,
): ResearchState["ruling"] {
  const record = evidence?.judgement?.find((j) => j.gate === "research") ?? null;
  return record
    ? {
        verdict: record.verdict,
        stale: hash === null || record.fingerprint !== hash,
        findings: record.findings.length,
        ...(record.verifier ? { verifier: record.verifier } : {}),
      }
    : null;
}

/**
 * Who filed a research ruling, and whether it came from a judge launched afresh (item 2026-12-01-001,
 * the researchers' definition's separate verifier). The filing is the item's latest judge record of
 * `review/ruling.json` at the ruling's hash; every filing appends a record, a resumed agent's too, so
 * an agent's other answers on the item are records with its id. Another item's records are read as
 * they are: a planted one can only make a ruling not fresh. Not proof of who filed (finding 213).
 */
export function researchVerifier(
  paths: CrewPaths,
  workId: string,
  roles: readonly RoleRecord[],
  rulingText: string,
): NonNullable<JudgementRecord["verifier"]> {
  const hash = fileHash(rulingText);
  const filing = roles
    .filter((r) => r.agent === "judge" && r.file === "review/ruling.json" && r.fileHash === hash)
    .sort((a, b) => a.at.localeCompare(b.at))
    .at(-1);
  if (!filing || filing.filedBy === "session")
    return { agentId: null, fresh: false, reason: "not filed by the hook" };
  const agentId = filing.agentId ?? null;
  if (agentId === null) return { agentId, fresh: false, reason: "no agent id on the filing" };
  const other = roles.find((r) => r !== filing && r.agentId === agentId);
  if (other)
    return {
      agentId,
      fresh: false,
      reason: `the agent answered another role of this item (${other.file ?? other.agent})`,
    };
  const workRoot = join(paths.crewDir, "work");
  let items: string[] = [];
  try {
    items = readdirSync(workRoot).sort();
  } catch {
    items = [];
  }
  for (const item of items) {
    if (item === workId) continue;
    const evidence = readJson<{ roles?: unknown }>(join(workRoot, item, "evidence.json"));
    const records = Array.isArray(evidence?.roles) ? evidence.roles : [];
    if (records.some((r) => (r as { agentId?: unknown } | null)?.agentId === agentId))
      return { agentId, fresh: false, reason: `the agent answered item ${item}` };
  }
  return { agentId, fresh: true };
}

/** The reason a ruling does not let a normal or deep run leave research: not from a fresh verifier; null on a quick run, with no plan, or a fresh one. */
export function verifierFault(
  ruling: ResearchState["ruling"],
  depth: ResearchDepth | null,
): string | null {
  if (depth !== "normal" && depth !== "deep") return null;
  if (!ruling || ruling.verdict !== "proven" || ruling.stale || ruling.verifier?.fresh) return null;
  return `the research ruling is not from a fresh verifier (${ruling.verifier ? ruling.verifier.reason : "no verifier recorded: the ruling was recorded before the engine read who filed it"})`;
}

/** A research item's records read from its work folder, against the evidence given. */
export function readResearchState(
  paths: CrewPaths,
  work: WorkItem,
  evidence: Pick<Evidence, "judgement" | "roles"> | null,
): ResearchState {
  const dir = workDir(paths, work.id);
  const inputs = readJson<{ hash?: string }>(join(dir, "review", "research", "inputs.json"));
  return researchState(
    work.id,
    readText(join(dir, "answer.md")),
    readText(join(dir, "conclave", "researcher.md")),
    readJson<VerificationFile>(join(dir, "conclave", "researcher.verification.json")),
    evidence,
    work.knowledge?.listed ?? [],
    typeof inputs?.hash === "string" ? inputs.hash : null,
    readMap(join(dir, "evidence-map.json")),
    work.researchPlan?.depth ?? null,
  );
}

/** The reasons a research item is not proven, from its state, the watched files changed and not committed, and whether there is git. */
export function researchUnproven(
  id: string,
  state: ResearchState,
  changed: readonly string[],
  git: boolean,
  depth: ResearchDepth | null = null,
): string[] {
  const unproven = state.faults.map((f) => `research check: ${f}`);
  const fault = verifierFault(state.ruling, depth);
  if (fault) unproven.push(fault);
  if (!state.ruling)
    unproven.push(
      `research ruling not recorded (launch the judge as verifier of the research, then crew judgement ${id} record)`,
    );
  else if (state.ruling.stale)
    unproven.push(
      "the research ruling is stale: answer.md or conclave/researcher.md changed after it",
    );
  else if (state.ruling.verdict !== "proven") unproven.push("the research ruling is not proven");
  if (!git)
    unproven.push(
      "no base commit: a research item is proven against git's record of the code (no git repository)",
    );
  else if (changed.length)
    unproven.push(
      `a research item changes no code: ${changed.join(", ")} changed and not committed`,
    );
  return unproven;
}

/** What blocks leaving the research phase: a check not passed on the files as they are, no proven ruling at their hash. */
export function researchGuard(
  id: string,
  state: ResearchState,
  depth: ResearchDepth | null = null,
): string[] {
  const missing: string[] = [];
  if (state.faults.length || state.hash === null || state.checked !== state.hash)
    missing.push(
      `research check not passed on the files as they are (crew research ${id} check)${state.faults.length ? `: ${state.faults.join("; ")}` : ""}`,
    );
  if (!state.ruling || state.ruling.stale || state.ruling.verdict !== "proven")
    missing.push(
      `no proven research ruling at the files' hash (crew research ${id} check, the judge as verifier of the research, crew judgement ${id} record --ruling <file>)`,
    );
  const fault = verifierFault(state.ruling, depth);
  if (fault)
    missing.push(
      `${fault}: launch a new judge as the independent verifier of the research, never resume one, then crew judgement ${id} record`,
    );
  return missing;
}
