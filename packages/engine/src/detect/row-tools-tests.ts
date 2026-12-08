// The test, e2e, eval and frontend tools a row of a team's declaration is for, and what in a
// project shows each (ADR 0025's amendment of 2026-12-08, item 2026-12-08-005): a second table of
// the shape of `ROW_TOOLS`, keyed by the row's page, and the lookup over both. A row at one of
// these pages is told of whatever its state, and the line is no input of that state.

import { ROW_TOOLS, type RowTool } from "./row-tools.ts";
import type { ToolSigns } from "./tools.ts";

type Stacks = Readonly<Record<string, ToolSigns>>;

/** One entry a page, the pages of one tool sharing its signs. */
const at = (name: string, stacks: Stacks, ...pages: string[]): RowTool[] =>
  pages.map((page) => ({ page, name, stacks }));

const PROMPTFOO_FILE = { files: ["promptfooconfig.yaml"] };

/**
 * Fifteen tools at twenty-one pages, in the order of the item's spec. Each sign was read on
 * 2026-12-08 on the page named over its entry. Left out, and so never shown under a held row:
 * Playwright's and Chrome DevTools' servers and the MCP Inspector (run through `npx`, declared in
 * no manifest); Testcontainers (its row's skills are for Go and .NET, and a line for Node or
 * Python under them would mislead); shadcn (its page calls `components.json` optional and fixes no
 * place for it); Trunk and Magic UI (no package or file on the page read); Flutter, Dart and
 * Android (stacks whose manifests the engine does not read); `framer-motion`, Storybook's packages
 * and `next.config.*` (not read on a page that day); the eval and observability platforms, which
 * are another item's.
 */
export const TEST_AND_FRONTEND_ROW_TOOLS: readonly RowTool[] = [
  // The signs of the Cypress entry of `ROW_TOOLS`, read from it and not written twice.
  ...at(
    "Cypress",
    ROW_TOOLS.find((entry) => entry.name === "Cypress")?.stacks ?? {},
    "https://docs.cypress.io/cloud/integrations/cloud-mcp",
  ),
  // chromatic.com/docs/cli.
  ...at(
    "Chromatic",
    { node: { dependencies: ["chromatic"], files: ["chromatic.config.json"] } },
    "https://www.chromatic.com/docs/mcp",
    "https://chromatic.com/docs/llms/mcp.txt",
  ),
  // checklyhq.com/docs/cli/installation.
  ...at(
    "Checkly",
    { node: { dependencies: ["checkly"], files: ["checkly.config.ts", "checkly.config.js"] } },
    "https://www.checklyhq.com/docs/ai/mcp-server/tools.md",
    "https://github.com/checkly/checkly-plugin",
  ),
  // docs.currents.dev/getting-started/playwright/you-first-playwright-run.
  ...at(
    "Currents",
    { node: { dependencies: ["@currents/playwright"], files: ["currents.config.ts"] } },
    "https://github.com/currents-dev/playwright-best-practices-skill",
  ),
  // allurereport.org/docs/playwright, /docs/vitest, /docs/pytest.
  ...at(
    "Allure Report",
    {
      node: { dependencies: ["allure-playwright", "allure-vitest"] },
      python: { dependencies: ["allure-pytest"] },
    },
    "https://github.com/allure-framework/skills",
  ),
  // playwright.dev/docs/intro, playwright.dev/python/docs/intro.
  ...at(
    "Playwright",
    {
      node: { dependencies: ["@playwright/test"], files: ["playwright.config.ts"] },
      python: { dependencies: ["pytest-playwright", "playwright"] },
    },
    "https://github.com/microsoft/playwright-cli",
  ),
  // promptfoo.dev/docs/installation: its install is for the whole machine, so its file is a sign in every stack.
  ...at(
    "promptfoo",
    {
      node: { dependencies: ["promptfoo"], files: ["promptfooconfig.yaml"] },
      php: PROMPTFOO_FILE,
      python: PROMPTFOO_FILE,
      go: PROMPTFOO_FILE,
      rust: PROMPTFOO_FILE,
    },
    "https://www.promptfoo.dev/docs/integrations/mcp-server/",
    "https://www.promptfoo.dev/docs/integrations/agent-skill/",
    "https://github.com/promptfoo/promptfoo",
  ),
  // inspect.aisi.org.uk.
  ...at(
    "Inspect",
    { python: { dependencies: ["inspect-ai"] } },
    "https://github.com/meridianlabs-ai/inspect-skills",
  ),
  // deepeval.com/docs/getting-started.
  ...at(
    "DeepEval",
    { python: { dependencies: ["deepeval"] } },
    "https://github.com/confident-ai/eval-skills",
  ),
  // ui.nuxt.com/docs/getting-started/installation/nuxt.
  ...at("Nuxt UI", { node: { dependencies: ["@nuxt/ui"] } }, "https://github.com/nuxt/ui"),
  // motion.dev/docs/react-installation.
  ...at(
    "Motion",
    { node: { dependencies: ["motion"] } },
    "https://motion.dev/docs/ai-kit-install.md",
    "https://github.com/motiondivision/ai-kit",
  ),
  // storybook.js.org/docs/configure: "configured via a folder called `.storybook`".
  ...at(
    "Storybook",
    { node: { folders: [".storybook"] } },
    "https://github.com/storybookjs/storybook",
  ),
  // nextjs.org/docs/app/getting-started/installation.
  ...at(
    "Next.js",
    { node: { dependencies: ["next"] } },
    "https://github.com/vercel/next.js/tree/canary/skills",
  ),
  // gsap.com/docs/v3/Installation.
  ...at("GSAP", { node: { dependencies: ["gsap"] } }, "https://github.com/greensock/gsap-skills"),
  // docs.expo.dev/bare/installing-expo-modules.
  ...at(
    "Expo",
    { node: { dependencies: ["expo"] } },
    "https://docs.expo.dev/mcp.md",
    "https://github.com/expo/skills",
  ),
];

/** The entry one of the row tools' two tables holds for a row's page, or none. */
export function rowToolNamed(page: string): RowTool | undefined {
  return (
    ROW_TOOLS.find((entry) => entry.page === page) ??
    TEST_AND_FRONTEND_ROW_TOOLS.find((entry) => entry.page === page)
  );
}
