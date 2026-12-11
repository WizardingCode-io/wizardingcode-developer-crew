// Item 2026-12-11-002: the Portuguese tells. The engine's rule `copy/stock-phrase-pt` on a new site
// whose brief says a Portuguese `Language:`, the tail line that says which copy lists ran, the
// section of the copy skill's list for European Portuguese, and the records.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type BriefLanguage, briefLanguage, recordSurface } from "../src/design.ts";
import {
  LINT_RULES,
  lintInterfaceFiles,
  lintVerdict,
  runDesignLint,
  STOCK_PHRASES_PT,
} from "../src/design-lint.ts";
import { detectProfile } from "../src/detect/index.ts";
import { DEFAULT_POLICY } from "../src/policy.ts";
import { createWork } from "../src/work.ts";
import { makeRepo, repoPaths, testEnv, write } from "./helpers.ts";

const ITEM = "2026-12-11-002";
const RULE = "copy/stock-phrase-pt" as const;
const ROOT = join(import.meta.dir, "..", "..", "..");
const repoFile = (path: string): string => readFileSync(join(ROOT, path), "utf8");

const PT: BriefLanguage = { tag: "pt-PT" };

function lint(line: string, language: BriefLanguage | undefined, strict = true, file = "a.html") {
  const root = makeRepo({ [file]: `${line}\n` });
  return lintInterfaceFiles(root, [file], {
    projectFiles: [file],
    strict,
    ...(language === undefined ? {} : { language }),
  });
}
const hitsOf = (line: string, language: BriefLanguage | undefined, strict = true) =>
  lint(line, language, strict).hits.filter((h) => h.rule === RULE);

/** Every entry of the engine's table: the entry, a line that holds it, and a line that says the same plainly. */
const STEMS: [string, string, string][] = [
  ["alavancar", "<p>Vamos alavancar o seu negócio</p>", "<p>Vamos fazer crescer o seu negócio</p>"],
  ["alavancag", "<p>A alavancagem das vendas</p>", "<p>O aumento das vendas</p>"],
  ["alavancad", "<p>Crescimento alavancado por dados</p>", "<p>Crescimento medido com dados</p>"],
  ["alavancand", "<p>Alavancando resultados</p>", "<p>Resultados em seis semanas</p>"],
  ["potencializ", "<p>Potencialize a sua equipa</p>", "<p>Dê tempo à sua equipa</p>"],
  ["desmistific", "<p>Desmistificamos a contabilidade</p>", "<p>Explicamos a contabilidade</p>"],
  ["descomplic", "<p>Descomplicamos os impostos</p>", "<p>Tratamos dos impostos</p>"],
  ["empoder", "<p>Empoderamos as marcas</p>", "<p>Trabalhamos com 40 marcas</p>"],
  ["disruptiv", "<p>Uma solução disruptiva</p>", "<p>Um forno a lenha</p>"],
  ["disrupç", "<p>A disrupção do setor</p>", "<p>A mudança do setor</p>"],
  ["engaj", "<p>Mais engajamento nas redes</p>", "<p>Mais respostas nas redes</p>"],
  ["revolucionar", "<p>Vai revolucionar a sua cozinha</p>", "<p>Cabe na sua cozinha</p>"],
  ["revolucionand", "<p>Revolucionando o mercado</p>", "<p>No mercado desde 1987</p>"],
];
const WORDS: [string, string, string][] = [
  ["expertise", "<p>A nossa expertise</p>", "<p>A nossa experiência</p>"],
  ["insight", "<p>Um insight valioso</p>", "<p>Uma conclusão do estudo</p>"],
  ["mindset", "<p>Um novo mindset</p>", "<p>Outra forma de pensar</p>"],
  ["know-how", "<p>Todo o nosso know-how</p>", "<p>Trinta anos de prática</p>"],
  ["performante", "<p>Um motor performante</p>", "<p>Um motor de 90 cavalos</p>"],
];
const CONSTRUCTIONS: [string, string, string][] = [
  [
    "não é apenas",
    "<p>Não é apenas um café, é um ponto de encontro</p>",
    "<p>Um café com doze mesas</p>",
  ],
  ["mais do que apenas", "<p>Mais do que apenas pão</p>", "<p>Pão de trigo e de centeio</p>"],
  [
    "é aí que entra",
    "<p>É aí que entra a nossa equipa</p>",
    "<p>A nossa equipa responde em 24 horas</p>",
  ],
  ["diga adeus", "<p>Diga adeus a filas</p>", "<p>Sem filas ao almoço</p>"],
  ["nos dias de hoje", "<p>Nos dias de hoje, o tempo conta</p>", "<p>Entregamos em dois dias</p>"],
  ["e o melhor de tudo", "<p>E o melhor de tudo? É grátis</p>", "<p>A primeira aula é grátis</p>"],
  ["vale ressaltar", "<p>Vale ressaltar que somos locais</p>", "<p>Somos de Alfama</p>"],
  [
    "é importante destacar",
    "<p>É importante destacar a qualidade</p>",
    "<p>Farinha moída em pedra</p>",
  ],
];
const ROWS = [...STEMS, ...WORDS, ...CONSTRUCTIONS];
const entries = (rows: [string, string, string][]) => rows.map(([entry]) => entry);

