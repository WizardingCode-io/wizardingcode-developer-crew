import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { WORK_ID } from "../analysis.ts";
import { isNewSite, readSurface } from "../design.ts";
import { isReadingOf } from "../design-readers.ts";
import { loadEvidence, saveEvidence } from "../evidence.ts";
import { errorText, nowIso, readText, readTextQuietly, writeText } from "../fs.ts";
import { sleep, withLock } from "../lock.ts";
import { loadItemMail, reply } from "../mail.ts";
import { mailStatus } from "../mail-status.ts";
import { CLARIFICATIONS_HEADING, PLAIN_READING, READING_FILE, workDir } from "../paths.ts";
import { openRoundNumber } from "../persistent.ts";
import { clearWorking } from "../state.ts";
import { PERSONALITIES, ROLE_NAMES, TEAMS, type TeamDef } from "../team.ts";
import { usageOf } from "../transcript-usage.ts";
import type { Message, Personality, RoleRecord, TeamName, WorkItem, WorkKind } from "../types.ts";
import { fileHash, LEAD_LINE, leadSuffix, replyFile } from "../validation.ts";
import { endWitness, spendWitness } from "../witness.ts";
import { activeWork, kindOfItem, loadWork, saveWork } from "../work.ts";
import { leaveNotice } from "./notices.ts";
import type { HookContext, HookPayload, HookResponse } from "./types.ts";

const PLUGIN_PREFIX = "wizardingcode-developer-crew:";
// The registry's names (SP7a): the mail's pattern and the hooks.json matcher derive from the same list.
const BARE_ROLE = new RegExp(`^(${ROLE_NAMES.join("|")})$`);

/**
 * The role behind an agent type: ours, with the plugin's prefix, as the SubagentStop matcher in
 * `plugins/core/hooks/hooks.json` names them (spike A4; the two lists agree, a test checks it);
 * null for any other agent.
 */
export function roleOf(agentType: string | undefined): string | null {
  if (!agentType?.startsWith(PLUGIN_PREFIX)) return null;
  const name = agentType.slice(PLUGIN_PREFIX.length);
  return BARE_ROLE.test(name) ? name : null;
}

/** The lens a debate role declares on its second line (`personality: <name>`, SP7 §6.3): one of the five, `unknown` for another word, nothing when absent (a reviewer). */
export function personalityOf(answer: string): Personality | "unknown" | null {
  const line = answer
    .split("\n")
    .slice(0, 3)
    .find((l) => /^personality:\s*\S/.test(l.trim()));
  if (!line) return null;
  const name = line.trim().slice("personality:".length).trim().toLowerCase();
  return (PERSONALITIES as readonly string[]).includes(name) ? (name as Personality) : "unknown";
}

