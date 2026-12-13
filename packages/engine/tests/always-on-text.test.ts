import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const PLUGIN = join(ROOT, "plugins", "core");
/** The skills Claude may load by itself: the method's entry and the journey a headless session is told to use. */
const LISTED = ["crew", "wizardingcode-journey"];
/** The ceiling of the descriptions every session carries (ADR 0036). */
const ALWAYS_ON_MAX_CHARS = 6000;

/** The front matter of a skill's or an agent's file, each key with its value as written. */
function front(path: string): Record<string, string> {
  const block = /^---\n([\s\S]*?)\n---/.exec(readFileSync(path, "utf8"))?.[1] ?? "";
  const keys: Record<string, string> = {};
  for (const line of block.split("\n")) {
    const pair = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
    if (pair) keys[pair[1] as string] = (pair[2] as string).replace(/^"(.*)"$/, "$1");
  }
  return keys;
}
const skills = readdirSync(join(PLUGIN, "skills")).sort();
const skillFront = (name: string) => front(join(PLUGIN, "skills", name, "SKILL.md"));
const flagged = skills.filter((name) => !LISTED.includes(name));

test("ADR 0036: every skill but the crew's and the journey's is out of the listing, and what stays always loaded is at most 6,000 characters", () => {
  expect(skills.filter((name) => LISTED.includes(name))).toEqual(LISTED);
  expect(flagged.filter((name) => skillFront(name)["disable-model-invocation"] !== "true")).toEqual(
    [],
  );
  for (const name of LISTED) expect(skillFront(name)["disable-model-invocation"]).toBeUndefined();
  const agents = readdirSync(join(PLUGIN, "agents")).filter((file) => file.endsWith(".md"));
  const listed = [
    ...LISTED.map((name) => skillFront(name).description ?? ""),
    ...agents.map((file) => front(join(PLUGIN, "agents", file)).description ?? ""),
  ];
  // A description read as empty would pass the ceiling by a parsing fault.
  for (const text of listed) expect(text.length).toBeGreaterThan(40);
  expect(listed.reduce((sum, text) => sum + text.length, 0)).toBeLessThanOrEqual(
    ALWAYS_ON_MAX_CHARS,
  );
});

test("ADR 0036: each page of the crew skill that names a skill out of the listing says how it is read, and the wiki, the README and the ADR say the same", () => {
  const crew = join(PLUGIN, "skills", "crew");
  const pages = [
    join(crew, "SKILL.md"),
    ...readdirSync(join(crew, "references")).map((file) => join(crew, "references", file)),
  ].filter((path) => path.endsWith(".md"));
  const naming = pages.filter((path) => {
    const text = readFileSync(path, "utf8");
    return flagged.some((name) => new RegExp(`\`${name}\``).test(text));
  });
  expect(naming.length).toBeGreaterThan(4);
  expect(
    naming.filter(
      (path) => !readFileSync(path, "utf8").includes("`crew skill <name>` prints its path"),
    ),
  ).toEqual([]);
  const wiki = readFileSync(join(ROOT, "docs", "wiki", "Skills.md"), "utf8");
  expect(wiki).toContain("`crew skill <name>`");
  expect(wiki).toContain("`disable-model-invocation: true`");
  expect(readFileSync(join(ROOT, "README.md"), "utf8")).toContain(
    "the others are files the session reads when the method names one, at the path `crew skill <name>` prints",
  );
  const adr = readFileSync(
    join(ROOT, "docs", "adr", "0036-the-teams-skills-leave-the-always-loaded-listing.md"),
    "utf8",
  );
  for (const fact of ["29,288", "18,468", "16,315", "6,583", "6,000", "`crew skill <name>`"])
    expect(adr).toContain(fact);
});
