// Item 2026-12-02-004: the sources' own terms (the researchers' definition,
// docs/specs/2026-11-15-researchers-team-design.md, section 8, and its research of 2026-11-15 at
// lines 82 and 111-120). A site whose terms forbid automated reading is read by no automated reader
// of the crew: a person reads it, or it is read through its API with a key, or it is left out. A
// subdomain counts as its site: the terms are the company's. A site is added by an item that reads
// its terms.

/**
 * One entry per company: the site whose terms hold, its content domains with it (item 2026-12-02-005,
 * the researcher's answer of that item: DuckDuckGo's Tracker Radar and the registries' RDAP records;
 * a wrong attribution only refuses a domain that might have been read), and the pages that state the
 * rule.
 */
export const TERMS_HOSTS: readonly {
  site: string;
  domains: readonly string[];
  terms: readonly string[];
}[] = [
  {
    site: "trustpilot.com",
    domains: ["trustpilot.com", "trustpilot.net"],
    terms: [
      "https://corporate.trustpilot.com/legal/for-reviewers/terms-of-use-for-consumers/oct-2026",
    ],
  },
  {
    site: "linkedin.com",
    domains: ["linkedin.com", "licdn.com", "lnkd.in"],
    terms: ["https://www.linkedin.com/legal/crawling-terms"],
  },
  {
    site: "reddit.com",
    domains: ["reddit.com", "redd.it", "redditmedia.com", "redditstatic.com", "reddituploads.com"],
    terms: ["https://redditinc.com/policies/data-api-terms", "https://www.reddit.com/robots.txt"],
  },
];

/** Why no automated reader of the crew may read this URL; null for any other host or a text that is no URL. */
export function termsRefusal(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  for (const entry of TERMS_HOSTS) {
    // The domain named in the text is the table's own, never the URL's host.
    const domain = entry.domains.find((d) => host === d || host.endsWith(`.${d}`));
    if (!domain) continue;
    const served = domain === entry.site ? "" : `${domain} serves ${entry.site}'s content; `;
    return `${served}${entry.site}'s terms forbid automated reading (${entry.terms.join(", ")}): a person reads it, or it is read through its API with a key, or it is left out; ## Coverage says which`;
  }
  return null;
}
