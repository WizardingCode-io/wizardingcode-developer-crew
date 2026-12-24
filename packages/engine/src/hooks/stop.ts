import { loadEvidence } from "../evidence.ts";
import {
  changedWatchedPaths,
  computeFingerprint,
  gitStatusEntries,
  isGitRepo,
  UNAVAILABLE,
} from "../fingerprint.ts";
import { nowIso } from "../fs.ts";
import { assess } from "../gates.ts";
import { emptyInboxSummary, inboxSummary, markNoticed, subjectQuoted } from "../mail.ts";
import {
  asksForRound,
  blockRoundAsk,
  noteExit,
  progress,
  roundOpen,
  stalledRound,
  stalledText,
  updateMode,
} from "../persistent.ts";
import { reviewsNow } from "../review-turn.ts";
import { releasePermit, runPermit } from "../running.ts";
import { loadState, sessionState, updateSession } from "../state.ts";
import { takeReplies } from "../tasks.ts";
import type { BlockRound, WorkItem } from "../types.ts";
import { countRoles, entriesOut, rolesOut, rolesOutText } from "../witness.ts";
import {
  activeWork,
  loadWork,
  noItemTurnEnds,
  noteUnprovenEnd,
  saveWork,
  waitingPhrase,
} from "../work.ts";
import { gitRun } from "../worktree.ts";
import { mailQuietly, refreshMail, sweepLines } from "./context.ts";
import { takeNotices } from "./notices.ts";
import { INDEX_BUSY_HOLD, type OwnerGate, ownerGate } from "./persistent-stop.ts";
// The guard's rule for who watches, read where it is defined: exported and not moved, so the
// guard's own rows stay as they were (item 2026-11-13-003).
import { unwatched } from "./pre-tool-use.ts";
import type { HookContext, HookPayload, HookResponse } from "./types.ts";

export const MAX_STOP_BLOCKS = 3;

// A `!` that would make a crew line run in the user's terminal: at a line start or inline (in
// backticks, after a quote or a bracket), with or without a space, with or without a runner. Not a
// `!` that ends a sentence before the word crew, since the character before it must not be a word.
const TYPED_CREW = /(?:^|[^\w!])!\s?(?:(?:node|bun)\s+)?(?:\S*\/)?crew(?:\.mjs)?\s+[a-z]/m;

/** Whether the agent's last message tells the user to type a crew command (finding 22 of the real-use phase). */
export function asksUserToTypeCrew(message: string | undefined): boolean {
  return message !== undefined && TYPED_CREW.test(message);
}

const TYPED_CREW_REASON =
  "Crew: the last message tells the user to type a crew command. The user never types one: you run every crew command, and the permission prompt is the user's signature, in auto mode too (a note saying otherwise predates 0.1.6). Run the command now, without --mode, and tell the user what it recorded.";

/** How long the owner on OpenCode 2 is left waiting before the plugin asks the engine again (the contract of item 2026-12-24-001). */
const QUIET_MS = 30 * 60 * 1000;
/** How long a role launched on OpenCode 2 counts as at work: an end the plugin missed cannot leave the owner waiting for longer. */
const ROLE_AT_WORK_MS = 2 * 60 * 60 * 1000;

/**
 * What the session waits for on OpenCode 2, named, or null: the roles it launched with no end on
 * record, else its own run of the item's gates while the process lives. OpenCode wakes the session
 * when either ends.
 */
function atWork(ctx: HookContext, work: WorkItem, now: Date): string | null {
  const roles = loadEvidence(ctx.paths, work.id).evidence.roles ?? [];
  const out = (entriesOut(ctx.paths, ctx.sessionId, roles) ?? []).filter(
    (e) => now.getTime() - Date.parse(e.at) < ROLE_AT_WORK_MS,
  );
  if (out.length) return rolesOutText(countRoles(out));
  return runPermit(ctx.paths, work.id, ctx.sessionId, [])?.command ?? null;
}

/** What a block says of a judgement gate among what is missing: its roles clear it, not a gate run. */
function judgementAsk(id: string, missing: string[], turn: string | null): string {
  if (turn) return ` ${turn}.`;
  return missing.some((m) => m.startsWith("judgement gate"))
    ? ` A judgement gate is cleared by its roles, not by the gate run: run the planned reviewers and the judge, then crew judgement ${id} record --ruling .crew/work/${id}/review/ruling.json.`
    : "";
}

