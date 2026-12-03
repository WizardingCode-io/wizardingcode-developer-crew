// Item 2026-12-03-002: the researcher's browser, confined (the researchers' definition,
// docs/specs/2026-11-15-researchers-team-design.md, line 427). Playwright MCP has no read-only mode and
// "is not a security boundary"; the hook gives the researcher an allowlist of the tools that read and
// capture at 0.0.86, so a tool a later version adds is denied until it is read; no file name of its
// choosing; no script URL. For every caller, no browser call carries a site whose terms forbid
// automated reading. A redirect or a followed link is not seen here: the role file names that limit.

import { termsRefusal } from "../source-terms.ts";

/** The researcher's browser tools at Playwright MCP 0.0.86: reading, capturing and moving through a page. */
export const BROWSER_ALLOWED: readonly string[] = [
  "browser_navigate",
  "browser_navigate_back",
  "browser_tabs",
  "browser_snapshot",
  "browser_take_screenshot",
  "browser_find",
  "browser_wait_for",
  "browser_click",
  "browser_hover",
  "browser_press_key",
  "browser_select_option",
  "browser_type",
  "browser_fill_form",
  "browser_handle_dialog",
  "browser_resize",
  "browser_close",
  "browser_console_messages",
  "browser_network_requests",
  "browser_network_request",
];

/** The tools whose string values are read as addresses the server opens, a scheme-less one with https. */
const NAVIGATING = new Set(["browser_navigate", "browser_tabs"]);

/** The tool of a Playwright MCP server a name calls (`mcp__playwright__x`, `mcp__plugin_p_playwright__x`), or null. */
export function browserTool(name: string): string | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  return m && m[1]?.includes("playwright") ? (m[2] ?? null) : null;
}

/** Every string value of an input, at any depth. */
function stringsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (value && typeof value === "object") return Object.values(value).flatMap(stringsOf);
  return [];
}

/**
 * A value as the URL parser reads it (WHATWG, and Chromium's): leading and trailing C0 controls and
 * spaces stripped, and every tab and line break removed, so `\u0001javascript:` reads as `javascript:`.
 */
export function asUrlParserReads(value: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the C0 controls are what the URL parser strips.
  return value.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "").replace(/[\t\n\r]/g, "");
}

/**
 * The address the server opens for a navigate or tabs value, read by the same parser: the folded value
 * as a URL, or with https in front where it is not one (`reddit.com/r/x y`, `https:reddit.com`,
 * `https:\\reddit.com` are all Reddit to it). Null where neither parses.
 */
export function navigationTarget(text: string): URL | null {
  const value = asUrlParserReads(text);
  if (!value) return null;
  try {
    return new URL(value);
  } catch {
    try {
      return new URL(`https://${value}`);
    } catch {
      return null;
    }
  }
}

/** For any caller: a site whose terms forbid automated reading, in any string of the call's input. */
export function browserNavigationRefusal(tool: string, input: unknown): string | null {
  for (const text of stringsOf(input)) {
    const folded = asUrlParserReads(text);
    const candidates: string[] = [...(folded.match(/https?:\/\/[^\s"'<>]+/gi) ?? [])];
    if (NAVIGATING.has(tool)) {
      const target = navigationTarget(folded);
      if (target && /^https?:$/.test(target.protocol)) candidates.push(target.href);
    }
    for (const url of candidates) {
      const refused = termsRefusal(url);
      if (refused) return refused;
    }
  }
  return null;
}

export const RESEARCHER_BROWSER_REFUSAL = `the researcher's browser reads and captures only: ${BROWSER_ALLOWED.join(", ")}; no file name of its own, and no address but http(s) or about:blank`;

/** For the researcher: a tool off the allowlist, a file name, or a navigation to a scheme other than http(s). */
export function researcherBrowserRefusal(tool: string, input: unknown): string | null {
  if (!BROWSER_ALLOWED.includes(tool)) return RESEARCHER_BROWSER_REFUSAL;
  if (input && typeof input === "object" && "filename" in input) return RESEARCHER_BROWSER_REFUSAL;
  if (NAVIGATING.has(tool))
    for (const text of stringsOf(input)) {
      const target = navigationTarget(text);
      if (target && !/^https?:$/.test(target.protocol) && target.href !== "about:blank")
        return RESEARCHER_BROWSER_REFUSAL;
    }
  return null;
}
