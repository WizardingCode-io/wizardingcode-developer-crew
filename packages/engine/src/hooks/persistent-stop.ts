import { readdirSync } from "node:fs";
import { join } from "node:path";
import { loadEvidence } from "../evidence.ts";
import {
  changedProtected,
  expired,
  noteExit,
  OWNER_MODES,
  readIndex,
  transcriptTokens,
  updateMode,
  writeIndex,
} from "../persistent.ts";
import { pluginRoot } from "../runtimes.ts";
import { loadState, type SessionState } from "../state.ts";
import type { ExitKind, PersistentIndex, PersistentMode } from "../types.ts";
import { loadWork } from "../work.ts";
import { gitRun } from "../worktree.ts";
import type { HookContext, HookPayload } from "./types.ts";

/**
 * What the Persistent mode (item 2026-12-18-001) makes of a Stop, before any rule runs:
 * - `none`: the Stop is not the owner's, or no mode is on; release 1.0.5's rule runs;
 * - `owner`: the owner's Stop with the mode still on after steps 1 to 4; the owner's rule runs;
 * - `ended`: one of steps 1 to 4 ended the mode; release 1.0.5's rule runs, with `note` said;
 * - `busy`: an exit that ends the mode could not write the index; the owner is held.
 */
export type OwnerGate =
  | { kind: "none" }
  | { kind: "owner"; id: string; branch: string }
  | { kind: "ended"; note: string }
  | { kind: "busy"; reason: string };

/**
 * The owner's token sum since the mode's start (spec, "Tokens"), what `sessionSpent` reads less
 * what it stood at when the owner was bound. Null when it cannot be read; undefined when the
 * runtime gives none.
 */
function ownerTokens(
  ctx: HookContext,
  payload: HookPayload,
  mode: Pick<PersistentMode, "startedAt" | "tokensFrom">,
  id: string,
): number | null | undefined {
  const spent = sessionSpent(ctx, payload, mode.startedAt, id);
  return typeof spent === "number" ? spent - (mode.tokensFrom ?? 0) : spent;
}

/**
 * What the session has spent: OpenCode 2's plugin sends the sum of its whole life; on Claude Code,
 * from `startedAt` on, its transcript, its subagents' transcripts beside it but those of agents
 * filed as crew roles, and the crew roles' tokens recorded.
 */
export function sessionSpent(
  ctx: HookContext,
  payload: HookPayload,
  startedAt: string,
  id: string,
): number | null | undefined {
  if (payload.session_tokens !== undefined) return payload.session_tokens;
  if (!payload.transcript_path) return undefined;
  const own = transcriptTokens(payload.transcript_path, startedAt);
  if (own === null) return null;
  const roles = loadEvidence(ctx.paths, id).evidence.roles ?? [];
  const filed = new Set(roles.map((r) => r.agentId).filter((a): a is string => !!a));
  let sum = own;
  const dir = join(payload.transcript_path.replace(/\.jsonl$/, ""), "subagents");
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    names = [];
  }
  for (const name of names) {
    const agent = /^agent-(.+)\.jsonl$/.exec(name)?.[1];
    if (!agent || filed.has(agent)) continue;
    const spent = transcriptTokens(join(dir, name), startedAt);
    if (spent === null) return null;
    sum += spent;
  }
  const from = Date.parse(startedAt);
  for (const r of roles) if (Date.parse(r.at) >= from) sum += r.tokens ?? 0;
  return sum;
}

/** The reason an owner hold gives while an exit waits for the index's lock. */
export const INDEX_BUSY_HOLD =
  "Crew: the mode's index is busy (its lock is held), so the Persistent mode's exit is written at the next hold; go on with the item meanwhile.";

/**
 * Steps 1 to 4 of the spec's "The Stop rule under the mode", in that order: a hand-edited item, a
 * protected file changed, a bound reached, a permission mode that can stall the run unseen. Each
 * ends the mode through `noteExit`, which writes the index first.
 */
export function ownerGate(
  ctx: HookContext,
  payload: HookPayload,
  session: SessionState,
  now: Date,
): OwnerGate {
  const index = readIndex(ctx.paths);
  if (!index?.on || index.owner !== ctx.sessionId) return { kind: "none" };
  // A learned item leaves the active slot before the mode's end is recorded: with no item active
  // the mode's own is still judged. Another active item is release 1.0.5's rule.
  const id = index.item;
  const active = loadState(ctx.paths).active;
  if (active !== null && active !== id) return { kind: "none" };
  const end = (kind: ExitKind, reason: string): OwnerGate =>
    noteExit(ctx.paths, id, { at: now.toISOString(), kind, reason })
      ? { kind: "ended", note: `the Persistent mode of ${id} ended: ${kind} (${reason})` }
      : { kind: "busy", reason: INDEX_BUSY_HOLD };
  // Off the mode's branch the item's file is the other branch's (it is tracked by git), which reads
  // as hand-edited or carries no record: the branch is read before step 1, so a checkout is a hold
  // to return, never a tampering. The index's deadline still bounds the run there.
  let head: string | null;
  try {
    head = gitRun(ctx.paths.root, "rev-parse", "--abbrev-ref", "HEAD");
  } catch {
    head = null;
  }
  if (head !== `crew/${id}`) return awayGate(ctx, payload, session, now, index, id);
  const { work, tampered } = loadWork(ctx.paths, id);
  if (tampered) return end("tampered", "the item");
  const mode = work?.persistent;
  // The item's file is tracked by git: on the branch it may still carry no record (a checkout
  // that brought another copy). The index wins (spec, "The record"), as off the branch.
  if (!mode?.on && !mode?.endedAt) return awayGate(ctx, payload, session, now, index, id);
  if (!mode.on || work?.abandoned) return { kind: "none" };
  return boundsGate(ctx, payload, session, now, id, {
    source: {
      hashes: mode.hashes,
      startedAt: mode.startedAt,
      until: mode.until,
      maxTokens: mode.maxTokens,
      runtime: mode.runtime,
      tokens: mode.tokens,
      tokensFrom: mode.tokensFrom,
    },
    saveTokens: (tokens) =>
      updateMode(ctx.paths, id, (m) => {
        m.tokens = tokens;
      }),
    end,
    held: { kind: "owner", id, branch: mode.branch },
  });
}