/** The prompts of a Stop's `session_crons`, the ones that are text. */
function scheduledPrompts(crons: unknown): string[] {
  if (!Array.isArray(crons)) return [];
  return crons
    .map((c) => (c as { prompt?: unknown } | null)?.prompt)
    .filter((p): p is string => typeof p === "string");
}

/**
 * The Stop rule (spec, section 12). It compares fingerprints and reads evidence; it never runs gates.
 * 1. nothing changed: allow. 2. changed and proven: allow. 3. changed, unproven, waiting (for the
 * user, for the roles, or for a reply by mail; SP2c §9): allow with the wait's notice. 4. changed and
 * unproven: block. 5. after three blocks in a row: allow with a notice. A wait is a permit for one
 * turn to end, and the Stop that lets the turn end spends it. The prompt hook does not: a prompt can
 * be queued while the agent still works, and that prompt must not end a wait the Stop has not
 * honoured yet. Before the rule, the mail: a landed reply or an unread blocker holds the turn once.
 * Beside the cases, two permits: an engine run of this session (finding 146, one turn per run,
 * with an item) and a release marker of this session (2026-11-01-003, every turn while it holds,
 * with no item). With no item, the decision is `noItemTurnEnds`, shared with the release's start
 * record (finding 141's `learnedHolds` is part of it). Under a Persistent mode (item 2026-12-18-001)
 * the owner's Stop runs `ownerGate` first and then its own holds, with no cap
 * (`hooks/persistent-stop.ts`), but for the quiet end of a wait on OpenCode 2 (item 2026-12-24-001).
 */
