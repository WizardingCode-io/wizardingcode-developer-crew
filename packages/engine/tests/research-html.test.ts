// Item 2026-12-06-002 (finding 253): crew research verify finds a quote taken from an HTML page's
// visible text, its tags removed and its entities decoded, where the raw HTML holds no match.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fetchSource, findQuote } from "../src/research.ts";

const ITEM = "2026-12-06-002";

const PAGE = `<!doctype html><html><head><title>Scores</title>
<style>p::after { content: "the score is a weighted average"; }</style>
<script>const note = "budgets are set per page";</script></head>
<body><main>
<p>The performance score is a <a href="/w">weighted average</a> of the <code>metric</code> scores.</p>
<p>Lighthouse&#39;s accessibility score isn&rsquo;t a percentage &amp; never was&#x2E;</p>
<p>Each&nbsp;audit is pass&nbsp;or fail.</p>
<!-- the score bands are 0 to 49, 50 to 89 and 90 to 100 -->
<ul><li>Red</li><li>Green</li></ul>
</main></body></html>`;

test(`${ITEM} AC-1: a quote of an HTML page's visible text is found across inline tags and entities, never in a script, a style or a comment`, () => {
  for (const quote of [
    "The performance score is a weighted average of the metric scores.",
    "Lighthouse's accessibility score isn't a percentage & never was.",
    "Each audit is pass or fail.",
    "Red Green",
  ])
    expect({ quote, found: findQuote(quote, PAGE, true) !== null }).toEqual({ quote, found: true });
  for (const quote of [
    "the score is a weighted average",
    "budgets are set per page",
    "the score bands are 0 to 49",
    "RedGreen",
  ])
    expect({ quote, found: findQuote(quote, PAGE, true) !== null }).toEqual({
      quote,
      found: false,
    });
  const excerpt = findQuote("weighted average of the metric", PAGE, true)?.excerpt ?? "";
  expect(excerpt).toContain("The performance score is a weighted average of the metric scores.");
  expect(excerpt).not.toContain("<a");
});

test(`${ITEM} AC-1: a source that is not HTML is read as it comes, tags and entities left as written, and fetchSource says which source is HTML by its content type or its file's name`, async () => {
  const json = '{"readme":"Run <code>lighthouse</code> &amp; read it"}';
  expect(findQuote("Run <code>lighthouse</code> &amp; read it", json)).not.toBeNull();
  expect(findQuote("Run lighthouse & read it", json)).toBeNull();
  const served = (type: string) =>
    (async () =>
      new Response("<p>x</p>", {
        status: 200,
        headers: { "content-type": type },
      })) as unknown as typeof fetch;
  expect(
    await fetchSource("https://a.invalid/p", ".", { fetch: served("text/html; charset=utf-8") }),
  ).toEqual({ text: "<p>x</p>", html: true });
  expect(
    await fetchSource("https://a.invalid/p", ".", { fetch: served("application/xhtml+xml") }),
  ).toEqual({ text: "<p>x</p>", html: true });
  expect(
    await fetchSource("https://a.invalid/p", ".", { fetch: served("application/json") }),
  ).toEqual({ text: "<p>x</p>" });
  expect(await fetchSource("https://a.invalid/p", ".", { fetch: served("text/plain") })).toEqual({
    text: "<p>x</p>",
  });
  expect(findQuote("the `--flag` option", "Use the `--flag` option here.")).not.toBeNull();
  expect(findQuote("x < y", "When x < y holds")).not.toBeNull();
  expect(findQuote("A &amp; B", "Text with A &amp; B")).not.toBeNull();
});

test(`${ITEM} AC-2: finding 253 reads closed by this item`, () => {
  const findings = readFileSync(
    join(import.meta.dir, "..", "..", "..", "docs", "real-use", "findings.md"),
    "utf8",
  );
  const start = findings.indexOf("### 253.");
  const finding = findings.slice(start, findings.indexOf("\n### ", start + 1));
  expect(finding).toContain("- Outcome: closed by item `2026-12-06-002`");
});