/** The team and the subject a tech lead's answer names on its first line (`# <team> lead's validation of <id>: <spec|delivery>`), or null. */
export function leadAnswer(
  answer: string,
): { team: TeamName; what: "spec" | "plan" | "delivery" } | null {
  // A fence that opens the answer and closes before its end is not one `unfenced` removes: the
  // heading is then the line after the fence's own (finding 271). Only that opening line is
  // skipped, so a heading quoted deeper in the text names nothing.
  const match = new RegExp(LEAD_LINE).exec(unfenced(answer).replace(/^```[^\n]*\n/, ""));
  if (!match) return null;
  return { team: match[1] as TeamName, what: match[3] as "spec" | "plan" | "delivery" };
}

/** The team a role belongs to in the registry (its lead or one of its members); null for the judge, the CTO and the debate roles. */
export function teamOf(agent: string): TeamName | null {
  for (const [name, def] of Object.entries(TEAMS) as [TeamName, TeamDef][])
    if (def.lead === agent || def.members.includes(agent)) return name;
  return null;
}

type Line = {
  type?: string;
  requestId?: string;
  message?: { content?: unknown; usage?: Record<string, unknown>; model?: unknown };
};

function lines(transcriptPath: string | undefined): Line[] {
  // A transcript that cannot be read counts no tokens; the role's record is still made.
  const text = transcriptPath ? readTextQuietly(transcriptPath) : null;
  if (text === null) return [];
  const out: Line[] = [];
  for (const raw of text.split("\n")) {
    if (!raw.trim()) continue;
    try {
      out.push(JSON.parse(raw) as Line);
    } catch {
      // a partial line at the end of a transcript still being written
    }
  }
  return out;
}

/** The hook's wait for a hand-back not yet in the transcript, its cap and its step (item D). */
const HANDBACK_WAIT_MS = 3_000;
const HANDBACK_WAIT_CAP_MS = 10_000;
const HANDBACK_POLL_MS = 100;

/**
 * The hook's wait for a role's hand-back (item D, finding 132): `WIZARDINGCODE_CREW_HANDBACK_WAIT_MS`
 * when it is a finite, non-negative number of milliseconds, capped so a hook never stalls; three
 * seconds otherwise.
 */
export function handbackWaitMs(env: NodeJS.ProcessEnv): number {
  const raw = env.WIZARDINGCODE_CREW_HANDBACK_WAIT_MS;
  if (raw === undefined || raw.trim() === "") return HANDBACK_WAIT_MS;
  const ms = Number(raw);
  if (!Number.isFinite(ms) || ms < 0) return HANDBACK_WAIT_MS;
  return Math.min(ms, HANDBACK_WAIT_CAP_MS);
}

/** A prompt opens a turn: a user line whose content holds no tool result (a tool result is a user line too). */
function isPrompt(line: Line): boolean {
  if (line.type !== "user") return false;
  const content = line.message?.content;
  if (typeof content === "string") return true;
  return (
    Array.isArray(content) && !content.some((p) => (p as { type?: string }).type === "tool_result")
  );
}

/** The `message` of a line's SubagentHandback call, or null. */
function handbackOf(line: Line): string | null {
  if (line.type !== "assistant" || !Array.isArray(line.message?.content)) return null;
  let found: string | null = null;
  for (const part of line.message.content as {
    type?: string;
    name?: string;
    input?: { message?: unknown };
  }[]) {
    if (
      part.type === "tool_use" &&
      part.name === "SubagentHandback" &&
      typeof part.input?.message === "string"
    )
      found = part.input.message;
  }
  return found;
}

/** The transcript read once: its line count, the last turn's hand-back, and whether an earlier turn handed back. */
function readTurns(transcriptPath: string | undefined): {
  count: number;
  turn: string | null;
  earlier: boolean;
} {
  const all = lines(transcriptPath);
  let start = -1;
  all.forEach((line, i) => {
    if (isPrompt(line)) start = i;
  });
  let turn: string | null = null;
  let earlier = false;
  all.forEach((line, i) => {
    const handback = handbackOf(line);
    if (handback === null) return;
    if (i > start) turn = handback;
    else earlier = true;
  });
  return { count: all.length, turn, earlier };
}

/**
 * The role's answer: the `message` of the SubagentHandback call of its last turn, the lines after
 * its last prompt (since 2.1.271 the final text is then only a closing line; spike A5). The stop
 * can fire before that line reaches the file (item D, finding 132: a resumed lead's stop read the
 * previous turn's hand-back), so a turn with none is read again every 100 ms for `wait.ms`. Then:
 * no answer when an earlier turn handed back, never that earlier answer; the final text the
 * payload gives otherwise (a role that ends with text). A missing transcript is not waited for.
 */
export function roleAnswer(
  transcriptPath: string | undefined,
  lastMessage: string | undefined,
  wait: { ms: number; sleep?: (ms: number) => void } = { ms: 0 },
): string {
  let read = readTurns(transcriptPath);
  for (
    let waited = 0;
    read.turn === null && read.count > 0 && waited < wait.ms;
    waited += HANDBACK_POLL_MS
  ) {
    (wait.sleep ?? sleep)(HANDBACK_POLL_MS);
    read = readTurns(transcriptPath);
  }
  if (read.turn !== null) return read.turn.trim();
  if (read.earlier) return "";
  return (lastMessage ?? "").trim();
}

/**
 * What a role's transcript says, read once (finding 152): the tokens it spent (input, output and
 * cache written, once per request, since one usage object repeats on every content block of a
 * request and a cache read is not spent; within a few percent of the harness's own figure, finding
 * #27) and the model its last assistant line ran on.
 */
export function roleTranscript(transcriptPath: string | undefined): {
  tokens: { tokens: number; from: "transcript" | "none" };
  model: string | undefined;
} {
  const parsed = lines(transcriptPath);
  return { tokens: tokensOf(parsed), model: modelOf(parsed) };
}

function tokensOf(parsed: Line[]): { tokens: number; from: "transcript" | "none" } {
  const perRequest = new Map<string, number>();
  let unnamed = 0;
  for (const line of parsed) {
    const spent = usageOf(line);
    if (spent === null) continue;
    const key = typeof line.requestId === "string" ? line.requestId : `line-${unnamed++}`;
    if (perRequest.has(key)) continue;
    perRequest.set(key, spent);
  }
  if (!perRequest.size) return { tokens: 0, from: "none" };
  return { tokens: [...perRequest.values()].reduce((a, b) => a + b, 0), from: "transcript" };
}

function modelOf(parsed: Line[]): string | undefined {
  let model: string | undefined;
  for (const line of parsed)
    if (line.type === "assistant" && typeof line.message?.model === "string")
      model = line.message.model;
  return model;
}

function unfenced(text: string): string {
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/.exec(text.trim());
  return fence?.[1] ?? text.trim();
}

/** The end of the JSON object that opens at `open`, strings and their escapes skipped; -1 when it never closes. */
function closingBrace(text: string, open: number): number {
  let depth = 0;
  let quoted = false;
  for (let i = open; i < text.length; i++) {
    const c = text.charAt(i);
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return -1;
}

/**
 * The gates' ruling in a judge's answer: the whole answer, a fenced block, or the object that
 * carries `"rulings"` inside text the judge wrote around it (a judge on a clean diff tends to
 * explain first; finding #44). Null when the answer holds no such object.
 */
export function gatesRuling(answer: string): string | null {
  const body = unfenced(answer);
  const candidates = [body];
  const at = body.indexOf('"rulings"');
  const open = at >= 0 ? body.lastIndexOf("{", at) : -1;
  const close = open >= 0 ? closingBrace(body, open) : -1;
  if (close > open) candidates.push(body.slice(open, close + 1));
  for (const text of candidates) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        Array.isArray((parsed as { rulings?: unknown }).rulings)
      )
        return text;
    } catch {
      // not the gates' JSON
    }
  }
  return null;
}

/**
 * Where an agent's first answer is saved, by the agent (`review-<gate>`, `judge`, `expert-<n>`, a
 * critic), the shape of the answer and the item's kind: on an audit (SP8 Task 4) a reviewer's
 * findings and the researcher's dependencies go under `audit/`, where the report reads them.
 */
export function answerFile(
  agent: string,
  answer: string,
  kind?: WorkKind,
  /** The Persistent mode's open block round (item 2026-12-18-001): its roles file under `conclave/block-<n>/`. */
  blockRound?: number | null,
): string {
  if (
    blockRound &&
    (/^expert-\d+$/.test(agent) ||
      agent === "fault-finder" ||
      agent === "devils-advocate" ||
      (agent === "judge" && gatesRuling(answer) === null))
  )
    return `conclave/block-${blockRound}/${agent}.md`;
  if (kind === "audit") {
    if (agent.startsWith("review-")) return `audit/${agent.slice("review-".length)}.findings.md`;
    if (agent === "researcher") return "audit/dependencies.findings.md";
  }
  if (agent.startsWith("review-")) return `review/${agent.slice("review-".length)}.findings.md`;
  // A stage's reviewer of the document (ADR 0019), outside review/, which a gate run resets.
  if (agent.startsWith("goldfish-") && agent !== "goldfish-explorer")
    return /^\s*mode: brainstorm\b/i.test(answer)
      ? `spec-review/brainstorm-${agent}.md`
      : `spec-review/${agent}.md`;
  // A lead's validation and the CTO's plan sit beside the debate's files (SP7 §6.4, §6.5). The tech
  // lead is one agent for five teams: its answer's first line names the team and what it validated.
  if (agent === "tech-lead") {
    const lead = leadAnswer(answer);
    return lead ? `conclave/lead-${lead.team}${leadSuffix(lead.what)}.md` : "conclave/tech-lead.md";
  }
  if (agent.startsWith("lead-")) return `conclave/${agent}.md`;
  if (agent === "cto") return "conclave/cto.md";
  if (agent === "judge") {
    if (gatesRuling(answer)) return "review/ruling.json";
    const validator = /^# Validator, ([a-z-]+)/.exec(unfenced(answer));
    return validator ? `conclave/validator-${validator[1]}.md` : "conclave/judge.md";
  }
  return `conclave/${agent}.md`;
}

/**
 * Where a fresh `review-ui-ux` files its reading: the plain file while no other reader of this
 * round has it, else the lowest free `review/ui-ux.reading-<n>.findings.md`, so no reading is
 * written over. A round is the readings filed on one fingerprint of the item's evidence.
 */
function readingFile(
  dir: string,
  roles: readonly RoleRecord[],
  agentId: string,
  fingerprint: string | null,
  /** A resumed reader's new reading takes no file that stands on disk, the plain one included (2026-11-18-015). */
  resumed = false,
): string {
  const taken = new Set(
    roles
      .filter(
        (r) =>
          r.agent === "review-ui-ux" &&
          r.agentId !== undefined &&
          r.agentId !== agentId &&
          (r.code ?? null) === fingerprint,
      )
      .map((r) => r.file),
  );
  if (!taken.has(PLAIN_READING) && !(resumed && existsSync(join(dir, PLAIN_READING))))
    return PLAIN_READING;
  for (let n = 2; ; n += 1) {
    const name = `review/ui-ux.reading-${n}.findings.md`;
    if (!taken.has(name) && !existsSync(join(dir, name))) return name;
  }
}

/** The name a role's record carries: the role itself, except an expert, which takes the next number after the experts already recorded (`expert-<n>`). */
export function agentName(role: string, roles: RoleRecord[]): string {
  if (role !== "expert") return role;
  const experts = new Set(roles.map((r) => r.agent).filter((a) => /^expert-\d+$/.test(a)));
  return `expert-${experts.size + 1}`;
}

/** The lead's command for a reply the hook could not send, with the role's file attached. */
function sendByHand(workId: string, mid: string, agent: string, file: string | null): string {
  return `crew mail reply ${mid} "<text>" --as ${agent}${file ? ` --file .crew/work/${workId}/${file}` : ""}`;
}

/** Where the answer is, as a note says it. */
function whereSaved(saved: { file: string | null }): string {
  return saved.file ? `is saved at ${saved.file}` : "is in its transcript";
}

/** The two phrases a note needs: where the answer is saved, and what became of the reply a relayed question still waits for. */
function savedAndUnsentPhrases(
  workId: string,
  saved: { file: string | null; agent: string },
  pending: string | null,
): { where: string; unsent: string } {
  return {
    where: whereSaved(saved),
    unsent: pending
      ? `; the reply to ${pending} was not sent: send it with ${sendByHand(workId, pending, saved.agent, saved.file)}.`
      : ".",
  };
}

/** A work item id of the engine's shape, as an answer's first heading line names it. */
const HEADING_ITEM = /\b(\d{4}-\d{2}-\d{2}-\d{3}-[a-z0-9][a-z0-9-]*[a-z0-9])\b/;

/**
 * The item a role's answer is filed under (finding 136): the item its first heading line names
 * when that item is open in this project (its work.json under this project's store, not
 * abandoned, not learned); else, when the active item is not waiting for the roles, the one open
 * item that is, if exactly one; else the active item, as the caller read it after the role's
 * hand-back wait. Only this project's store is read, so another project's item is never reached,
 * and an item whose record changed outside the engine is no open item (the security lead's
 * return). Null when no rule names an item.
 */
export function answerItem(
  ctx: HookContext,
  answer: string,
  active: WorkItem | null,
): string | null {
  const open = (id: string): WorkItem | null => {
    if (!WORK_ID.test(id)) return null;
    const { work, tampered } = loadWork(ctx.paths, id);
    return work && !tampered && !work.abandoned && !work.learned ? work : null;
  };
  const heading = unfenced(answer)
    .split("\n")
    .find((l) => l.trim().startsWith("#"));
  const named = heading ? HEADING_ITEM.exec(heading)?.[1] : undefined;
  if (named && open(named)) return named;
  if (active?.awaiting !== "role") {
    let ids: string[] = [];
    try {
      ids = readdirSync(join(ctx.paths.crewDir, "work"));
    } catch {
      // no store: no item waits
    }
    const waiting = ids.filter((id) => open(id)?.awaiting === "role");
    if (waiting.length === 1) return waiting[0] as string;
  }
  return active?.id ?? null;
}

/** How the runtime's own prompt for a role's report starts, as two transcripts of 2026-12-08 show it. */
const REPORT_ASKED = "[handback-send-enforce]";

/** A prompt's text: its content when that is a string, else its first text part. */
function promptText(line: Line): string {
  const content = line.message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const first = (content as { type?: string; text?: unknown }[]).find((p) => p.type === "text");
  return typeof first?.text === "string" ? first.text : "";
}

/**
 * Whether the runtime has asked the role for its report and the role has not answered yet: the
 * transcript's last prompt starts with the runtime's words and no line of the role stands after
 * it. A role that ends its turn with text and no hand-back is stopped, asked so, and stopped
 * again after its hand-back (finding 263): the first of those stops is not the role's end.
 */
export function awaitsHandback(transcriptPath: string | undefined): boolean {
  const all = lines(transcriptPath);
  let start = -1;
  all.forEach((line, i) => {
    if (isPrompt(line)) start = i;
  });
  const asked = all[start];
  if (!asked || !promptText(asked).startsWith(REPORT_ASKED)) return false;
  return !all.slice(start + 1).some((line) => line.type === "assistant");
}

/**
 * A role of this plugin stopped: its answer is saved where its type says, its end and its tokens
 * go into the active item's evidence, a judge's stop ends a `role` wait, and a resumed role's
 * answer joins its earlier file, as the reply to a pending question when the lead relayed one
 * (SP2c §7, §9, §11). Never blocks the subagent; any other agent type is ignored. What could not
 * be saved or recorded, or was not there to save, is said in `systemMessage`, never dropped in
 * silence (risk review): the session then saves the answer from the transcript or runs the role
 * again, instead of reading an earlier round's file as the current answer.
 * A stop the runtime is about to continue files nothing (`awaitsHandback`); `wait.sleep` is the
 * hand-back wait's sleep, a test's seam.
 */
export function onSubagentStop(
  ctx: HookContext,
  payload: HookPayload,
  wait?: { sleep?: (ms: number) => void },
): HookResponse {
  const role = roleOf(payload.agent_type);
  if (!role) return {};
  let answered: HookResponse | null | undefined;
  try {
    answered = fileStop(ctx, payload, role, wait);
    return answered ?? {};
  } finally {
    // After the filing, so a reader that sees no role out finds the answer on record.
    if (answered !== null && payload.agent_id) endWitness(ctx.paths, payload.agent_id, role);
  }
}

/** The stop of a role filed, what it has to say returned; null when the runtime continues the role. */
function fileStop(
  ctx: HookContext,
  payload: HookPayload,
  role: string,
  wait?: { sleep?: (ms: number) => void },
): HookResponse | null {
  // What this hook says reaches the person in `systemMessage`; the session's model reads it as a
  // notice at its next tool call, prompt or blocked turn end (hooks/notices.ts).
  const tell = (text: string): HookResponse => {
    leaveNotice(ctx, text);
    return { systemMessage: text };
  };
  const answer = roleAnswer(payload.agent_transcript_path, payload.last_assistant_message, {
    ms: handbackWaitMs(ctx.env),
    ...(wait?.sleep ? { sleep: wait.sleep } : {}),
  });
  // Asked only after the wait: a stop can be read before the role's last line reaches the file,
  // and the hand-back of the role's real stop may be that line. The role is still working, so it
  // stays on the working list, no witness is spent and nothing is said.
  if (awaitsHandback(payload.agent_transcript_path)) return null;
  // The role is no longer working, whatever became of its answer (SP7 §14): cleared before any
  // check of the item, so a stop with nothing to record still clears.
  clearWorking(ctx.paths, role);
  // The active item, read once after the hand-back wait: the item the answer goes to is the one
  // read then (the security lead's R-2 of 2026-10-23-005).
  const active = activeWork(ctx.paths);
  // The item the answer is for (finding 136), the active one unless the answer or the waits say otherwise.
  const id = answerItem(ctx, answer, active?.work ?? null);
  if (!id)
    return tell(`Crew: ${role} stopped with no active work item: its answer was not recorded.`);
  const activeId = active?.work?.id ?? null;
  // Said whenever the answer went to another item than the active one, so the session knows where.
  const elsewhere =
    id === activeId ? "" : ` (for ${id}, not the active ${activeId ?? "item: none is active"})`;
  const transcriptNote = payload.agent_transcript_path ? ` (${payload.agent_transcript_path})` : "";
  const nothingSaved = (reason: string): HookResponse =>
    tell(
      `Crew: ${role} stopped but nothing was saved for ${id} (${reason}): save its answer from the transcript${transcriptNote} by hand, or run the role again.`,
    );
  if (id === activeId ? active?.tampered : loadWork(ctx.paths, id).tampered)
    return nothingSaved(tamperedItem(id));
  // What the record got done before a failure, so the session is told what is on disk and what is not.
  const progress: Progress = { saved: null, recorded: false, pending: null, reply: null };
  try {
    // Several roles stop at once (the reviewers run in parallel): the item's folder is read and
    // written under its lock, so no record is lost and the integrity record stays in step. A lock
    // held past the wait saves nothing rather than racing, and says so.
    // The transcript is read once for the tokens and the model.
    const transcript = roleTranscript(payload.agent_transcript_path);
    const input: AnswerInput = {
      answer,
      ...(payload.agent_id ? { agentId: payload.agent_id } : {}),
      ...(payload.stop_hook_active === true ? { stopHookActive: true as const } : {}),
      filedBy: "hook",
      tokens: transcript.tokens,
      model: transcript.model,
    };
    let note = withLock(
      workDir(ctx.paths, id),
      () => fileAnswer(ctx, id, role, input, transcriptNote, progress),
      { what: "work folder" },
    );
    note = relayAfterLock(ctx, id, progress, note);
    if (note) return tell(`${note}${elsewhere}`);
    return elsewhere
      ? tell(`Crew: ${progress.saved?.agent ?? role}'s answer is filed${elsewhere}.`)
      : {};
  } catch (error) {
    const why = (error as Error).message;
    if (!progress.saved) return nothingSaved(why);
    const { agent } = progress.saved;
    // The reply to a relayed question goes out after the record, so a failure here left it unsent.
    const { where, unsent } = savedAndUnsentPhrases(id, progress.saved, progress.pending);
    if (!progress.recorded)
      return tell(
        `Crew: ${agent}'s answer ${where} but its end and tokens are not recorded (${why})${unsent}`,
      );
    return tell(
      `Crew: ${agent}'s answer ${where} and its end is recorded, but the role wait was not cleared (${why}): crew resume ${id} clears it${unsent}`,
    );
  }
}

export interface Progress {
  saved: { file: string | null; agent: string } | null;
  recorded: boolean;
  /** The relayed question still waiting for this answer as its reply. */
  pending: string | null;
  /** The answer to send as that reply once the item's lock is released. */
  reply: string | null;
}

/**
 * The reply to a relayed question goes out after the record and outside the item's lock, so the
 * lock covers the record alone and the mailbox's waits never hold the other roles' stops (risk
 * review, round 14). A passing cause (a lock, a write) clears on its own; a refusal names what
 * the mail will not take. Returns the note to tell, the record's own when nothing was relayed.
 */
function relayAfterLock(
  ctx: HookContext,
  id: string,
  progress: Progress,
  note: string | null,
): string | null {
  if (!(progress.pending && progress.reply && progress.saved)) return note;
  const question = progress.pending;
  const { agent, file } = progress.saved;
  const relayed = relay(ctx, question, progress.reply, agent);
  progress.pending = null;
  // The notes of the answered pass go with every outcome; a refusal raised after the delivery is
  // said as sent, with no line to send it by hand, since a second send would repeat it (finding 30).
  const notes = relayed.notes;
  if ("refused" in relayed && relayed.delivered === undefined) {
    const named = notes.length ? ` (${notes.join("; ")})` : "";
    return `Crew: ${agent}'s answer to ${question} ${whereSaved(progress.saved)} but the reply was not sent: ${relayed.refused}${named}. Once that is cleared, send it with ${sendByHand(id, question, agent, file)}.`;
  }
  if ("refused" in relayed) {
    const sent = `${relayed.delivered} was sent, but ${relayed.refused}`;
    return `Crew: ${agent}'s answer to ${question} ${whereSaved(progress.saved)}: ${[sent, ...notes].join("; ")}.`;
  }
  if (notes.length)
    return `Crew: ${agent}'s answer to ${question} was sent, but ${notes.join("; ")}.`;
  return note;
}

/**
 * The session's filing of a role's answer (`crew answer file`, SP6 Task 4 AC-5): the same lock,
 * the same record and the same reply step as the hook's, marked `filedBy: "session"`; a refusal
 * (a record to resume that is not there, a tampered item) is thrown with its text.
 */
export function fileAnswerBySession(
  ctx: HookContext,
  id: string,
  role: string,
  input: Omit<AnswerInput, "filedBy" | "tokens">,
): { file: string | null; agent: string; note: string | null } {
  const progress: Progress = { saved: null, recorded: false, pending: null, reply: null };
  const full: AnswerInput = { ...input, filedBy: "session", tokens: { tokens: 0, from: "none" } };
  let note = withLock(workDir(ctx.paths, id), () => fileAnswer(ctx, id, role, full, "", progress), {
    what: "work folder",
  });
  note = relayAfterLock(ctx, id, progress, note);
  if (!progress.saved) throw new Error(note ?? "nothing was saved");
  return { ...progress.saved, note };
}

function tamperedItem(id: string): string {
  return `work.json changed outside the engine; crew accept ${id}`;
}

/**
 * What a filing carries (SP6 Task 4 AC-5): the hook's, read from the subagent's transcript and
 * payload, or the session's, read from a file (`crew answer file`). A filing without an agent id
 * resumes the record `as` names and makes a new one otherwise. The transcript itself is the hook's
 * to read before the filing (the answer, the tokens, the note); the filing never opens it.
 */
export interface AnswerInput {
  answer: string;
  agentId?: string;
  /** The record to resume when no agent id names it (`crew answer file --as <agent>`). */
  as?: string;
  filedBy: "hook" | "session";
  /** The transcript's tokens (the hook); the session has none. */
  tokens: { tokens: number; from: "transcript" | "none" };
  /** The model the role ran on, from its transcript (the hook, finding 152); the session has none. */
  model?: string;
  /** The runtime's mark of a stop that continues the run it already stopped (the hook's `stop_hook_active`, finding 247). */
  stopHookActive?: true;
}

/**
 * Files a role's answer under the item: the file under `conclave/` or `review/`, the record in the
 * evidence, a resumed role's earlier reply archived first. One function for the hook and for the
 * session (SP6 Task 4 AC-5): the hook calls it with what the transcript gave, the session with a
 * file's text and `filedBy: "session"`; a session's filing never clears a role wait. Called under
 * the work folder's lock: the item and its evidence are read here, not before the lock, so what is
 * saved is what was there when the lock was taken. Returns the note for the session when something
 * was saved but not all of it, null when all went well; throws when it could not go on, with
 * `progress` saying how far it got.
 */
export function fileAnswer(
  ctx: HookContext,
  id: string,
  role: string,
  input: AnswerInput,
  transcriptNote: string,
  progress: Progress,
): string | null {
  const dir = workDir(ctx.paths, id);
  const item = loadWork(ctx.paths, id);
  const work = item.work;
  if (!work) throw new Error(`work.json of ${id} could not be read`);
  if (item.tampered) throw new Error(tamperedItem(id));
  const read = loadEvidence(ctx.paths, id);
  const evidence = read.evidence;
  const roles = evidence.roles ?? [];
  const answer = input.answer;
  const { tokens, from } = input.tokens;
  // The same agent again: a resumed role, with its first answer on disk or not; its name is the
  // one its first record took. Without an agent id, the record `as` names, or a new one.
  const earlier = input.agentId
    ? roles.find((r) => r.agentId === input.agentId)
    : input.as
      ? roles.find((r) => r.agent === input.as)
      : undefined;
  if (input.as && !earlier)
    throw new Error(`no record ${input.as} to resume (crew evidence ${id})`);
  const agent = earlier?.agent ?? agentName(role, roles);
  // The runtime's second stop of one run (`stop_hook_active`), carrying the answer this agent id
  // already filed (finding 247): nothing new is on disk or on record, so a reader names no gap that
  // is not one. A role resumed for another round stops with no such mark and is filed as before.
  if (input.filedBy === "hook" && input.stopHookActive && input.agentId && answer) {
    const latest = roles.filter((r) => r.agentId === input.agentId && r.file !== null).at(-1);
    if (latest?.file && latest.fileHash === fileHash(`${answer}\n`)) {
      progress.saved = { file: latest.file, agent };
      progress.recorded = true;
      return null;
    }
  }
  // A new site, by the engine's one test of it, read only where a design reader is being filed
  // (items 2026-11-18-011 and 012): no other role's filing depends on the surface's record.
  const newSite = agent === "review-ui-ux" && isNewSite(readSurface(ctx.paths, id));
  // A reader of a new site's design resumed (item 2026-11-18-015): what decides is whether this
  // agent id already has a reading of the present round, by the round's own test of a reading's
  // record (`isReadingOf`, item 2026-11-18-016). It has one: the answer joins that record's file. It has none
  // (a reader of an earlier round, one filed before any gate run, one cut off with no answer): the
  // answer is a first answer of this round. Asked of the protected records and never of the disk,
  // so a reading removed by hand is not replaced by its reader's next answer.
  const fingerprint = evidence.fingerprint ?? null;
  const resumedReader =
    !!earlier && newSite && input.filedBy === "hook" && !!input.agentId && fingerprint !== null;
  const ofRound = resumedReader
    ? roles.find((r) => r.agentId === input.agentId && isReadingOf(r, fingerprint))
    : undefined;
  const newReading = resumedReader && !ofRound;
  const joinTo = ofRound?.file ?? earlier?.file;
  let saved: { file: string | null; agent: string };
  let note: string | null = null;
  // The archive an earlier answer went to, named even when the record cannot be made; one note
  // for the resumed branch (an earlier reply) and the first-answer branch (an earlier answer).
  let keptAs: string | null = null;
  const keptNote = (archived: string, word: "reply" | "answer"): string =>
    `Crew: ${agent}'s answer ${whereSaved(saved)} (the earlier ${word} kept as ${archived}).`;
  // A resumed judge's ruling goes where a launched judge's does, the ruling it replaces archived
  // (finding 145); its other answers keep the reply file.
  const resumedRuling = !!earlier?.file && agent === "judge" && gatesRuling(answer) !== null;
  // A resumed researcher's answer takes its own file, the one the research path reads, the earlier
  // answer archived as a round (finding 252); an audit's researcher keeps its findings file.
  const resumedResearcher =
    !!earlier?.file &&
    agent === "researcher" &&
    !!answer &&
    answerFile(agent, answer, kindOfItem(work)) === "conclave/researcher.md";
  // A tech lead's answer with no heading names no team: it is filed under a number of its own,
  // never a team's file, and counts as no team's validation (finding 143).
  const headless = !!answer && agent === "tech-lead" && !leadAnswer(answer);
  if (!answer) {
    // A role cut off, or one whose last turn was only a tool call: its end is recorded, no file is
    // written, and the session is told, so an earlier round's file is not read as this answer.
    saved = { file: null, agent };
    note = `Crew: ${agent} stopped with no answer (no hand-back in its last turn): its end is recorded with no file; an earlier file of this role, if any, is not this round's answer. Run the role again or save its answer from the transcript${transcriptNote}.`;
  } else if (joinTo && !resumedRuling && !resumedResearcher && !newReading) {
    // A resumed role's answer: its reply file holds this answer alone, the earlier reply archived
    // first; a failed archive leaves the plain file, records nothing and is said.
    // A reader joined to its reading of the present round stays joined whether the file stands or
    // not, decided by the protected records above and never by the disk.
    const joined = joinEarlierFile(dir, agent, answer, kindOfItem(work), joinTo, roles, !!ofRound);
    if ("failed" in joined)
      return `Crew: ${agent}'s earlier reply could not be archived at ${joined.failed} (${joined.error}): the plain reply file was left as it was; save this answer from the transcript${transcriptNote} and run the role again if it is needed.`;
    saved = { file: joined.file, agent };
    if (joined.archived) {
      // The record of the answer that moved follows it to the archive (the security lead's note).
      const moved = roles.find(
        (r) =>
          (input.agentId ? r.agentId === input.agentId : r.agent === agent) &&
          r.file === joined.file,
      );
      if (moved) moved.file = joined.archived;
      keptAs = joined.archived;
    }
  } else {
    // The first answer: the role's own, or a resumed role's whose earlier stop left no file. An
    // answer already on disk under conclave/ (a role launched anew, not resumed) is archived first
    // and never written over (finding 125); the review files keep their rounds at the record.
    const plain = headless
      ? `conclave/${headlessLeadStem(dir, roles)}.md`
      : answerFile(agent, answer, kindOfItem(work), openRoundNumber(work));
    // A second and a third reader of a new site's design file beside the first, never over it. On
    // any other item a later reviewer's findings take the plain file, as before: the ui-ux gate
    // reads that one file, and a reviewer launched again after a cut-off one must reach it.
    const file =
      plain === PLAIN_READING && input.filedBy === "hook" && input.agentId && newSite
        ? readingFile(dir, roles, input.agentId, evidence.fingerprint, newReading)
        : plain;
    const kept =
      file.startsWith("conclave/") || file.startsWith("spec-review/") || resumedRuling
        ? archiveExisting(dir, file)
        : { archived: null };
    if ("failed" in kept)
      return `Crew: ${agent}'s earlier answer could not be archived at ${kept.failed} (${kept.error}): the plain file was left as it was; save this answer from the transcript${transcriptNote} and run the role again if it is needed.`;
    // A ruling file holds the JSON alone, so `crew judgement record --ruling` reads it as it is.
    writeText(join(dir, file), file.endsWith(".json") ? `${gatesRuling(answer)}\n` : `${answer}\n`);
    saved = { file, agent };
    if (kept.archived) {
      // The records that named the plain file follow its content to the archive: the role's in
      // the evidence (saved below with this answer's record) and a lead's validation in work.json.
      for (const r of roles) if (r.file === file) r.file = kept.archived;
      let moved = false;
      for (const v of work.validations ?? []) {
        if (v.file !== file) continue;
        v.file = kept.archived;
        moved = true;
      }
      if (moved) saveWork(ctx.paths, work);
      keptAs = kept.archived;
    }
  }
  // The note of the archive, once for both branches: a resumed role's earlier reply, a relaunched
  // role's earlier answer. Said when nothing else is: where this answer is and where the earlier
  // reply went.
  const archivedNote = keptAs ? keptNote(keptAs, earlier?.file ? "reply" : "answer") : null;
  progress.saved = saved;
  // A resumed role may have a relayed question waiting, whether or not its earlier stop left a
  // file: its answer is also the reply to it, sent once the end is recorded (SP2c §7).
  const pending = earlier && answer ? pendingQuestion(ctx, id, agent) : undefined;
  progress.pending = pending?.id ?? null;
  // Evidence changed outside the engine: the answer is on disk, the record would be overwritten
  // as the engine's own, so it is not made, nothing more is sent, and the session is told.
  if (read.tampered) {
    const tampered = `evidence.json of ${id} changed outside the engine (crew accept ${id})`;
    if (!answer)
      return `Crew: ${agent} stopped with no answer (no hand-back in its last turn) and its end is not recorded: ${tampered}. Run the role again or save its answer from the transcript${transcriptNote}.`;
    const { where, unsent } = savedAndUnsentPhrases(id, saved, pending?.id ?? null);
    const keptPhrase = keptAs ? ` (the earlier answer kept as ${keptAs})` : "";
    return `Crew: ${agent}'s answer ${where}${keptPhrase} but its end and tokens are not recorded: ${tampered}${unsent}`;
  }
  // The lens the role declared and the team the registry gives it (SP7 §6.3), when either exists.
  const personality = personalityOf(answer);
  const team =
    saved.agent === "tech-lead" ? (leadAnswer(answer)?.team ?? null) : teamOf(saved.agent);
  // The content as it stands on disk right after the filing (finding 242): read back, since each
  // kind of answer is written in its own shape.
  const filedText = saved.file ? readTextQuietly(join(dir, saved.file)) : null;
  // The runtime's witness of this agent as this role, spent by the filing it marks (finding 243):
  // one that saved an answer. A stop with no answer leaves the entry for the role's next filing
  // (finding 244).
  const witnessed =
    input.filedBy === "hook" &&
    saved.file !== null &&
    !!input.agentId &&
    spendWitness(ctx.paths, input.agentId, role);
  evidence.roles = [
    ...roles,
    {
      agent: saved.agent,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      at: nowIso(),
      tokens,
      tokensFrom: from,
      ...(input.model ? { model: input.model } : {}),
      file: saved.file,
      ...(personality ? { personality } : {}),
      ...(team ? { team } : {}),
      ...(input.filedBy === "session" ? { filedBy: "session" as const } : {}),
      ...(filedText !== null ? { fileHash: fileHash(filedText) } : {}),
      // The code a design reading was read of: the round it belongs to (2026-11-18-011).
      ...(saved.agent === "review-ui-ux" &&
      input.filedBy === "hook" &&
      newSite &&
      evidence.fingerprint
        ? { code: evidence.fingerprint }
        : {}),
      ...(witnessed ? { witnessed: true as const } : {}),
    },
  ];
  saveEvidence(ctx.paths, id, evidence);
  progress.recorded = true;
  // The judge's own stop clears the role wait; a session's filing never does (crew resume is the way).
  if (role === "judge" && work.awaiting === "role" && input.filedBy === "hook") {
    work.awaiting = null;
    saveWork(ctx.paths, work);
  }
  // The reply to the relayed question is the caller's to send, once this lock is released.
  if (pending) progress.reply = answer;
  const headlessNote = headless
    ? `Crew: tech-lead's answer has no lead heading: saved at ${saved.file} as no team's validation; resume the lead for an answer whose first line is # <team> lead's validation of ${id}: <spec|plan|delivery>.`
    : null;
  return [note ?? archivedNote, headlessNote].filter(Boolean).join(" ") || null;
}

/** The first `tech-lead-<n>`, from 1, whose `conclave/<stem>.md` no record names and no file holds (finding 143). */
function headlessLeadStem(dir: string, roles: readonly RoleRecord[]): string {
  for (let n = 1; ; n++) {
    const file = `conclave/tech-lead-${n}.md`;
    if (!roles.some((r) => r.file === file) && !existsSync(join(dir, file)))
      return `tech-lead-${n}`;
  }
}

/** The question the lead relayed to this role and nobody answered yet, if any. */
function pendingQuestion(ctx: HookContext, workId: string, agent: string): Message | undefined {
  return loadItemMail(ctx.paths, workId).box.messages.find(
    (m) =>
      m.relayed &&
      m.to.agent === agent &&
      (mailStatus(m) === "sent" || mailStatus(m) === "read") &&
      !m.replyTo,
  );
}

/**
 * A resumed role's answer: a reviewer's joins its findings file under the one "Clarifications"
 * section (the judge's questions), or is that file when no findings are there to join; any other role's reply file holds the latest answer alone,
 * the earlier reply archived beside it first (SP6 Task 1 AC-2, findings 104 and 106). The role's
 * first answer is never overwritten (risk review, round 3). Returns the files, or the archive
 * that could not be written with its error, the plain file then left as it was.
 */
function joinEarlierFile(
  dir: string,
  agent: string,
  answer: string,
  kind: WorkKind,
  earlierFile: string,
  roles: readonly RoleRecord[],
  /** A reader of a new site's design resumed on code it already read: joined, file or no file. */
  ofRound: boolean,
): { file: string; archived: string | null } | { failed: string; error: string } {
  if (agent.startsWith("review-")) {
    // A reader of a site's design resumed joins its own reading, whichever file that was (2026-11-18-011).
    const file = READING_FILE.test(earlierFile) ? earlierFile : answerFile(agent, answer, kind);
    const current = (readText(join(dir, file)) ?? "").trimEnd();
    // No findings to join (a gate run for other code removed them, finding 261): the answer is
    // the round's findings, written as a first answer is. Never for a reading of the round: one
    // removed by hand is not replaced by its reader's next answer.
    if (current.trim() === "" && !ofRound) {
      writeText(join(dir, file), `${answer}\n`);
      return { file, archived: null };
    }
    const heading = `\n${CLARIFICATIONS_HEADING}`;
    const body = current.includes(heading) ? current : `${current}\n${heading}`;
    writeText(join(dir, file), `${body}\n- ${answer.replace(/\n/g, "\n  ")}\n`);
    return { file, archived: null };
  }
  // A tech lead resumed for another round answers for one team: its reply joins that team's own
  // file, never one the leads would share (finding 78).
  const lead = agent === "tech-lead" ? leadAnswer(answer) : null;
  // A heading-less lead's reply follows its own numbered file (finding 143), or takes a new number.
  const headless =
    agent === "tech-lead" && !lead
      ? (/^conclave\/(tech-lead-\d+)\.md$/.exec(earlierFile)?.[1] ?? headlessLeadStem(dir, roles))
      : null;
  // One spelling of a reply file for every role: a lead's by its team and what, any other's by its name.
  const file = lead ? replyFile(`lead-${lead.team}`, lead.what) : replyFile(headless ?? agent, "");
  const kept = archiveExisting(dir, file);
  if ("failed" in kept) return kept;
  writeText(join(dir, file), `${answer}\n`);
  return { file, archived: kept.archived };
}

/**
 * Round `k`'s name of a file: `.round<k>` before its extension (`lead-qa.round2.md`,
 * `ruling.round2.json`), at the end of a name with none (finding 142).
 */
function roundName(file: string, k: number): string {
  const ext = /\.[^./]+$/.exec(file)?.[0] ?? "";
  return `${file.slice(0, file.length - ext.length)}.round${k}${ext}`;
}

/**
 * The file at `file`, when one stands there, copied to the lowest free `.round<n>.md` beside it
 * before it is written over: from 2, a gap is filled, an archive never overwritten; a directory
 * there is not an archive, so the write fails on it and says so. An answer on disk is never lost
 * (finding 125): the resumed branch and the first-answer branch both go through here.
 */
export function archiveExisting(
  dir: string,
  file: string,
): { archived: string | null } | { failed: string; error: string } {
  let current: string | null;
  try {
    current = readText(join(dir, file));
  } catch (error) {
    return { failed: file, error: errorText(error) };
  }
  if (current === null) return { archived: null };
  const archived = roundName(file, freeArchiveIndex(dir, file));
  try {
    writeText(join(dir, archived), current);
  } catch (error) {
    return { failed: archived, error: errorText(error) };
  }
  return { archived };
}

/** The lowest `k` from 2 such that no regular file stands at the reply's round `k` name (`roundName`). */
export function freeArchiveIndex(dir: string, replyFile: string): number {
  for (let k = 2; ; k++) {
    const candidate = join(dir, roundName(replyFile, k));
    try {
      if (!statSync(candidate).isFile()) return k;
    } catch {
      return k;
    }
  }
}

/**
 * The answer recorded in the mail as the role's reply, relayed by the lead (SP2c §7). When sent, the
 * notes of the answered pass (a copy of the question it could not change, named for the session to
 * read); else why not, a refusal or a mailbox that could not be written, with the notes still,
 * and the reply's id when the refusal came after its delivery (finding 30).
 */
function relay(
  ctx: HookContext,
  questionId: string,
  answer: string,
  agent: string,
): { refused: string; delivered?: string; notes: string[] } | { notes: string[] } {
  const notes: string[] = [];
  try {
    const sent = reply(ctx.mail, questionId, answer, { as: agent }, notes);
    if (!("refused" in sent)) return { notes };
    return {
      refused: sent.refused,
      ...(sent.delivered === undefined ? {} : { delivered: sent.delivered }),
      notes,
    };
  } catch (error) {
    return { refused: (error as Error).message, notes };
  }
}