/** Forms of an entry that are hits as well: a contraction, a plural, capitals, a combining accent. */
const ALSO: string[] = [
  "<p>Diga adeus aos problemas</p>",
  "<p>Diga adeus à confusão</p>",
  "<p>É aí que entram os nossos técnicos</p>",
  "<p>Cinco insights do estudo</p>",
  "<p>Dois mindsets</p>",
  "<p>Motores performantes</p>",
  "<p>É AÍ QUE ENTRA A EQUIPA</p>",
  "<p>A DISRUPÇÃO DO SETOR</p>",
  `<p>A ${"disrupção".normalize("NFD")} do setor</p>`,
];

/** Lines that are no hit under pt-PT, by the reason each is none. */
const PLAIN: [string, string][] = [
  ["a plain word that opens with a narrowed stem", "<p>Uma alavanca de ferro</p>"],
  ["a plain word that opens with a narrowed stem", "<p>O período revolucionário</p>"],
  ["an entry left to a session", "<p>Como destravar a porta</p>"],
  ["an entry left to a session", "<p>Medicina holística</p>"],
  ["an entry left to a session", "<p>Uma turbina eólica</p>"],
  ["an entry left to a session", "<p>Vamos capacitar a equipa</p>"],
  ["an entry left to a session", "<p>A jornada de trabalho</p>"],
  ["an entry left to a session", "<p>Um transformador de 400 kVA</p>"],
  ["an entry left to a session", "<p>Um método inovador</p>"],
  ["an entry left to a session", "<p>Um banco robusto</p>"],
  ["an entry after a letter", "<p>realavancar</p>"],
  ["an entry after an accented letter", "<p>éengajar</p>"],
  ["a word followed by a letter", "<p>mindsetting</p>"],
  ["a stated limit: no accent", "<p>A disrupcao do setor</p>"],
  ["a stated limit: an HTML entity", "<p>A disrup&ccedil;ão do setor</p>"],
];

test(`${ITEM} AC-1: the table's entries are the ones the rows plant, and the rule is in the list`, () => {
  expect([...STOCK_PHRASES_PT.stems]).toEqual(entries(STEMS));
  expect([...STOCK_PHRASES_PT.words]).toEqual(entries(WORDS));
  expect([...STOCK_PHRASES_PT.constructions]).toEqual(entries(CONSTRUCTIONS));
  expect(LINT_RULES).toContain(RULE);
  expect(LINT_RULES.indexOf(RULE)).toBe(LINT_RULES.indexOf("copy/generic-action") + 1);
});

/** The lines of one file that the rule hits, with each hit's verdict: one repository for many lines. */
function linesHit(lines: string[], language: BriefLanguage | undefined, strict = true) {
  return lint(lines.join("\n"), language, strict)
    .hits.filter((h) => h.rule === RULE)
    .map((h) => [h.line, h.verdict, h.allowed]);
}

test(`${ITEM} AC-1: under pt-PT, pt-BR and pt, each entry's planted line is a defect and its clean line is not`, () => {
  const lines = ROWS.flatMap(([, planted, clean]) => [planted, clean]);
  const planted = ROWS.map((_, index) => [index * 2 + 1, "defect", null]);
  expect(planted).toHaveLength(26);
  for (const tag of ["pt-PT", "pt-BR", "pt", "pt-pt"])
    expect(linesHit(lines, { tag }), tag).toEqual(planted);
});