export function onStop(ctx: HookContext, payload: HookPayload = {}): HookResponse {
  // Read for the rule's decisions; written once, at the end, by `done`.
  const session = sessionState(loadState(ctx.paths), ctx.sessionId);
  // A Stop that does not continue a block starts a new count (finding 114); an absent field, on a
  // runtime that sends none, leaves the count alone, so the cap still releases a loop there.
  if (payload.stop_hook_active === false) session.stopBlocks = 0;
  // The session's state is written under the lock every writer takes, with what this run decided
  // (its count of blocks) and, for a blocked turn end, the notices the roles' stops left, taken as
  // they stand then rather than as they were read above, so one left meanwhile is not written away.
  // The owner's marks (item 2026-12-18-001): a hold writes heldOpen true and personTurn false, a
  // Stop that lets the owner's turn end writes heldOpen false; any other Stop writes neither.
  let heldOpen: boolean | undefined;
  // A turn that ends quietly is followed by one the runtime starts, which is no person's either.
  let quiet = false;
  const done = (response: HookResponse, withNotices = false): HookResponse =>
    updateSession(ctx.paths, ctx.sessionId, (fresh) => {
      fresh.stopBlocks = session.stopBlocks;
      if (session.runPermits) fresh.runPermits = session.runPermits;
      if (heldOpen !== undefined) fresh.heldOpen = heldOpen;
      if (heldOpen === true || quiet) fresh.personTurn = false;
      if (owner) fresh.scheduled = scheduledPrompts(payload.session_crons);
      if (!withNotices) return response;
      const notices = takeNotices(fresh)
        .map((n) => ` ${n}`)
        .join("");
      return { ...response, reason: `${response.reason}${notices}` };
    });
  // The Persistent mode (item 2026-12-18-001): steps 1 to 4 of its rule, each of which may end the
  // mode, decide whether this Stop is the owner's. A gate that cannot be read leaves release
  // 1.0.5's rule, as hooks fail open.
  let ownerAt: OwnerGate = { kind: "none" };
  try {
    ownerAt = ownerGate(ctx, payload, session, ctx.now?.() ?? new Date());
  } catch {
    ownerAt = { kind: "none" };
  }
  const owner = ownerAt.kind === "owner" || ownerAt.kind === "busy" ? ownerAt : null;
  if (ownerAt.kind === "ended") {
    // After any exit, release 1.0.5's rule starts a new count.
    session.stopBlocks = 0;
    heldOpen = false;
  }
  // A message that tells the user to type a crew command is a turn that must not end: the user
  // never runs crew, the agent does, and the permission prompt is the signature (finding 22: a
  // stale memory beat rule 4 of the skill). It shares the cap, so a repeated ask cannot loop the
  // session, and it spends no wait, since the user was asked for the wrong thing.
  if (
    !owner &&
    asksUserToTypeCrew(payload.last_assistant_message) &&
    session.stopBlocks < MAX_STOP_BLOCKS
  ) {
    session.stopBlocks += 1;
    return done({ decision: "block", reason: TYPED_CREW_REASON });
  }
  // The mail is read before the rule and never in its way: a mailbox this run cannot use is
  // named in the response, and the Stop rule below runs as if there were no mail.
  const mail = refreshMail(ctx);
  // What the turn end has to say about the mail: the mailbox off, or what the sweep of the sessions
  // this project opened settled (SP2c §10).
  const notes = mail.failed ? [`mail is off for this turn: ${mail.failed}`] : sweepLines(ctx);
  if (ownerAt.kind === "ended") notes.push(ownerAt.note);
  // Read when a line is built: the noticed pass below adds to the notes (round 19 ruling).
  const mailNote = () => (notes.length ? ` (${notes.join("; ")})` : "");
  // The owner's item is the mode's, which has left the active slot once it was learned.
  const active = ownerAt.kind === "owner" ? loadWork(ctx.paths, ownerAt.id) : activeWork(ctx.paths);
  const work = active?.work ?? null;
  // A task's reply that landed fills the lead's record (SP2c §7).
  if (active?.work && !mail.failed)
    mailQuietly(() => takeReplies(ctx.mail, ctx.paths, active), undefined);
  // The wait, if any, is spent, and an unproven pause is kept in the record. A hand-edited item is
  // left as it is, since saving it would record the edit as the engine's own.
  const clearWait = (pause?: string): void => {
    if (!work || work.awaiting === null || active?.tampered) return;
    const kind = work.awaiting;
    const spend = (item: WorkItem) => {
      item.awaiting = null;
      delete item.awaitingMessage;
      if (pause !== undefined)
        item.pauses = [...(item.pauses ?? []), { at: nowIso(), reason: pause, kind }];
    };
    spend(work);
    if (!owner) {
      saveWork(ctx.paths, work);
      return;
    }
    // Under the mode the copy in hand is older than the holds, ticks and exits this Stop wrote: the
    // wait alone is changed, on a fresh read under the lock, so no exit is written over.
    try {
      updateMode(ctx.paths, work.id, (_mode, fresh) => spend(fresh));
    } catch {
      // a busy lock: the wait is spent at the next Stop
    }
  };
  // The turn ends.
  const release = (response: HookResponse, pause?: string): HookResponse => {
    clearWait(pause);
    return done(response);
  };
  // A turn held for the mail: a landed reply or an unread blocker, under the same cap as the rule's blocks.
  // A blocked turn end like the rule's, so the notices go with it (`done`).
  const hold = (reason: string): HookResponse => {
    session.stopBlocks += 1;
    return done({ decision: "block", reason: `${reason}${mailNote()}` }, true);
  };
  // The owner's hold: no cap; it counts in holds (a busy lock leaves that count to the next hold,
  // the hold stands) and marks the turn held (spec, "Counters").
  const ownerHold = (reason: string): HookResponse => {
    session.stopBlocks += 1;
    heldOpen = true;
    if (owner?.kind === "owner")
      try {
        updateMode(ctx.paths, owner.id, (mode) => {
          mode.holds += 1;
        });
      } catch {
        // the count is information; the hold stands without it
      }
    return done({ decision: "block", reason: `${reason}${mailNote()}` }, true);
  };
  if (owner?.kind === "busy") return ownerHold(owner.reason);
  let assessed: ReturnType<typeof assess> | null | undefined;
  const assessment = () => {
    if (assessed === undefined)
      assessed = work
        ? assess(ctx.paths, work, ctx.profile, ctx.policy, ctx.tampered || !!active?.tampered)
        : null;
    return assessed;
  };
  if (owner && work) {
    // Steps 5 and 6: the branch, then a proven item committed on it.
    let branch: string | null;
    try {
      branch = gitRun(ctx.paths.root, "rev-parse", "--abbrev-ref", "HEAD");
    } catch {
      branch = null;
    }
    if (branch !== owner.branch)
      return ownerHold(
        `Crew: return to ${owner.branch}: the mode commits there alone (git checkout ${owner.branch}), then go on with work ${owner.id}.`,
      );
    if (assessment()?.verdict === "proven") {
      let dirty: string[];
      try {
        dirty = gitStatusEntries(ctx.paths.root)
          .map((e) => e.path)
          .filter((p) => p !== ".crew" && !p.startsWith(".crew/"));
      } catch {
        dirty = ["(git status could not be read)"];
      }
      if (dirty.length)
        return ownerHold(
          `Crew: work ${owner.id} is proven: commit the proven work on ${owner.branch} (${dirty.slice(0, 5).join(", ")}${dirty.length > 5 ? ", …" : ""}), and the Persistent mode ends at the next Stop.`,
        );
      if (
        !noteExit(ctx.paths, owner.id, {
          at: nowIso(),
          kind: "done",
          reason: "proven and committed",
        })
      )
        return ownerHold(INDEX_BUSY_HOLD);
      session.stopBlocks = 0;
      heldOpen = false;
      return release({
        systemMessage: `Crew: work ${owner.id} is proven and committed on ${owner.branch}; the Persistent mode ended (done).${mailNote()}`,
      });
    }
    // Step 7, the four holds, with no cap: the typed-command hold first.
    if (asksUserToTypeCrew(payload.last_assistant_message)) return ownerHold(TYPED_CREW_REASON);
  }
  const mailHold = owner ? ownerHold : hold;
  if (!mail.failed && (owner !== null || session.stopBlocks < MAX_STOP_BLOCKS)) {
    // One read of the inbox serves the landed reply and the blockers.
    const inbox = mailQuietly(() => inboxSummary(ctx.mail), emptyInboxSummary());
    // A reply the item waited for has landed: the wait is over, and the turn is held so the reply
    // is read now, not after a turn that ends for nothing (SP2c §9).
    if (work && work.awaiting === "mail" && work.awaitingMessage && !active?.tampered) {
      const landed = inbox.messages.find((m) => m.replyTo === work.awaitingMessage);
      if (landed) {
        clearWait();
        return mailHold(
          `Crew: the reply to ${landed.replyTo} has landed (${landed.id} from ${landed.from.project}): read it with crew mail read ${landed.id} and go on; the wait is over.`,
        );
      }
    }
    // A blocker interrupts the end of the turn, once (SP2c §6: the doorbell, then the Stop hook names it).
    const blocker = inbox.blockers.find((b) => !b.noticedAt);
    if (blocker) {
      mailQuietly(() => markNoticed(ctx.mail, blocker.id, notes), undefined, notes);
      return mailHold(
        `Crew: blocker ${blocker.id} from ${blocker.from.project}: ${subjectQuoted(blocker.subject)}. Read it (crew mail read ${blocker.id}) and say it to the user before anything else.`,
      );
    }
  }
  // On OpenCode 2 a background role or command that ends wakes the session, so the owner's turn ends
  // while one is at work, the item's wait left as it is (item 2026-12-24-001, ADR 0042). The plugin
  // asks again at the wake time: what was awaited has not arrived, and the turn is held.
  const onOpencode = work?.persistent?.runtime === "opencode";
  if (owner && work && onOpencode && !active?.tampered) {
    const now = ctx.now?.() ?? new Date();
    const what = atWork(ctx, work, now);
    if (what && payload.quiet_over)
      return ownerHold(
        `Crew: 30 minutes passed and ${what} has not ended, as far as the crew was told. Do not launch it again while it runs: go on with what work ${work.id} needs meanwhile, or end the turn to keep waiting. A role can be asked how it stands through its session id.`,
      );
    if (what) {
      quiet = true;
      heldOpen = false;
      const left = Date.parse(work.persistent?.until ?? "") - now.getTime();
      return done({
        wakeAfterSeconds: Math.max(1, Math.ceil(Math.min(QUIET_MS, left) / 1000)),
        ...(notes.length ? { systemMessage: `Crew: ${notes.join("; ")}.` } : {}),
      });
    }
  }
  // The owner's role hold runs whether or not anyone watches (item 2026-12-18-001).
  if (owner && work && !onOpencode && work.awaiting === "role" && !active?.tampered) {
    const out = rolesOut(
      ctx.paths,
      ctx.sessionId,
      loadEvidence(ctx.paths, work.id).evidence.roles ?? [],
    );
    if (out.length)
      return ownerHold(
        `Crew: the Persistent mode holds this turn while the roles it launched have not all answered: ${rolesOutText(out)}. Wait for them inside this turn with crew await ${work.id} role --here, then read their answers and go on.`,
      );
  }
  // Where nobody watches, a role wait does not end the turn while a role this session launched has
  // not answered (finding 183): no next turn would come for its answer. One more hold under the
  // cap, after the mail's, asked only inside a role wait, so it replaces an end of the turn and
  // never a block; a log the engine cannot trust reads as no role out, and the turn ends as before.
  if (
    !owner &&
    work &&
    work.awaiting === "role" &&
    !active?.tampered &&
    session.stopBlocks < MAX_STOP_BLOCKS &&
    unwatched(ctx.headless, payload.permission_mode) !== null
  ) {
    const out = rolesOut(
      ctx.paths,
      ctx.sessionId,
      loadEvidence(ctx.paths, work.id).evidence.roles ?? [],
    );
    if (out.length)
      return hold(
        `Crew: nobody watches this session, and the roles it launched have not all answered: ${rolesOutText(out)}. A role wait does not end the turn here. Wait for them inside this turn with crew await ${work.id} role --here, then read their answers and go on.`,
      );
  }
  const current = computeFingerprint(ctx.paths.root, ctx.profile, work);
  const result = assessment();
  const proven = result?.verdict === "proven";
  // After a review that found a defect, who reviews now takes the place of a run of every gate (ADR 0041).
  const turn =
    work && result
      ? reviewsNow(
          ctx.paths,
          work,
          result.evidence,
          result.judgement,
          result.expected,
          result.currentFingerprint,
          ctx.policy,
        )
      : null;
  if (owner && work && result) {
    // A wait does not end the owner's turn: one with nothing out is spent with its pause, a reply
    // still due by mail is kept, and the rule's hold follows, the tree changed or not.
    const reason = result.unproven[0] ?? "not proven";
    if (work.awaiting !== null && work.awaiting !== "mail") clearWait(reason);
    const judgement = judgementAsk(work.id, result.unproven, turn);
    // Step 8: the ticks, on the missing list this hold names and the tree's fingerprint. A round
    // asked for on a block a round already solved, with nothing changed since, ends the mode (D-13).
    let step: { ask: string; round: BlockRound | null } | null = null;
    if (owner.kind === "owner")
      try {
        step = updateMode(ctx.paths, owner.id, (mode) => {
          mode.idle = progress(mode.idle, result.unproven, current, roundOpen(mode)).idle;
          if (!asksForRound(mode)) return { ask: "", round: null };
          const round = stalledRound(mode, result.unproven, current);
          return { ask: round ? "" : blockRoundAsk(owner.id, mode, result.unproven), round };
        });
      } catch {
        // the counts are written at the next hold; this hold stands without them
      }
    const round = step?.round;
    if (round) {
      const missing = result.unproven.join("; ");
      const exit = {
        at: nowIso(),
        kind: "needs the person" as const,
        reason: `${stalledText(round)}; missing: ${missing}`,
      };
      if (!noteExit(ctx.paths, owner.id, exit)) return ownerHold(INDEX_BUSY_HOLD);
      session.stopBlocks = 0;
      heldOpen = false;
      return release(
        {
          systemMessage: `Crew: the Persistent mode of ${owner.id} ended (needs the person): ${stalledText(round)}, which found: ${round.ruling?.rootCause}. The work is not proven. Missing: ${missing}. Once that is solved and the tree is committed, the person may turn the mode on again.${mailNote()}`,
        },
        result.unproven[0] ?? "not proven",
      );
    }
    return ownerHold(
      `Crew: the Persistent mode holds work ${work.id} until it is proven and committed on ${owner.branch}. Missing: ${result.unproven.join("; ")}. ${turn ? "Fix" : `Run crew gate run ${work.id} and fix`} what fails: a red is traced to its origin, never skipped, and a workaround is refused.${judgement}${step?.ask ?? ""}`,
    );
  }
  // With an active item whose base is known, the change is the item's own (finding 198): a
  // session's earlier item, proven and committed, counts nothing against the next. Where the base
  // cannot be read (no base commit, no git, an unavailable fingerprint) the rules below stand. A
  // tree over the walk's cap leaves the fingerprint unavailable too (the same cap), so an empty
  // list here is never a walk that read nothing.
  const itemChange =
    work?.baseCommit && current !== UNAVAILABLE && isGitRepo(ctx.paths.root)
      ? changedWatchedPaths(ctx.paths.root, ctx.profile, work).length > 0
      : null;
  const changed = work
    ? (itemChange ??
      // Without a usable baseline (the plugin was enabled mid-session, or the folder is too big to
      // fingerprint) only an unproven work item counts as a change.
      (session.baseline !== null && current !== UNAVAILABLE
        ? current !== session.baseline
        : !proven))
    : !noItemTurnEnds(ctx.paths, ctx.profile, session, current);
  if (!changed || proven) {
    session.stopBlocks = 0;
    return release(notes.length ? { systemMessage: `Crew: ${notes.join("; ")}.` } : {});
  }
  const missing = result
    ? result.unproven
    : ['no work item: start one with crew start "<request>"'];
  // The session's own engine run still going (finding 146): the turn ends once per run, nothing
  // recorded on the item and no wait spent; the next turn is held to the rule again.
  const running = work
    ? runPermit(ctx.paths, work.id, ctx.sessionId, session.runPermits ?? [])
    : null;
  if (running) {
    session.stopBlocks = 0;
    session.runPermits = [...(session.runPermits ?? []), running.startedAt];
    return done({
      systemMessage: `Crew: ${running.command} is still running (started ${running.startedAt}); the turn ends while it runs, and the next one is held to the Stop rule again.${mailNote()}`,
    });
  }
  // A release this session's script recorded (2026-11-01-003): every turn ends while its process
  // lives, the permit never spent, since the script's end record takes the pushed commit as the
  // session's baseline; read with no item alone, and the read removes what is dead, aged or malformed.
  const releasing = work ? null : releasePermit(ctx.paths, ctx.sessionId);
  if (releasing) {
    session.stopBlocks = 0;
    return done({
      systemMessage: `Crew: release ${releasing.version} is in progress (started ${releasing.startedAt}): the turn ends while its process lives; change no file, commit nothing and start no item until it ends: a failure before the push resets the tree, and a change before the push makes the final record refuse.${mailNote()}`,
    });
  }
  // The three waits (SP2c §9): the user, the roles, a reply. Each lets one turn end, with its notice.
  const what = work ? waitingPhrase(work) : null;
  if (work && what) {
    session.stopBlocks = 0;
    const reason = missing[0] ?? "not proven";
    return release(
      {
        systemMessage: `Crew: work ${work.id} ends this turn ${what} and is not proven (${reason}). The next turn is held to the Stop rule again.${mailNote()}`,
      },
      reason,
    );
  }
  if (session.stopBlocks >= MAX_STOP_BLOCKS) {
    // The turn ends unproven with nobody asked: the item says so (item 2026-12-18-002). The
    // fallback is the type's guard, since an unproven verdict always names a reason. The record is
    // information: any error of its write (a busy lock, a failed save) is passed over on purpose,
    // as hooks fail open, and the Stop answers as it would have.
    if (work && !active?.tampered) {
      try {
        noteUnprovenEnd(ctx.paths, work.id, { at: nowIso(), reason: missing[0] ?? "not proven" });
      } catch {
        // the record is information; the answer stands without it
      }
    }
    return done({
      systemMessage: `Crew: not proven after ${MAX_STOP_BLOCKS} attempts. ${missing.join("; ")}.${mailNote()}`,
    });
  }
  session.stopBlocks += 1;
  const gate = work ? `crew gate run ${work.id}` : 'crew start "<request>"';
  // The way out that costs no gate run is named here, where the agent reads when blocked
  // (finding 11 of the real-use phase: a third of the blocks were turns ending to ask or report).
  const wait = work
    ? ` To end the turn with a question for the user, run crew await ${work.id} user first; while the roles answer, crew await ${work.id} role; while a reply is due, crew await ${work.id} mail <message id>.`
    : "";
  // The message after the wait is the one read last (finding 196): a session that wrote its account
  // before the block ended on a thinner recap, so the account is asked for again there.
  const account = work
    ? " The message after the wait is the one the user reads last: give the whole account again there (what the report proves, what is not proven and why), never a pointer to an earlier message."
    : "";
  // A judgement reason is not cleared by another gate run, and a judgement gate is not skipped by
  // default: the way out is the roles and the record (review of SP2b, finding 2).
  const judgement = work ? judgementAsk(work.id, missing, turn) : "";
  // A blocked turn end is read by the model: what a role's stop could not save goes with it (`done`).
  return done(
    {
      decision: "block",
      reason: `Crew: watched source files changed and the work is not proven. Missing: ${missing.join("; ")}. ${turn ? "Fix" : `Run ${gate} and fix`} what fails: a red is traced to its origin, never skipped.${judgement}${wait}${account}${mailNote()}`,
    },
    true,
  );
}
