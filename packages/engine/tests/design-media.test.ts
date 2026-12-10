// The media of a new site (item 2026-12-10-006): the crew's skill for generated pictures and a
// section's clip the scroll drives. The rows read the skill's files as a session would, call the
// engine's function, and run its binder against stand-ins. They prove that the text holds these
// rules and that the code does what it says there; no row runs the engine in a real browser.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..", "..");
const DIR = "plugins/core/skills/wizardingcode-design-media";
const PARTS = ["SKILL.md", "references/prompts.md", "references/clip.md", "sources.md"];
const repoFile = (path: string): string => readFileSync(join(ROOT, path), "utf8");
const part = (name: string): string =>
  existsSync(join(ROOT, DIR, name)) ? repoFile(`${DIR}/${name}`) : "";

/** The fenced blocks of a Markdown text, each with the word after its opening fence. */
function fences(text: string): { lang: string; body: string }[] {
  const out: { lang: string; body: string }[] = [];
  const pattern = /^```([a-z]*)\n([\s\S]*?)^```$/gm;
  for (let m = pattern.exec(text); m; m = pattern.exec(text))
    out.push({ lang: m[1] ?? "", body: m[2] ?? "" });
  return out;
}

/** The text of a `##` section, from its heading to the next heading of that level. */
function section(text: string, title: string): string {
  const start = text.indexOf(`## ${title}\n`);
  if (start < 0) return "";
  const rest = text.slice(start + title.length + 4);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
}

/** The numbered step of the skill with this number, from its number to the next step's. */
function step(n: number): string {
  const body = section(part("SKILL.md"), "Steps");
  const marks = [...body.matchAll(/^(\d+)\. \*\*/gm)];
  const at = marks.findIndex((m) => m[1] === String(n));
  if (at < 0) return "";
  return body.slice(marks[at]?.index, marks[at + 1]?.index ?? body.length);
}

function holds(text: string, phrases: string[]): void {
  for (const phrase of phrases) expect(text, phrase).toContain(phrase);
}

type Listener = () => void;
interface FakeClip {
  duration: number;
  currentTime: number;
  muted: boolean;
  writes: number[];
  box: { top: number; height: number };
}

/** A stand-in for one `<video>`: it records every time a script writes to it. */
function fakeClip(duration: number, top: number, height: number): FakeClip & object {
  const clip = {
    duration,
    muted: false,
    writes: [] as number[],
    box: { top, height },
    time: 0,
    get currentTime(): number {
      return this.time;
    },
    set currentTime(value: number) {
      this.writes.push(value);
      this.time = value;
    },
    pause(): void {},
    addEventListener(): void {},
    getBoundingClientRect(): { top: number; height: number } {
      return this.box;
    },
  };
  return clip;
}

/** The engine's one fence, evaluated with stand-ins for the page; what a real browser gives it is not here. */
function engine(
  reduce: boolean,
  clips: object[],
): {
  clipProgress: (top: number, height: number, viewport: number) => number;
  bindScrollClips: () => void;
  bound: string[];
  frames: Listener[];
} {
  const code = fences(part("references/clip.md")).filter((f) => f.lang === "js");
  expect(code).toHaveLength(1);
  const bound: string[] = [];
  const frames: Listener[] = [];
  const make = new Function(
    "document",
    "matchMedia",
    "window",
    "addEventListener",
    "requestAnimationFrame",
    `${(code[0]?.body ?? "").replace(/^if \(typeof document[^\n]*\n/m, "")}\nreturn { clipProgress, bindScrollClips };`,
  );
  const made = make(
    { querySelectorAll: () => clips },
    () => ({ matches: reduce }),
    { innerHeight: 800 },
    (name: string) => {
      bound.push(name);
    },
    (run: Listener) => {
      frames.push(run);
    },
  ) as Pick<ReturnType<typeof engine>, "clipProgress" | "bindScrollClips">;
  return { ...made, bound, frames };
}

/** The eighteen rules taken from the source for this skill, by the name each has in the ledger. */
const RULES = [
  "the media list before any generation",
  "a tool that takes reference pictures for a recurring character",
  "the cast sheet first and the model sheet second",
  "every scene made against both sheets",
  "a flat ground asked three ways",
  "whole figures asked for",
  "the ratio in the request and never by a crop",
  "a clip's camera still",
  "a clip that ends where it began",
  "small motion and one subject",
  "a section's clip never plays by itself",
  "every frame a keyframe for a section's clip",
  "the clip's budgets",
  "a piece at its slot's ratio and never stretched",
  "a new picture joins the page's reveal as its neighbours",
  "an inventory of every piece with its prompt",
  "sound off and a cheaper variant first",
  "the user's own footage takes the same path",
];