test(`${ITEM} AC-1: a contraction, a plural, capitals and a combining accent are hits as well`, () => {
  expect(ALSO).toHaveLength(9);
  expect(linesHit(ALSO, PT).map(([line]) => line)).toEqual(ALSO.map((_, index) => index + 1));
});

test(`${ITEM} AC-1: the allowance allows a hit with its reason, the policy disables it, and a test file has none`, () => {
  const allowed = hitsOf(
    "<p>Vamos alavancar</p> <!-- crew-lint: allow copy/stock-phrase-pt -- the client's own slogan -->",
    PT,
  );
  expect(allowed.map((h) => h.allowed)).toEqual(["the client's own slogan"]);
  const root = makeRepo({ "a.html": "<p>Vamos alavancar</p>\n" });
  const off = lintInterfaceFiles(root, ["a.html"], {
    projectFiles: ["a.html"],
    strict: true,
    language: PT,
    disabled: [RULE],
  });
  expect(off.hits.filter((h) => h.rule === RULE).map((h) => h.verdict)).toEqual(["disabled"]);
  expect(off.disabled).toEqual([RULE]);
  expect(lintVerdict(off).status).toBe("pass");
  const inTest = lint("<p>Vamos alavancar</p>", PT, true, "src/components/a.test.tsx");
  expect(inTest.hits.filter((h) => h.rule === RULE)).toEqual([]);
});

test(`${ITEM} AC-2: the planted lines are no hit in another language, with no language, or on a run that is not strict`, () => {
  const others: (BriefLanguage | undefined)[] = [
    { tag: "en" },
    { tag: "fr" },
    { tag: "ptx" },
    "not-a-tag",
    null,
    undefined,
  ];
  const lines = ROWS.map(([, planted]) => planted);
  expect(linesHit(lines, PT)).toHaveLength(ROWS.length);
  for (const language of others)
    expect(linesHit(lines, language), JSON.stringify(language)).toEqual([]);
  expect(linesHit(lines, PT, false), "not strict").toEqual([]);
});

test(`${ITEM} AC-2: a plain word, an entry left to a session, an entry inside a word and the stated limits are no hit`, () => {
  expect(PLAIN).toHaveLength(15);
  expect(linesHit(["<p>Vamos engajar</p>", ...PLAIN.map(([, line]) => line)], PT)).toEqual([
    [1, "defect", null],
  ]);
});

const PLANTED = "<p>Vamos alavancar o seu negócio</p>\n";
function item(brief: string | null) {
  const root = makeRepo({ "package.json": '{"name":"t"}\n', "a.html": PLANTED });
  const paths = repoPaths(root, testEnv());
  const work = createWork(paths, "a site");
  work.route = "standard";
  recordSurface(paths, work.id, "persuade", "world", "2026-12-11");
  if (brief !== null) write(root, `.crew/work/${work.id}/design/brief.md`, brief);
  const run = (writes = false) =>
    runDesignLint({
      paths,
      work,
      profile: detectProfile(root),
      files: ["a.html"],
      policy: DEFAULT_POLICY,
      writes,
    });
  return { root, paths, work, run };
}
const HIT = `${RULE} a.html:1`;
const briefWith = (line: string) =>
  `Client: Padaria Sete\nAddress: Rua das Sete Portas 7\n${line}\n`;
const copyLists = (tail: string) => tail.split("\n").filter((l) => l.startsWith("copy lists:"));

test(`${ITEM} AC-3: a brief that says Language: pt-PT brings the rule, the tail says both lists ran, and the record holds the language`, () => {
  const a = item(briefWith("Language: pt-PT"));
  expect(briefLanguage(a.paths, a.work.id)).toEqual({ tag: "pt-pt" });
  const run = a.run(true);
  expect(run.status).toBe("fail");
  expect(run.tail.split("\n")).toContain(HIT);
  expect(copyLists(run.tail)).toEqual(["copy lists: English and Portuguese (Language: pt-pt)"]);
  const record = JSON.parse(
    readFileSync(join(a.root, ".crew", "work", a.work.id, "review", "design-lint.json"), "utf8"),
  ) as { language?: unknown };
  expect(record.language).toEqual({ tag: "pt-pt" });
  const alone = lintInterfaceFiles(a.root, ["a.html"], {
    projectFiles: ["a.html"],
    strict: true,
    language: briefLanguage(a.paths, a.work.id),
  });
  expect(lintVerdict(alone).reason).toBe(HIT);
});

