import { checkPath } from "./analysis.ts";
import { errorText, readText } from "./fs.ts";
import { confinedDocument } from "./source.ts";
import { termsRefusal } from "./source-terms.ts";

/** One line of the researcher's `## What the documentation says`: the source, the quote, the claim it supports. */
export interface Fact {
  id: string;
  source: string;
  quote: string;
  claim: string;
}

const SECTION = /^##\s+What the documentation says\s*$/m;
const LINE = /^-\s+(.+?)\s+·\s+["“”](.+?)["“”]\s+·\s+(.+?)\s*$/;

/**
 * The facts of a researcher file with their 1-based lines, `F-1` on: the lines of the first
 * documentation section that parse, a line that does not parse skipped. The one walk both readers
 * share (item 2026-11-29-001), so an id and its line never drift apart.
 */
function factsWithLines(text: string): (Fact & { line: number })[] {
  const facts: (Fact & { line: number })[] = [];
  const lines = text.split("\n");
  const start = lines.findIndex((l) => SECTION.test(l));
  if (start === -1) return facts;
  for (let i = start + 1; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    if (/^##\s/.test(raw)) break;
    const m = LINE.exec(raw.trim());
    if (!m?.[1] || !m[2] || !m[3]) continue;
    facts.push({
      id: `F-${facts.length + 1}`,
      source: m[1],
      quote: m[2],
      claim: m[3],
      line: i + 1,
    });
  }
  return facts;
}

/** The id of each fact by its line, so a mark `[R<n>]` finds the verification of the fact on line n. */
export function factIdsByLine(text: string): Map<number, string> {
  return new Map(factsWithLines(text).map((f) => [f.line, f.id]));
}

/** The facts of a researcher file, `F-1` on; a line that does not parse is skipped. */
export function parseFacts(text: string): Fact[] {
  return factsWithLines(text).map(({ line: _line, ...fact }) => fact);
}

export interface FetchOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

const TEXT_TYPES = /^(?:text\/|application\/json|application\/xhtml\+xml)/i;
/** The content types whose text is a page's markup, read by its visible text (finding 253). */
const HTML_TYPES = /^(?:text\/html|application\/xhtml\+xml)\b/i;
const MAX_HOPS = 3;

/**
 * A URL the engine may fetch for a role's text (security review of SP3 Task 6): http(s), no
 * userinfo, never a link-local or a cloud-metadata host. A loopback or private LAN host is
 * allowed (an internal wiki is a legitimate citation). Null when allowed, else the reason.
 */
export function urlRefusal(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "not a URL";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "not http(s)";
  if (url.username || url.password) return "userinfo";
  // The host as written, or in another spelling of the same address (security review, delivery
  // round 1): brackets and a trailing dot removed, an IPv4-mapped IPv6 form (`::ffff:a9fe:a9fe`
  // is 169.254.169.254) read through, the IPv6 link-local block (fe80::/10) refused as a whole.
  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  const mapped = host.startsWith("::ffff:") ? host.slice("::ffff:".length) : null;
  const linkLocalV4 = (h: string) => /^169\.254\./.test(h) || /^a9fe:/.test(h);
  if (
    host === "metadata.google.internal" ||
    host === "fd00:ec2::254" ||
    linkLocalV4(host) ||
    (mapped !== null && linkLocalV4(mapped)) ||
    /^fe[89ab][0-9a-f]:/.test(host)
  )
    return `refused host ${host}`;
  return null;
}

/**
 * The text of a source (decision 10): an http(s) URL fetched with no header of the user's, a
 * timeout, a byte cap, a text content type and the redirects followed by hand with every hop
 * checked; or a path under the root that git tracks, read as a request document is. The
 * researcher's text is a role's: nothing of the user travels with the request.
 */
export async function fetchSource(
  source: string,
  root: string,
  options: FetchOptions = {},
): Promise<{ text: string; html?: true } | { refused: string }> {
  if (/^https?:\/\//i.test(source)) {
    const doFetch = options.fetch ?? fetch;
    const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
    let url = source;
    for (let hop = 0; ; hop++) {
      const bad = urlRefusal(url) ?? termsRefusal(url);
      if (bad) return { refused: `${source}: ${bad}` };
      let response: Response;
      try {
        response = await doFetch(url, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(options.timeoutMs ?? 15000),
        });
      } catch (error) {
        return { refused: `${source}: ${errorText(error)}` };
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location || hop >= MAX_HOPS) return { refused: `${source}: ${response.status}` };
        try {
          url = new URL(location, url).toString();
        } catch {
          return { refused: `${source}: not a URL` };
        }
        continue;
      }
      if (response.status < 200 || response.status >= 300)
        return { refused: `${source}: ${response.status}` };
      const type = response.headers.get("content-type") ?? "";
      if (!TEXT_TYPES.test(type))
        return { refused: `${source}: not a text source (${type || "unknown"})` };
      let text: string;
      try {
        text = await response.text();
      } catch (error) {
        return { refused: `${source}: ${errorText(error)}` };
      }
      const cut = text.length > maxBytes ? text.slice(0, maxBytes) : text;
      return HTML_TYPES.test(type) ? { text: cut, html: true } : { text: cut };
    }
  }
  if (checkPath(root, source) !== null) return { refused: `${source}: not a tracked file` };
  const file = confinedDocument(root, source);
  if ("refused" in file) return { refused: `${source}: not a tracked file` };
  const read = readText(file.file) ?? "";
  return /\.x?html?$/i.test(source) ? { text: read, html: true } : { text: read };
}

