// Item 2026-12-02-004: the sources' own terms (the researchers' definition, section 8). A site whose
// terms forbid automated reading is read by no automated reader of the crew: the session's and every
// role's WebFetch, the engine's verify, and the researcher's gh api.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { onPreToolUse } from "../src/hooks/pre-tool-use.ts";
import { RESEARCHER_REFUSAL, researcherCommandRefusal } from "../src/hooks/researcher-bash.ts";
import { fetchSource } from "../src/research.ts";
import { ledgerText } from "../src/research-ledger.ts";
import { termsRefusal } from "../src/source-terms.ts";
import { hookContext, makeRepo, testEnv } from "./helpers.ts";

const TERMS = "terms forbid automated reading";

test("2026-12-02-004 AC-6: the three domains and every subdomain are refused, in any spelling of the host; a look-alike is not", () => {
  for (const url of [
    "https://www.trustpilot.com/review/example.com",
    "https://uk.trustpilot.com/review/x",
    "https://trustpilot.com/",
    "https://www.linkedin.com/jobs/view/1",
    "http://linkedin.com/in/x",
    "https://www.reddit.com/r/programming/",
    "https://old.reddit.com/r/x",
    "https://oauth.reddit.com/api/v1/me",
    "https://WWW.Reddit.COM./r/x",
    "https://u@reddit.com/",
    "https://reddit.com:443/",
  ]) {
    const refusal = termsRefusal(url);
    expect([url, refusal?.includes(TERMS)]).toEqual([url, true]);
    expect(refusal).toContain(
      "a person reads it, or it is read through its API with a key, or it is left out; ## Coverage says which",
    );
  }
  expect(termsRefusal("https://www.reddit.com/r/x")).toStartWith(
    "reddit.com's terms forbid automated reading (https://redditinc.com/policies/data-api-terms, https://www.reddit.com/robots.txt)",
  );
  for (const url of [
    "https://notreddit.com/r/x",
    "https://reddit.com.example.org/r/x",
    "https://example.org/reddit.com",
    "https://docs.github.com/en",
    "not a url",
  ])
    expect([url, termsRefusal(url)]).toEqual([url, null]);
});

test("2026-12-02-004 AC-7: the hook sees WebFetch and denies a refused host to the session, the researcher and another role; another host passes; gh api --hostname is refused", () => {
  const hooks = JSON.parse(
    readFileSync(
      join(import.meta.dir, "..", "..", "..", "plugins", "core", "hooks", "hooks.json"),
      "utf8",
    ),
  ) as { hooks: { PreToolUse: { matcher: string }[] } };
  expect(hooks.hooks.PreToolUse[0]?.matcher.split("|")).toContain("WebFetch");
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const ctx = hookContext({ session_id: "s", cwd: root }, testEnv());
  const fetchBy = (url: string, agent_type?: string) =>
    onPreToolUse(ctx, {
      tool_name: "WebFetch",
      tool_input: { url, prompt: "read it" },
      ...(agent_type ? { agent_type, agent_id: "a1" } : {}),
    }) as {
      hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string };
    };
  for (const agent of [
    undefined,
    "wizardingcode-developer-crew:researcher",
    "wizardingcode-developer-crew:judge",
  ]) {
    const denied = fetchBy("https://www.trustpilot.com/review/x", agent);
    expect([agent, denied.hookSpecificOutput?.permissionDecision]).toEqual([agent, "deny"]);
    expect(denied.hookSpecificOutput?.permissionDecisionReason).toContain(TERMS);
    expect([agent, fetchBy("https://docs.github.com/en", agent)]).toEqual([agent, {}]);
  }
  expect(researcherCommandRefusal("gh api repos/o/r --hostname reddit.com")).toBe(
    RESEARCHER_REFUSAL,
  );
  expect(researcherCommandRefusal("gh api repos/o/r --hostname=github.example.org")).toBe(
    RESEARCHER_REFUSAL,
  );
  // The researcher is told neither to use --hostname nor to ask the session for such a page.
  const agent = readFileSync(
    join(import.meta.dir, "..", "..", "..", "plugins", "core", "agents", "researcher.md"),
    "utf8",
  );
  expect(agent).not.toContain("--hostname");
  expect(agent).toContain("## Sites whose terms forbid automated reading");
  expect(agent).toContain("Never ask the session to fetch one for you.");
});

