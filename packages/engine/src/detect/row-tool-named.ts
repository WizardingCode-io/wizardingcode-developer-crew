// The lookup over the row tools' tables: which entry, if any, a table holds for a row's page.

import { ROW_TOOLS, type RowTool } from "./row-tools.ts";
import { AGENT_ROW_TOOLS } from "./row-tools-agents.ts";
import { DATA_ROW_TOOLS } from "./row-tools-data.ts";
import { DATABASE_ROW_TOOLS } from "./row-tools-databases.ts";
import { TEST_AND_FRONTEND_ROW_TOOLS } from "./row-tools-tests.ts";

/** The entry one of the row tools' tables holds for a row's page, or none. */
export function rowToolNamed(page: string): RowTool | undefined {
  return (
    ROW_TOOLS.find((entry) => entry.page === page) ??
    TEST_AND_FRONTEND_ROW_TOOLS.find((entry) => entry.page === page) ??
    DATA_ROW_TOOLS.find((entry) => entry.page === page) ??
    AGENT_ROW_TOOLS.find((entry) => entry.page === page) ??
    DATABASE_ROW_TOOLS.find((entry) => entry.page === page)
  );
}