test(`${ITEM} AC-3: the tail says which lists ran for every reading of the brief's line, and prints no word of a line that is no tag`, () => {
  const rows: [string, string | null, BriefLanguage, string][] = [
    ["no brief", null, null, "copy lists: English alone; brief.md has no Language: line"],
    [
      "no line",
      briefWith("Notes: none"),
      null,
      "copy lists: English alone; brief.md has no Language: line",
    ],
    [
      "the key in lower case",
      briefWith("language: pt-PT"),
      null,
      "copy lists: English alone; brief.md has no Language: line",
    ],
    [
      "another language",
      briefWith("Language: fr"),
      { tag: "fr" },
      "copy lists: English alone; the crew holds no list for fr",
    ],
    [
      "English",
      briefWith("Language: en-GB"),
      { tag: "en-gb" },
      "copy lists: English (Language: en-gb)",
    ],
    [
      "markup",
      briefWith("Language: <script>alert(1)</script>"),
      "not-a-tag",
      "copy lists: English alone; brief.md's Language: line is not a tag",
    ],
    [
      "words",
      briefWith("Language: Portuguese (Portugal)"),
      "not-a-tag",
      "copy lists: English alone; brief.md's Language: line is not a tag",
    ],
    [
      "a blank line then pt alone",
      briefWith("Language:\npt"),
      "not-a-tag",
      "copy lists: English alone; brief.md's Language: line is not a tag",
    ],
    [
      "four subtags",
      briefWith("Language: pt-PT-a1-b2-c3"),
      "not-a-tag",
      "copy lists: English alone; brief.md's Language: line is not a tag",
    ],
  ];
  for (const [name, brief, read, line] of rows) {
    const a = item(brief);
    expect(briefLanguage(a.paths, a.work.id), name).toEqual(read);
    const tail = a.run().tail;
    expect(copyLists(tail), name).toEqual([line]);
    expect(tail.split("\n"), name).not.toContain(HIT);
    for (const word of ["script", "alert", "Portugal", "Padaria"])
      expect(tail, `${name}: ${word}`).not.toContain(word);
  }
});

test(`${ITEM} AC-3: of two Language: lines the first is read, a carriage return is read, and a run that is not strict has no such line`, () => {
  const two = item(briefWith("Language: pt-PT\nLanguage: fr"));
  expect(briefLanguage(two.paths, two.work.id)).toEqual({ tag: "pt-pt" });
  const first = item(briefWith("Language: fr\nLanguage: pt-PT"));
  expect(briefLanguage(first.paths, first.work.id)).toEqual({ tag: "fr" });
  const crlf = item("Client: Padaria Sete\r\nLanguage: pt-PT\r\nAddress: Rua 7\r\n");
  expect(briefLanguage(crlf.paths, crlf.work.id)).toEqual({ tag: "pt-pt" });
  expect(crlf.run().tail.split("\n")).toContain(HIT);
  const loose = item(briefWith("Language: pt-PT"));
  recordSurface(loose.paths, loose.work.id, "operate", "extend", "2026-12-11");
  const tail = loose.run().tail;
  expect(copyLists(tail)).toEqual([]);
  expect(tail.split("\n")).not.toContain(HIT);
});

