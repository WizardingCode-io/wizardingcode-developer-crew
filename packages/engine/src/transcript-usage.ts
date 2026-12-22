/**
 * The tokens a Claude Code transcript line spent, read the one way the engine reads them (finding
 * #27): input, output and cache written; a cache read is not spent. Shared by a role's record
 * (`hooks/subagent-stop.ts`) and the Persistent mode's sum (item 2026-12-18-001).
 */
export const SPENT = ["input_tokens", "output_tokens", "cache_creation_input_tokens"];

export type UsageLine = {
  type?: string;
  requestId?: string;
  timestamp?: string;
  message?: { usage?: Record<string, unknown> };
};

/** The tokens an assistant line's usage spent, or null for a line with none. */
export function usageOf(line: UsageLine): number | null {
  const usage = line.type === "assistant" ? line.message?.usage : undefined;
  if (!usage) return null;
  let spent = 0;
  for (const field of SPENT) if (typeof usage[field] === "number") spent += usage[field] as number;
  return spent;
}