/**
 * The characters verify folds before it looks for a quote (item 2026-12-02-006): `normalise` and
 * `withoutQuotes` fold through this one table, so a quote verify finds is the quote the base masks.
 */
export const QUOTE_FOLD: Readonly<Record<string, string>> = Object.fromEntries([
  ...[..."“”„«»"].map((c) => [c, '"']),
  ...[..."‘’‚"].map((c) => [c, "'"]),
  ...[..."‐‑‒–—−"].map((c) => [c, "-"]),
]);

const fold = (c: string): string => QUOTE_FOLD[c] ?? c;

function normalise(text: string): string {
  return [...text].map(fold).join("").replace(/\s+/g, " ").trim();
}

const EXCERPT = 300;

/** Whether the source holds the quote (whitespace, quotes and dashes normalised), with the 600 characters around the first match; an HTML source (`html`, from its content type or its file's name) is read by its visible text alone (finding 253). */
export function findQuote(quote: string, text: string, html = false): { excerpt: string } | null {
  const needle = normalise(quote);
  if (!needle) return null;
  return excerptOf(needle, normalise(html ? visibleText(text) : text));
}

function excerptOf(needle: string, hay: string): { excerpt: string } | null {
  const at = hay.indexOf(needle);
  if (at === -1) return null;
  const from = Math.max(0, at - EXCERPT);
  const to = Math.min(hay.length, at + needle.length + EXCERPT);
  return { excerpt: hay.slice(from, to) };
}

/** The tags that open a new block on the page: each stands as a space, every other tag as nothing. */
const BLOCK_TAG =
  /^(?:address|article|aside|blockquote|br|dd|details|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)$/i;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  copy: "©",
  reg: "®",
  trade: "™",
};

/**
 * The text a reader sees of an HTML page (finding 253): comments, `<script>` and `<style>` dropped
 * with their content, a block tag read as a space and any other tag as nothing, then the named,
 * decimal and hex entities decoded; an entity it does not know is left as written.
 */
export function visibleText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, " ")
    .replace(/<\/?([a-z][a-z0-9-]*)\b[^>]*>/gi, (_tag, name: string) =>
      BLOCK_TAG.test(name) ? " " : "",
    )
    .replace(/<![^>]*>/g, " ")
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (entity, dec, hex, name) => {
      if (name !== undefined) return NAMED_ENTITIES[name.toLowerCase()] ?? entity;
      const code = dec !== undefined ? Number(dec) : Number.parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    });
}

/** A letter or a digit: a quote matches only where neither neighbour is one. */
const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * The text with each quote replaced by its mark (item 2026-12-02-006): matched as verify matches it
 * (the same fold, whitespace runs collapsed), ignoring case, at word boundaries, longest quote first,
 * no two overlapping; a quote of fewer than two words is left, so a one-word quote masks no claim's
 * own words. `count` is the number of spans replaced.
 */
export function withoutQuotes(
  text: string,
  quotes: readonly { quote: string; mark: string }[],
): { text: string; count: number } {
  // The folded text, lowercased per source character, each folded character's index in the original.
  let folded = "";
  const index: number[] = [];
  let i = 0;
  for (const ch of text) {
    const at = i;
    i += ch.length;
    if (/\s/.test(ch)) {
      if (folded.endsWith(" ")) continue;
      folded += " ";
      index.push(at);
      continue;
    }
    for (const unit of fold(ch).toLowerCase()) {
      folded += unit;
      index.push(at);
    }
  }
  const wanted = quotes
    .map((q) => ({ needle: normalise(q.quote).toLowerCase(), mark: q.mark }))
    .filter((q) => q.needle.split(" ").length >= 2)
    .sort((a, b) => b.needle.length - a.needle.length);
  const kept: { start: number; end: number; mark: string }[] = [];
  for (const { needle, mark } of wanted) {
    for (let from = folded.indexOf(needle); from !== -1; from = folded.indexOf(needle, from + 1)) {
      const end = from + needle.length;
      if (WORD_CHAR.test(folded[from - 1] ?? "") || WORD_CHAR.test(folded[end] ?? "")) continue;
      if (kept.some((k) => from < k.end && end > k.start)) continue;
      kept.push({ start: from, end, mark });
    }
  }
  kept.sort((a, b) => b.start - a.start);
  let out = text;
  for (const k of kept) {
    const startAt = index[k.start] ?? 0;
    const last = index[k.end - 1] ?? startAt;
    const endAt =
      last + (text.codePointAt(last) !== undefined && text.codePointAt(last)! > 0xffff ? 2 : 1);
    out = out.slice(0, startAt) + k.mark + out.slice(endAt);
  }
  return { text: out, count: kept.length };
}