const TELLS = "plugins/core/skills/wizardingcode-design-copy/references/tells-pt.md";
const sectionOf = (text: string, heading: string): string => {
  const parts = text.split(`\n## ${heading}\n`);
  return parts.length === 2 ? ((parts[1] ?? "").split("\n## ")[0] ?? "") : "";
};
const listOf = (section: string, name: string): string[] => {
  const line = section.split("\n").filter((l) => l.startsWith(`${name}: `));
  return line.length === 1
    ? [...(line[0] ?? "").matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? "")
    : [];
};
/** The eight pages of the European section, each with the author its part names. */
const PAGES: [string, string, string][] = [
  [
    "Swaps in the European form",
    "Carlos Rocha",
    "https://ciberduvidas.iscte-iul.pt/consultorio/perguntas/os-verbos-liberar-e-libertar/29681",
  ],
  [
    "Swaps in the European form",
    "Público's Livro de Estilo",
    "https://static.publico.pt/nos/livro_estilo/16c-palavras.html",
  ],
  [
    "Address is a tell",
    "Lira Neto",
    "https://ciberduvidas.iscte-iul.pt/artigos/rubricas/idioma/por-que-e-melhor-nao-tratar-ninguem-por-voce-em-portugal/4577",
  ],
  [
    "Address is a tell",
    "Edite Prada",
    "https://ciberduvidas.iscte-iul.pt/consultorio/perguntas/diferencas-entre-o-portugues-europeu-e-o-portugues-do-brasil/13836",
  ],
  [
    "Words in fashion in Portugal",
    "Carlos Rocha",
    "https://ciberduvidas.iscte-iul.pt/consultorio/perguntas/alavancar-a-economia/33289",
  ],
  [
    "Words in fashion in Portugal",
    "António Bagão Félix",
    "https://ciberduvidas.iscte-iul.pt/artigos/rubricas/idioma/dez-palavras-na-moda-mas-feias/3584",
  ],
  [
    "Worn expressions",
    "Público's Livro de Estilo",
    "https://static.publico.pt/nos/livro_estilo/12-regras-c.html",
  ],
  [
    "Left out for this variant",
    "Carlos Rocha",
    "https://ciberduvidas.iscte-iul.pt/consultorio/perguntas/o-uso-do-termo-empoderamento-ii/35901",
  ],
];
const PARTS = [...new Set(PAGES.map(([part]) => part))];
const partOf = (section: string, part: string): string => {
  const lines = section.split("\n").filter((l) => l.startsWith(`- **${part}**`));
  return lines.length === 1 ? (lines[0] ?? "") : "";
};

