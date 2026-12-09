// The agent tools a row of a team's declaration is for, and what in a project shows each (ADR
// 0025's amendment of 2026-12-08, item 2026-12-08-007): a fourth table of the shape of
// `ROW_TOOLS`, keyed by the row's page; `row-tool-named.ts` looks a page up. A row at one of these
// pages is told of whatever its state, and the line is no input of that state.

import type { RowTool } from "./row-tools.ts";
import type { ToolSigns } from "./tools.ts";

type Stacks = Readonly<Record<string, ToolSigns>>;

/** One entry a page, the pages of one tool sharing its signs. */
const at = (name: string, stacks: Stacks, ...pages: string[]): RowTool[] =>
  pages.map((page) => ({ page, name, stacks }));

const names = (...dependencies: string[]): ToolSigns => ({ dependencies });

/**
 * The frameworks, the eval and observability platforms, the memory tools and the search services
 * of the agentic-os and researchers declarations, in that order. A sign of this table is a name a
 * manifest declares and nothing else: the tool's own package on an install line of the page named
 * over its entry, read on 2026-12-08 and matched whole. Left out, and so never shown under a row:
 * a page several tools share (`anthropics/claude-plugins-official`, `anthropics/skills`,
 * `laravel/boost`), which a table keyed by page cannot tell apart; a name other tools' projects
 * declare too (`openai`, `anthropic`, `@anthropic-ai/sdk`), so OpenAI's and the Claude Platform's
 * rows; a tool whose package was not read on a page (Graphiti, Letta, Arize AX, Pydantic, Google's
 * and Gemini's, Cognee, Hindsight, Supermemory, Helicone, Brave Search, Honcho, claude-mem,
 * basic-memory, Braintrust's TypeScript package); a tool no manifest declares (Context7, the MCP
 * Inspector, Playwright's server); the researchers' sets of skills and the memory documents (no
 * tool a project declares); Laravel MCP, Vercel's mcp-handler and Vercel's server (not agent tools
 * of this detection's list, the first two not read); the vector and search databases, which are
 * another item's.
 */
export const AGENT_ROW_TOOLS: readonly RowTool[] = [
  // langfuse.com/docs/observability/get-started.
  ...at(
    "Langfuse",
    {
      python: names("langfuse"),
      node: names("@langfuse/tracing", "@langfuse/otel", "@langfuse/openai", "@langfuse/langchain"),
    },
    "https://mcp.reference.langfuse.com",
    "https://langfuse.com/docs/api-and-data-platform/features/mcp-server.md",
    "https://github.com/langfuse/mcp-server-langfuse",
    "https://github.com/langfuse/skills",
  ),
  // comet.com/docs/opik/quickstart.
  ...at(
    "Opik",
    { python: names("opik"), node: names("opik") },
    "https://github.com/comet-ml/opik-mcp",
    "https://github.com/comet-ml/opik-skills",
  ),
  // arize.com/docs/phoenix/get-started, /tracing/llm-traces-1/quickstart-tracing-python.
  ...at(
    "Phoenix",
    {
      python: names("arize-phoenix", "arize-phoenix-otel"),
      node: names("@arizeai/phoenix-otel"),
    },
    "https://arize.com/docs/phoenix/integrations/mcp.md",
    "https://github.com/Arize-ai/phoenix/commit/747b518d1231fc5a8547028025dc3b0b08f1ce5a",
    "https://github.com/Arize-ai/phoenix",
  ),
  // docs.braintrust.dev/sdks/python/install-and-instrument.md.
  ...at(
    "Braintrust",
    { python: names("braintrust") },
    "https://braintrust.dev/docs/integrations/developer-tools/mcp.md",
    "https://github.com/braintrustdata/braintrust-skills",
  ),
  // docs.coreweave.com/weave/quickstart: Weave is the package of the two rows' tool.
  ...at(
    "Weights & Biases",
    { python: names("weave"), node: names("weave") },
    "https://github.com/wandb/wandb-mcp-server",
    "https://github.com/wandb/skills",
  ),
  // docs.langchain.com/langsmith/observability-quickstart.
  ...at(
    "LangSmith",
    { python: names("langsmith"), node: names("langsmith") },
    "https://docs.langchain.com/langsmith/langsmith-remote-mcp.md",
    "https://github.com/langchain-ai/langsmith-mcp-server",
    "https://github.com/langchain-ai/langsmith-skills",
  ),
  // docs.langchain.com/oss/{python,javascript}/{langchain,langgraph}/install: LangGraph is
  // LangChain's own library and has no row of its own.
  ...at(
    "LangChain",
    {
      python: names("langchain", "langgraph"),
      node: names("langchain", "@langchain/core", "@langchain/langgraph"),
    },
    "https://docs.langchain.com/use-these-docs.md",
    "https://github.com/langchain-ai/langchain-skills",
  ),
  // mastra.ai/docs/getting-started/manual-install.
  ...at(
    "Mastra",
    { node: names("@mastra/core", "mastra") },
    "https://mastra.ai/reference/build-with-ai/llms.txt",
    "https://github.com/mastra-ai/skills",
  ),
  // ai-sdk.dev/docs/getting-started/nodejs.
  ...at("Vercel AI SDK", { node: names("ai") }, "https://github.com/vercel/ai"),
  // docs.mem0.ai/quickstart.
  ...at(
    "Mem0",
    { python: names("mem0ai"), node: names("mem0ai") },
    "https://github.com/mem0ai/mem0-mcp",
    "https://github.com/mem0ai/mem0",
    "https://docs.mem0.ai/platform/mem0-mcp.md",
  ),
  // help.getzep.com/quickstart.
  ...at(
    "Zep",
    {
      python: names("zep-cloud"),
      node: names("@getzep/zep-cloud"),
      go: names("github.com/getzep/zep-go"),
    },
    "https://help.getzep.com/docs-mcp-server.md",
    "https://help.getzep.com/context-mcp-server.md",
    "https://github.com/getzep/building-with-zep-plugin",
  ),
  // docs.exa.ai/sdks/typescript-sdk-specification.
  ...at(
    "Exa",
    { python: names("exa-py"), node: names("exa-js") },
    "https://github.com/exa-labs/exa-mcp-server",
  ),
  // docs.tavily.com/sdk/python/quick-start, /sdk/javascript/quick-start.
  ...at(
    "Tavily",
    { python: names("tavily-python"), node: names("@tavily/core") },
    "https://github.com/tavily-ai/tavily-mcp",
  ),
  // docs.firecrawl.dev/sdks/python.md, /sdks/node.md.
  ...at(
    "Firecrawl",
    { python: names("firecrawl"), node: names("firecrawl") },
    "https://github.com/firecrawl/firecrawl-mcp-server",
  ),
];