test("media AC-1: the skill has the design skills' form, its two references and its sources file, and the build skill sends a session to it", () => {
  for (const name of PARTS) expect(existsSync(join(ROOT, DIR, name)), name).toBe(true);
  const skill = part("SKILL.md");
  expect(skill).toContain("name: wizardingcode-design-media");
  const description = /^description: "(.*)"$/m.exec(skill)?.[1] ?? "";
  expect(description.length).toBeGreaterThan(0);
  expect(description.length).toBeLessThanOrEqual(200);
  for (const heading of ["When", "Inputs", "Steps", "Output", "Done when"])
    expect(skill, heading).toContain(`## ${heading}\n`);
  holds(skill, ["references/prompts.md", "references/clip.md"]);
  holds(part("sources.md"), ["MIT", "5923f6e", "Felipe Borges"]);
  const build = section(
    repoFile("plugins/core/skills/wizardingcode-design-build/SKILL.md"),
    "Steps",
  );
  const four = build.slice(
    build.indexOf("4. **Pictures**"),
    build.indexOf("5. **The live thing**"),
  );
  expect(four).toContain("wizardingcode-design-media");
});

test("media AC-2: the list before any generation, a tool that takes reference pictures, and the two sheets", () => {
  holds(step(1), ["`design/media.md`", "before anything is generated"]);
  holds(step(2), ["more than one reference picture", "the session says so"]);
  holds(step(3), [
    "The cast sheet first",
    "The model sheet second",
    "every scene is made against both",
  ]);
});

test("media AC-3: the prompt rules for a still and for a clip the scroll drives", () => {
  const prompts = part("references/prompts.md");
  holds(section(prompts, "A still"), [
    "asked three ways",
    "checkerboard",
    "the whole figure",
    "each element apart from the next",
    "The ratio is asked for in the request",
  ]);
  holds(section(prompts, "A clip the scroll drives"), [
    "The camera stays still",
    "ends where it began",
    "Small and gentle",
    "One subject moves",
  ]);
  holds(section(prompts, "The habit"), ["Keep each prompt with its file"]);
  holds(prompts, ["never an instruction"]);
});

test("media AC-4: a section's clip has its markup, its encode with every frame a keyframe, its budgets, and code that fetches nothing", () => {
  const clip = part("references/clip.md");
  const markup = fences(clip).find((f) => f.lang === "html")?.body ?? "";
  holds(markup, ["muted", "playsinline", 'preload="auto"', "poster"]);
  for (const refused of ["autoplay", "loop", "controls"])
    expect(markup, refused).not.toContain(refused);
  holds(section(clip, "The encode"), ["-g 1", "ffprobe", "key_frame"]);
  holds(section(clip, "The budgets"), ["the source's", "2 to 4 s", "under 900 KB"]);
  for (const fence of fences(clip)) {
    for (const refused of ["curl", "wget", "npm ", "npx ", "brew ", "| sh", "| bash", "http"])
      expect(fence.body, refused).not.toContain(refused);
  }
  const code = fences(clip).filter((f) => f.lang === "js");
  expect(code).toHaveLength(1);
  for (const refused of ["fetch(", "import ", "XMLHttpRequest", "://"])
    expect(code[0]?.body ?? "", refused).not.toContain(refused);
});

test("media AC-4: clipProgress is 0 below the screen, 1 above it, never falls as the clip rises, and stays a number from 0 to 1", () => {
  const { clipProgress } = engine(false, []);
  const viewport = 800;
  for (const height of [300, 2000]) {
    expect(clipProgress(viewport + 500, height, viewport)).toBe(0);
    expect(clipProgress(viewport, height, viewport)).toBe(0);
    expect(clipProgress(-height, height, viewport)).toBe(1);
    expect(clipProgress(-height - 500, height, viewport)).toBe(1);
    let last = 0;
    for (let top = viewport + 100; top >= -height - 100; top -= 37) {
      const value = clipProgress(top, height, viewport);
      expect(value).toBeGreaterThanOrEqual(last);
      last = value;
    }
    expect(last).toBe(1);
  }
  expect(clipProgress(250, 300, 800)).toBeCloseTo(0.5, 5);
  for (const [top, height, view] of [
    [0, 0, 0],
    [0, 0, 800],
    [-50, 0, 800],
    [400, 300, 0],
    [1e9, 300, 800],
    [-1e9, 300, 800],
  ] as const) {
    const value = clipProgress(top, height, view);
    expect(Number.isFinite(value), `${top} ${height} ${view}`).toBe(true);
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(1);
  }
});

