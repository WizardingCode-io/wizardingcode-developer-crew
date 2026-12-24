import type { MailContext } from "../mail.ts";
import type { CrewPaths } from "../paths.ts";
import type { OpenMode, Policy, Profile } from "../types.ts";

export interface HookPayload {
  session_id?: string;
  cwd?: string;
  hook_event_name?: string;
  source?: string;
  prompt?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  /** Claude Code's permission mode: default, acceptEdits, plan, auto, dontAsk or bypassPermissions. */
  permission_mode?: string;
  /** Claude Code's transcript of the session (item 2026-12-18-001: the owner's tokens). */
  transcript_path?: string;
  /**
   * OpenCode 2's token sum of the session and its children over the session's whole life, sent by
   * the plugin at a stop and after the shell call that turned the mode on; null when it could not
   * be read.
   */
  session_tokens?: number | null;
  /** Stop on Claude Code: the prompts the session has scheduled, each cut at 1000 characters. */
  session_crons?: unknown;
  /**
   * False on a prompt no person typed: the OpenCode plugin's own synthetic message, and one Claude
   * Code wrote itself (`readClaude`).
   */
  person?: boolean;
  stop_hook_active?: boolean;
  /**
   * True on the Stop OpenCode 2's plugin runs by itself, at the wake time an earlier Stop gave
   * (`wakeAfterSeconds`): no turn ended, and what the session waited for did not arrive.
   */
  quiet_over?: boolean;
  last_assistant_message?: string;
  /** SubagentStop and SubagentStart: the subagent's id and type (`plugin-name:agent-name` for a plugin agent; spike A4). */
  agent_id?: string;
  agent_type?: string;
  /** SubagentStop: the subagent's own transcript (JSONL). */
  agent_transcript_path?: string;
  /** PostToolUse: what the tool answered (Bash: `stdout`; Copilot's and OpenCode's adapters: `output`). */
  tool_response?: unknown;
}

export type HookResponse = Record<string, unknown>;

export interface HookContext {
  paths: CrewPaths;
  sessionId: string;
  profile: Profile;
  policy: Policy;
  tampered: boolean;
  /** A headless session (`CLAUDE_CODE_SESSION_ATTENDED=0`, as `claude -p` sets it): no prompt reaches a person. */
  headless: boolean;
  /** The mail identity of this project and agent (SP2c §6). */
  mail: MailContext;
  /** The message that opened this session, when mail did (`WIZARDINGCODE_CREW_MAIL_ID`; plan decision 4). */
  openedBy: string | null;
  /** The branch the opener made for this session (`WIZARDINGCODE_CREW_MAIL_BRANCH`): the one branch it may push, whatever HEAD says now. */
  openedBranch: string | null;
  /** The running journey this headless session belongs to (ADR 0020), by its worktree. */
  journeyId: string | null;
  /** How the opener let the session act (`WIZARDINGCODE_CREW_MAIL_MODE`): read-only sessions read and reply, nothing else. */
  openedMode: OpenMode | null;
  /** The environment the hook was given (SP6 Task 2): the plugin root and the home the pack discovery reads. */
  env: NodeJS.ProcessEnv;
  /** The clock the Persistent mode's bounds are read by (item 2026-12-18-001); the real one when absent. */
  now?: () => Date;
  /** The owner's token sum at a Stop: a number, null when it cannot be read, undefined with no reader. */
  tokens?: (payload: HookPayload) => number | null | undefined;
}
