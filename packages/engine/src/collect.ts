// Item 2026-12-03-001: the researcher's collection scripts (the researchers' definition,
// docs/specs/2026-11-15-researchers-team-design.md, section 6 and the open item at line 426). One query
// goes to one declared source: the engine builds the URL on the source's own host, follows no
// redirect, reads only the source's declared key and sends it in a header, and the answer is written
// in the item's folder. The query's pieces must be pieces of the item's request, which the user wrote.
// Stack Exchange is left out: its API's page could not be quoted (the item's conclave/researcher.md).

export interface CollectSource {
  name: string;
  host: string;
  /** The URL for one query, the query placed as one encoded value. */
  url: (query: string) => string;
  /** The environment variable of the source's optional key, sent as `Authorization: Bearer`. */
  key?: string;
  /** Seconds between two requests of one item, where the source's terms set a pace. */
  paceSeconds?: number;
}

const enc = encodeURIComponent;

export const COLLECT_SOURCES: readonly CollectSource[] = [
  {
    name: "hn",
    host: "hn.algolia.com",
    url: (q) => `https://hn.algolia.com/api/v1/search?query=${enc(q)}`,
  },
  {
    name: "arxiv",
    host: "export.arxiv.org",
    // "make no more than one request every three seconds" (the Terms of Use for arXiv APIs).
    url: (q) =>
      `https://export.arxiv.org/api/query?search_query=${enc(
        q
          .split(/\s+/)
          .filter(Boolean)
          .map((w) => `all:${w}`)
          .join(" AND "),
      )}`,
    paceSeconds: 3,
  },
  {
    name: "crossref",
    host: "api.crossref.org",
    // No `mailto`: it would send the user's address.
    url: (q) => `https://api.crossref.org/works?query=${enc(q)}`,
  },
  {
    name: "openalex",
    host: "api.openalex.org",
    url: (q) => `https://api.openalex.org/works?search=${enc(q)}`,
    key: "OPENALEX_API_KEY",
  },
  {
    name: "endoflife",
    host: "endoflife.date",
    url: (q) => `https://endoflife.date/api/v1/products/${enc(q)}`,
  },
  {
    name: "wayback",
    host: "archive.org",
    url: (q) => `https://archive.org/wayback/available?url=${enc(q)}`,
  },
];

export const COLLECT_NAMES = COLLECT_SOURCES.map((s) => s.name);

/** The largest answer kept; a larger one is refused whole, since a cut body is half a document. */
export const COLLECT_MAX_BYTES = 2 * 1024 * 1024;
export const COLLECT_TIMEOUT_MS = 15_000;

const ALLOWED = /^[\p{L}\p{N} .-]+$/u;
const SLUG = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;

/** The runs of letters and digits of a text, of any length, case folded. */
export const piecesOf = (text: string): string[] =>
  text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export type Built =
  | { ok: true; source: CollectSource; url: string; headers: Record<string, string> }
  | { ok: false; reason: string };

/** The request for one query, or why there is none. Reads only the source's own key. */
export function collectRequest(
  name: string,
  query: string,
  env: Record<string, string | undefined>,
): Built {
  const source = COLLECT_SOURCES.find((s) => s.name === name);
  if (!source)
    return {
      ok: false,
      reason: `no collect source ${name}: the sources are ${COLLECT_NAMES.join(", ")}`,
    };
  if (name === "endoflife" && !SLUG.test(query))
    return {
      ok: false,
      reason: "an endoflife query is one product slug: letters and digits joined by . _ or -",
    };
  const headers: Record<string, string> = {};
  const key = source.key ? env[source.key] : undefined;
  if (key) headers.authorization = `Bearer ${key}`;
  return { ok: true, source, url: source.url(query.trim()), headers };
}

/** Why a query may not leave the machine whatever the user agrees: a character outside the set. */
export function queryCharRefusal(query: string): string | null {
  return query.trim() && ALLOWED.test(query)
    ? null
    : "a collect query holds only letters, digits, spaces, - and .";
}

/** The query's pieces that are not pieces of the item's request, which the user wrote. */
export function piecesOutside(query: string, request: string): string[] {
  const known = new Set(piecesOf(request));
  return [...new Set(piecesOf(query).filter((p) => !known.has(p)))];
}

export type Fetched =
  | { ok: true; status: number; contentType: string; body: string }
  | { ok: false; reason: string };

/** One GET with no redirect followed, bounded in time and read as a stream up to the cap. */
export async function collectFetch(
  url: string,
  headers: Record<string, string>,
  doFetch: typeof fetch = fetch,
): Promise<Fetched> {
  let res: Response;
  try {
    res = await doFetch(url, {
      method: "GET",
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(COLLECT_TIMEOUT_MS),
    });
  } catch (e) {
    return { ok: false, reason: `the request failed: ${(e as Error).message}` };
  }
  if (res.status >= 300 && res.status < 400)
    return {
      ok: false,
      reason: `the source answered a redirect (${res.status}); no redirect is followed off its host`,
    };
  if (res.status < 200 || res.status >= 300)
    return { ok: false, reason: `the source answered ${res.status}` };
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > COLLECT_MAX_BYTES) {
        await reader.cancel();
        return { ok: false, reason: "the answer is over 2 MiB; nothing is kept" };
      }
      chunks.push(value);
    }
  }
  const body = new TextDecoder().decode(Buffer.concat(chunks));
  return {
    ok: true,
    status: res.status,
    contentType: (res.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "",
    body,
  };
}