test(`${ITEM} AC-4: the list holds the European section, its five parts each with its pages and authors, before how the list is used`, () => {
  const text = repoFile(TELLS);
  const european = sectionOf(text, "European Portuguese");
  expect(european).toContain(
    "No published list of tells for European Portuguese was found on 2026-12-11",
  );
  expect(PARTS).toHaveLength(5);
  for (const [part, author, url] of PAGES) {
    const line = partOf(european, part);
    expect(line.split(url), `${part}: ${url}`).toHaveLength(2);
    expect(line, `${part}: ${author}`).toContain(author);
  }
  expect(partOf(european, "Swaps in the European form")).toContain("`libertar`");
  expect(partOf(european, "Swaps in the European form")).toContain("`dar controlo`");
  expect(partOf(european, "Address is a tell")).toContain("none read speaks of advertising");
  expect(partOf(european, "Worn expressions")).toContain(
    '"como se sabe", "registe-se", "recorde-se"',
  );
  expect(partOf(european, "Left out for this variant")).toContain("`capacit`");
  for (const out of ["é de salientar", "importa referir", "do princípio ao fim", "chave na mão"])
    expect(text, out).not.toContain(out);
  const order = [
    "Where the list comes from",
    "European Portuguese",
    "What the engine reads",
    "How to use the list",
  ];
  const at = order.map((heading) => text.indexOf(`\n## ${heading}\n`));
  expect(at.every((n) => n > 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  expect(sectionOf(text, "Where the list comes from")).toContain(
    'What reference pages of Portugal say is in the section "European Portuguese".',
  );
});

test(`${ITEM} AC-4: the section of what the engine reads holds the engine's three lists, entry for entry`, () => {
  const reads = sectionOf(repoFile(TELLS), "What the engine reads");
  expect(reads).toContain("`copy/stock-phrase-pt`");
  expect(reads).toContain("a word typed without its accent or as an HTML entity is not found");
  expect(entries(STEMS).length).toBeGreaterThan(0);
  expect(listOf(reads, "Stems")).toEqual([...STOCK_PHRASES_PT.stems]);
  expect(listOf(reads, "Words")).toEqual([...STOCK_PHRASES_PT.words]);
  expect(listOf(reads, "Constructions")).toEqual([...STOCK_PHRASES_PT.constructions]);
  expect(listOf(reads, "Stems")).toEqual(entries(STEMS));
});

test(`${ITEM} AC-5: the brief skill names the Language: line, the copy skill the variant, and its sources the eight pages with their authors`, () => {
  expect(repoFile("plugins/core/skills/wizardingcode-design-brief/SKILL.md")).toContain(
    "`Client: <name>`, `Address: <address>` and `Language: <tag>` (the language the site speaks, as a tag such as `pt-PT`, `pt-BR` or `en`)",
  );
  expect(repoFile("plugins/core/skills/wizardingcode-design-copy/SKILL.md")).toContain(
    'The brief\'s `Language:` line says which variant: for `pt-PT`, read the section "European Portuguese" as well.',
  );
  const sources = sectionOf(
    repoFile("plugins/core/skills/wizardingcode-design-copy/sources.md"),
    "European Portuguese (item 2026-12-11-002)",
  );
  for (const [, author, url] of PAGES) {
    expect(sources.split(url), url).toHaveLength(2);
    expect(sources, author).toContain(author);
  }
  for (const words of [
    "Diário do Nordeste",
    "first in Público",
    "show no date",
    "read on 2026-12-11",
    "No list for the variant was found",
    "D-1",
    "the crew's own",
  ])
    expect(sources, words).toContain(words);
});

test(`${ITEM} AC-5: the gate reference names the rule and the tail line, and the frontend definition counts the rules as the engine does`, () => {
  const gate = repoFile("plugins/core/skills/crew/references/gate.md");
  expect(gate).toContain(
    "`copy/stock-phrase`, `copy/generic-action`, `copy/stock-phrase-pt` as defects",
  );
  expect(gate).toContain("`copy lists:`");
  expect(gate).toContain("`Language:`");
  const count = `${LINT_RULES.length} rule ids`;
  for (const file of [
    "docs/specs/2026-11-16-frontend-team-design.md",
    "plugins/core/teams/frontend.md",
  ]) {
    const text = repoFile(file);
    expect(text.split(count), file).toHaveLength(3);
    expect(
      [...text.matchAll(/\b\d+ rule ids\b/g)].map((m) => m[0]),
      file,
    ).toEqual([count, count]);
  }
});

test(`${ITEM} AC-5: the ledger holds the item's seven rows, each text in its file, and ADR 0017 holds the note under its own heading`, () => {
  const ledger = JSON.parse(repoFile("docs/sources/ledger.json")) as {
    sources: { name: string }[];
    rows: {
      source: string;
      rule: string;
      status: string;
      file?: string;
      text?: string;
      proof?: string;
      note?: string;
    }[];
  };
  const rows = ledger.rows.filter((r) => r.proof === "design-tells-pt.test.ts");
  expect(rows).toHaveLength(7);
  const files = rows.map((r) => r.file ?? "");
  expect(files.filter((f) => f === TELLS)).toHaveLength(5);
  expect(files).toContain("packages/engine/src/design-lint.ts");
  expect(files).toContain("plugins/core/skills/wizardingcode-design-brief/SKILL.md");
  for (const row of rows) {
    expect(row.source, row.rule).toBe("crew");
    expect(row.status, row.rule).toBe("in");
    expect((row.text ?? "").length, row.rule).toBeGreaterThanOrEqual(10);
    expect(repoFile(row.file ?? ""), row.rule).toContain(row.text ?? "\u0000");
    expect((row.note ?? "").length, row.rule).toBeGreaterThanOrEqual(10);
  }
  expect(ledger.sources.map((s) => s.name)).not.toContain("ciberduvidas");
  const heading = "## Note of 2026-12-11 (item 2026-12-11-002, the user's decision D-1)";
  const parts = repoFile("docs/adr/0017-outside-sources-enter-the-core-distilled.md").split(
    `${heading}\n`,
  );
  expect(parts).toHaveLength(2);
  const note = (parts[1] ?? "").split("\n## ")[0] ?? "";
  for (const words of [
    "No published list of tells for European Portuguese was found",
    "six of Ciberdúvidas and two of Público's Livro de Estilo",
    "the ledger's list of sources does not change",
    "`copy/stock-phrase-pt`, the crew's own",
    "the lint keeps its English rule",
    "stays out by D-1",
  ])
    expect(note.split(words), words).toHaveLength(2);
});
