// Item 2026-12-02-004: the sources' own terms (the researchers' definition,
// docs/specs/2026-11-15-researchers-team-design.md, section 8, and its research of 2026-11-15 at
// lines 82 and 111-120). A site whose terms forbid automated reading is read by no automated reader
// of the crew: a person reads it, or it is read through its API with a key, or it is left out. A
// subdomain counts as its site: the terms are the company's. A site is added by an item that reads
// its terms.

/** The registrable domain of each site, with the terms that forbid automated reading. */
export const TERMS_HOSTS: readonly { domain: string; terms: string }[] = [
  {
    domain: "trustpilot.com",
    terms:
      "https://corporate.trustpilot.com/legal/for-reviewers/terms-of-use-for-consumers/oct-2026",
  },
  { domain: "linkedin.com", terms: "https://www.linkedin.com/legal/crawling-terms" },
  { domain: "reddit.com", terms: "https://www.reddit.com/robots.txt" },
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
  const site = TERMS_HOSTS.find((s) => host === s.domain || host.endsWith(`.${s.domain}`));
  if (!site) return null;
  return `${site.domain}'s terms forbid automated reading (${site.terms}): a person reads it, or it is read through its API with a key, or it is left out; ## Coverage says which`;
}