/** What steps 2 to 4 read: the item's mode on its branch, the index's guard off it. */
interface BoundsSource {
  hashes: Record<string, string>;
  startedAt: string;
  until: string;
  maxTokens?: number;
  runtime: PersistentMode["runtime"];
  tokens: { sum: number; unreadableSince?: string };
  tokensFrom?: number;
}

/**
 * Steps 2 to 4 of the spec's "The Stop rule under the mode", one rule whatever their source: a
 * protected file changed, a bound reached (the token sum read first, a reader that fails keeping
 * the last sum and saying since when), a permission mode that can stall the run unseen.
 */
function boundsGate(
  ctx: HookContext,
  payload: HookPayload,
  session: SessionState,
  now: Date,
  id: string,
  how: {
    source: BoundsSource;
    saveTokens: (tokens: BoundsSource["tokens"]) => unknown;
    end: (kind: ExitKind, reason: string) => OwnerGate;
    held: OwnerGate;
  },
): OwnerGate {
  const { source, end } = how;
  const changed = changedProtected(source.hashes, {
    root: ctx.paths.root,
    home: ctx.env.HOME,
    plugin: pluginRoot(),
    pathEnv: ctx.env.PATH,
  });
  if (changed.length) return end("tampered", changed.join(", "));
  let read: number | null | undefined;
  try {
    read = ctx.tokens ? ctx.tokens(payload) : ownerTokens(ctx, payload, source, id);
  } catch {
    read = null;
  }
  // OpenCode 2's plugin sends a sum or null at every stop of a mode it found: none is not a reading.
  if (read === undefined && source.runtime === "opencode") read = null;
  const last = source.tokens;
  const tokens =
    read === undefined
      ? last
      : read === null
        ? { sum: last.sum, unreadableSince: last.unreadableSince ?? now.toISOString() }
        : { sum: read };
  if (read !== undefined) {
    try {
      how.saveTokens(tokens);
    } catch {
      // written at the next hold; the bounds below read this one
    }
  }
  const bound = expired({ until: source.until, maxTokens: source.maxTokens, tokens }, now);
  if (bound)
    return end(bound, bound === "deadline" ? source.until : `${tokens.sum} of ${source.maxTokens}`);
  if (source.runtime === "claude-code") {
    const permission = payload.permission_mode ?? session.permissionMode;
    if (permission !== undefined && !OWNER_MODES.includes(permission))
      return end("permission mode", permission);
  }
  return how.held;
}

/**
 * Steps 2 to 4 off the mode's branch, where the item's tracked file is the other branch's copy:
 * read from the index's guard, with each exit written to the index alone. A session that cannot
 * return to the branch is still bounded by its ceiling, its protected files and its permission
 * mode, not by its deadline alone. An index with no guard (written before it) bounds by the deadline.
 */
function awayGate(
  ctx: HookContext,
  payload: HookPayload,
  session: SessionState,
  now: Date,
  index: PersistentIndex,
  id: string,
): OwnerGate {
  const end = (kind: ExitKind, reason: string): OwnerGate =>
    noteExit(ctx.paths, id, { at: now.toISOString(), kind, reason }, { indexOnly: true })
      ? { kind: "ended", note: `the Persistent mode of ${id} ended: ${kind} (${reason})` }
      : { kind: "busy", reason: INDEX_BUSY_HOLD };
  const held: OwnerGate = { kind: "owner", id, branch: `crew/${id}` };
  const guard = index.guard;
  if (!guard) {
    if (Date.parse(index.until) <= now.getTime()) return end("deadline", index.until);
    return held;
  }
  return boundsGate(ctx, payload, session, now, id, {
    source: { ...guard, until: index.until, tokens: guard.tokens ?? { sum: 0 } },
    saveTokens: (tokens) =>
      writeIndex(ctx.paths, (i) =>
        i && i.item === id && i.guard ? { ...i, guard: { ...i.guard, tokens } } : i,
      ),
    end,
    held,
  });
}
