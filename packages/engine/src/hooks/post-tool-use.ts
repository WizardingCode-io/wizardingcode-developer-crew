import { ownerLive, readIndex, updateMode, writeIndex } from "../persistent.ts";
import { liveSessions, loadState, sessionState, updateSession } from "../state.ts";
import { openItems } from "../work.ts";
import { takeNotices } from "./notices.ts";
import { sessionSpent } from "./persistent-stop.ts";
import { startsItem, startsItemAlone } from "./pre-tool-use.ts";
import type { HookContext, HookPayload, HookResponse } from "./types.ts";

/**
 * The item a crew start made becomes the session's own (session lanes, AC-2, the security lead's
 * R-1; triage L2): the id the command printed (`started <id>`), taken only when the command is one
 * crew start and nothing else (`startsItemAlone`) and its output holds exactly one started line,
 * and only when the engine's state says that id is an open item of this checkout, created at or
 * after the start's PreToolUse and held by no other live session.
 */
function claimStarted(ctx: HookContext, command: string, output: string): void {
  const start = loadState(ctx.paths).sessions[ctx.sessionId];
  const since = start?.startAt;
  if (!since) return;
  const printed = [...output.matchAll(/^started (\S+)/gm)].map((m) => m[1]);
  const id = startsItemAlone(command) && printed.length === 1 ? printed[0] : undefined;
  const work = id ? openItems(ctx.paths).find((w) => w.id === id) : undefined;
  const held =
    !!work &&
    Object.entries(liveSessions(ctx.paths)).some(
      ([sid, s]) => sid !== ctx.sessionId && s.item === work.id,
    );
  updateSession(ctx.paths, ctx.sessionId, (session) => {
    if (work && work.id !== start.startActive && work.createdAt >= since && !held)
      session.item = work.id;
    delete session.startAt;
    delete session.startActive;
  });
}

/**
 * The Persistent mode a crew persistent on started becomes this session's (item 2026-12-18-001), as
 * a crew start's item does: the id the command printed (`persistent on <id> until <time>`),
 * one such line alone, a mode the index names on for that id, turned on at or after the command's
 * PreToolUse (a takeover keeps the mode's start), and owned by no other live session. The owner
 * is saved before the tokens are read, since a long transcript can pass the hook's bound. The
 * count starts from what the session has spent so far and keeps what an earlier owner spent; with
 * nothing read the session's whole sum counts, which ends the mode earlier and never later.
 */
function claimPersistent(ctx: HookContext, payload: HookPayload): void {
  const since = loadState(ctx.paths).sessions[ctx.sessionId]?.persistentAt;
  if (!since) return;
  const output = printedBy(payload.tool_response);
  const printed = [...output.matchAll(/^persistent on (\S+) until \S+$/gm)].map((m) => m[1]);
  const id = printed.length === 1 ? printed[0] : undefined;
  const index = readIndex(ctx.paths);
  const held =
    !!index?.owner &&
    index.owner !== ctx.sessionId &&
    ownerLive(ctx.paths, index.item, index.owner);
  if (id && index?.on && index.item === id && !held) {
    const bound = updateMode(ctx.paths, id, (mode) => {
      if (!mode.on || (mode.onAt ?? mode.startedAt) < since) return false;
      mode.owner = ctx.sessionId;
      mode.tokensFrom = -mode.tokens.sum;
      return { startedAt: mode.startedAt, earlier: mode.tokens.sum };
    });
    if (bound) {
      const indexed = (tokensFrom: number) =>
        writeIndex(ctx.paths, (i) =>
          i && i.item === id
            ? {
                ...i,
                owner: ctx.sessionId,
                ...(i.guard ? { guard: { ...i.guard, tokensFrom } } : {}),
              }
            : i,
        );
      if (!indexed(-bound.earlier)) {
        // The Stop reads the index: an owner on the item alone would read as bound and hold nothing.
        updateMode(ctx.paths, id, (mode) => {
          mode.owner = null;
        });
        return;
      }
      const spent = sessionSpent(ctx, payload, bound.startedAt, id);
      if (typeof spent === "number") {
        const tokensFrom = spent - bound.earlier;
        updateMode(ctx.paths, id, (mode) => {
          mode.tokensFrom = tokensFrom;
        });
        indexed(tokensFrom);
      }
    }
  }
  updateSession(ctx.paths, ctx.sessionId, (session) => {
    delete session.persistentAt;
  });
}

/** What a tool's answer printed: Claude Code's Bash `stdout`, an adapter's `output`, or the answer itself when it is text. */
function printedBy(response: unknown): string {
  if (typeof response === "string") return response;
  const { stdout, output } = (response ?? {}) as { stdout?: unknown; output?: unknown };
  return typeof stdout === "string" ? stdout : typeof output === "string" ? output : "";
}

/**
 * After a tool call: the notices the roles' stops left for this session, printed once as context
 * the model reads, and nothing else. The plugin runs it after Agent, Bash, Write and Edit, the
 * tools a lead uses between launching the roles and recording their answers.
 */
export function onPostToolUse(ctx: HookContext, payload: HookPayload = {}): HookResponse {
  // A subagent's own tool calls run this hook too, under the parent's session id with the agent's
  // id beside it: the notices are the lead's, and a sibling role still running must not take them
  // (risk review, round 12).
  if (payload.agent_id) return {};
  const command = payload.tool_input?.command;
  if (
    payload.tool_name === "Bash" &&
    typeof command === "string" &&
    /\bpersistent\b/.test(command)
  ) {
    try {
      claimPersistent(ctx, payload);
    } catch {
      // no claim: the mode has no owner until the person runs the command again
    }
  }
  if (payload.tool_name === "Bash" && typeof command === "string" && startsItem(command)) {
    try {
      claimStarted(ctx, command, printedBy(payload.tool_response));
    } catch {
      // no claim: the session holds no item
    }
  }
  // The hook runs after most tool calls: with nothing pending, nothing is written and no lock taken.
  if (!sessionState(loadState(ctx.paths), ctx.sessionId).notices?.length) return {};
  const notices = updateSession(ctx.paths, ctx.sessionId, takeNotices);
  if (!notices.length) return {};
  return {
    hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: notices.join(" ") },
  };
}