test("2026-12-02-004 AC-3: the engine's fetch sends no request to a refused host, refuses a redirect into one, and the coverage row says the terms", async () => {
  const root = makeRepo({ "src/a.ts": "x" });
  const calls: string[] = [];
  const stub = (async (url: string) => {
    calls.push(String(url));
    return new Response(null, {
      status: 301,
      headers: { location: "https://www.linkedin.com/in/x" },
    });
  }) as unknown as typeof fetch;
  const direct = await fetchSource("https://www.reddit.com/r/x", root, { fetch: stub });
  expect(calls).toEqual([]);
  expect("refused" in direct && direct.refused).toContain(
    `https://www.reddit.com/r/x: reddit.com's ${TERMS}`,
  );
  const redirected = await fetchSource("https://lnkd.example/abc", root, { fetch: stub });
  expect(calls).toEqual(["https://lnkd.example/abc"]);
  expect("refused" in redirected && redirected.refused).toContain(`linkedin.com's ${TERMS}`);
  const reason = "refused" in direct ? direct.refused : "";
  const built = ledgerText(
    "I-1",
    ["## What the documentation says", '- https://www.reddit.com/r/x · "one" · claim one'].join(
      "\n",
    ),
    {
      at: "2026-12-02T10:00:00.000Z",
      facts: [{ id: "F-1", status: "not-found", reason }],
    } as never,
  );
  expect(built?.text).toContain(`| https://www.reddit.com/r/x | unavailable (${reason}) |`);
});

// Item 2026-12-02-005: the companies' content domains (the researcher's answer of the item: DuckDuckGo's
// Tracker Radar and the registries' RDAP records), and Reddit's Data API Terms beside robots.txt.
const ROUTES_TEXT =
  "a person reads it, or it is read through its API with a key, or it is left out; ## Coverage says which";

test("2026-12-02-005 AC-1: each content domain and its subdomains are refused as their company's, saying which domain serves the content", () => {
  for (const [url, served, site] of [
    ["https://redd.it/abc", "redd.it", "reddit.com"],
    ["https://i.redd.it/x.png", "redd.it", "reddit.com"],
    ["https://external-preview.redditmedia.com/x", "redditmedia.com", "reddit.com"],
    ["https://www.redditstatic.com/x.css", "redditstatic.com", "reddit.com"],
    ["https://i.reddituploads.com/x", "reddituploads.com", "reddit.com"],
    ["https://media.licdn.com/dms/image/x", "licdn.com", "linkedin.com"],
    ["https://lnkd.in/abc", "lnkd.in", "linkedin.com"],
    ["https://cdn.trustpilot.net/brand-assets/x.svg", "trustpilot.net", "trustpilot.com"],
  ] as const) {
    const refusal = termsRefusal(url) ?? "";
    expect([
      url,
      refusal.startsWith(
        `${served} serves ${site}'s content; ${site}'s terms forbid automated reading (`,
      ),
    ]).toEqual([url, true]);
    expect(refusal.endsWith(`): ${ROUTES_TEXT}`)).toBe(true);
  }
  // The whole text of one, so the content clause cannot go missing; the served domain is the
  // table's, never the URL's host (the security lead's advisory).
  expect(termsRefusal("https://I.REDD.IT./x.png")).toBe(
    `redd.it serves reddit.com's content; reddit.com's terms forbid automated reading (https://redditinc.com/policies/data-api-terms, https://www.reddit.com/robots.txt): ${ROUTES_TEXT}`,
  );
  // The site itself carries no content clause.
  expect(termsRefusal("https://www.linkedin.com/in/x")).toBe(
    `linkedin.com's terms forbid automated reading (https://www.linkedin.com/legal/crawling-terms): ${ROUTES_TEXT}`,
  );
});

test("2026-12-02-005 AC-2: Reddit's refusal cites its Data API Terms and robots.txt", () => {
  for (const url of ["https://www.reddit.com/r/x", "https://redd.it/abc"]) {
    const refusal = termsRefusal(url) ?? "";
    expect(refusal).toContain("https://redditinc.com/policies/data-api-terms");
    expect(refusal).toContain("https://www.reddit.com/robots.txt");
  }
});

test("2026-12-02-005 AC-3: look-alikes and the companies' corporate sites are not refused, beside the domain each imitates", () => {
  // The boundary: the domain each look-alike imitates is refused, the look-alike is not.
  for (const url of ["https://redd.it/x", "https://licdn.com/x", "https://trustpilot.net/x"])
    expect([url, termsRefusal(url) === null]).toEqual([url, false]);
  for (const url of [
    "https://notredd.it/x",
    "https://licdn.com.example.org/x",
    "https://redditinc.com/policies/data-api-terms",
    "https://support.reddithelp.com/hc/en-us",
    "https://trustpilot.network/x",
  ])
    expect([url, termsRefusal(url)]).toEqual([url, null]);
});