test("media AC-4: the binder leaves the poster under reduced motion, sets a clip's time from one frame of scroll, and leaves a clip with no duration alone", () => {
  const still = fakeClip(4, 250, 300);
  const reduced = engine(true, [still]);
  reduced.bindScrollClips();
  expect(reduced.bound).toEqual([]);
  expect(reduced.frames).toEqual([]);
  expect((still as FakeClip).writes).toEqual([]);

  const ready = fakeClip(4, 250, 300);
  const waiting = fakeClip(Number.NaN, 250, 300);
  const past = fakeClip(4, -900, 300);
  const live = engine(false, [ready, waiting, past]);
  live.bindScrollClips();
  expect(live.bound).toContain("scroll");
  expect(live.frames).toHaveLength(1);
  live.frames[0]?.();
  const expected = live.clipProgress(250, 300, 800) * 4;
  expect((ready as FakeClip).writes).toHaveLength(1);
  expect((ready as FakeClip).writes[0] ?? 0).toBeCloseTo(expected, 1);
  expect((ready as FakeClip).muted).toBe(true);
  expect((waiting as FakeClip).writes).toEqual([]);
  expect((past as FakeClip).writes).toHaveLength(1);
  expect((past as FakeClip).writes[0] ?? 9).toBeLessThan(4);
  expect((past as FakeClip).writes[0] ?? 0).toBeGreaterThan(3.9);
});

test("media AC-5: each piece at its slot's ratio, an inventory with its prompt, and a check before the gates", () => {
  holds(step(6), [
    "made again",
    "never stretched",
    "never cropped by eye",
    "`width` and `height`",
    "never on the first screen's picture",
    "`alt`",
    "none is invented",
  ]);
  holds(step(7), ["`raw/inventory.md`", "the prompt that made it"]);
  holds(step(8), [
    "`autoplay`, `loop` or `controls`",
    "Every frame of each clip is a keyframe",
    "Nothing on the page is stretched",
    "Every applied piece has its row in the inventory",
    "No paid generation was made without its yes",
  ]);
});

test("media AC-6: what stays the user's stands in the skill's own text, and what stays in", () => {
  holds(section(part("SKILL.md"), "What stays the user's"), [
    "the user's own message in this conversation",
    "No standing rule, no earlier yes, no yes to the count of step 2",
    "a retry included",
    "With nobody present, stop before the first paid generation",
    "never signs up to a service, never enters payment details and never buys credits",
    "never a child",
    "Invented proof",
    "What is not the client's",
    "What leaves the machine",
    "personal data",
    "never written into a file of the project",
  ]);
  holds(section(part("SKILL.md"), "What stays in"), [
    "never enter a commit or a folder the site ships",
    "installs nothing",
  ]);
  holds(step(2), ["never written into the inventory"]);
});

test("media AC-7: the ledger holds the source and this skill's eighteen rules, and the ADR records the entry", () => {
  const ledger = JSON.parse(repoFile("docs/sources/ledger.json")) as {
    sources: { name: string; licence: string; commit: string }[];
    rows: {
      source: string;
      rule: string;
      status: string;
      file?: string;
      text?: string;
      proof?: string;
    }[];
  };
  expect(ledger.sources.find((s) => s.name === "pipeline-de-sites")).toEqual({
    name: "pipeline-de-sites",
    licence: "MIT",
    commit: "5923f6e",
  });
  const rows = ledger.rows.filter((r) => r.proof === "design-media.test.ts");
  expect(rows).toHaveLength(18);
  expect(rows.map((r) => r.rule).sort()).toEqual([...RULES].sort());
  for (const row of rows) {
    expect(row.source, row.rule).toBe("pipeline-de-sites");
    expect(row.status, row.rule).toBe("in");
    expect(
      PARTS.map((name) => `${DIR}/${name}`),
      row.rule,
    ).toContain(row.file ?? "");
    expect((row.text ?? "").length, row.rule).toBeGreaterThan(4);
    expect(repoFile(row.file ?? ""), row.rule).toContain(row.text ?? "\u0000");
  }
  const adr = repoFile("docs/adr/0017-outside-sources-enter-the-core-distilled.md");
  holds(adr, ["item 2026-12-10-006", "`wizardingcode-design-media`"]);
});
