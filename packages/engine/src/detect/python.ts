import { join } from "node:path";
import { exists, readRegularText } from "../fs.ts";
import type { GateName } from "../types.ts";
import { MANIFEST_MAX_BYTES } from "./frameworks.ts";
import type { DetectedTarget, Detector } from "./types.ts";

const PREFIX: Record<string, string> = {
  uv: "uv run ",
  poetry: "poetry run ",
  pip: "python -m ",
};

export const pythonDetector: Detector = {
  stack: "python",
  detect(dir: string): DetectedTarget | null {
    // A marker that cannot be read is no marker: detection runs in the hooks too (finding 30).
    const pyproject = readRegularText(join(dir, "pyproject.toml"), MANIFEST_MAX_BYTES);
    if (pyproject === null && !exists(join(dir, "requirements.txt"))) return null;
    const manager = exists(join(dir, "uv.lock"))
      ? "uv"
      : exists(join(dir, "poetry.lock"))
        ? "poetry"
        : "pip";
    const prefix = PREFIX[manager] ?? "";
    const text = pyproject ?? "";
    const gates: Partial<Record<GateName, string>> = {};
    const hasPytest =
      /\[tool\.pytest/.test(text) ||
      exists(join(dir, "pytest.ini")) ||
      exists(join(dir, "conftest.py")) ||
      exists(join(dir, "tests"));
    if (hasPytest) gates.test = `${prefix}pytest`;
    if (/\[tool\.ruff/.test(text) || exists(join(dir, "ruff.toml"))) {
      gates.lint = `${prefix}ruff check .`;
    }
    if (/\[tool\.mypy/.test(text)) gates.typecheck = `${prefix}mypy .`;
    else if (/\[tool\.pyright/.test(text)) gates.typecheck = `${prefix}pyright`;
    return {
      stack: "python",
      packageManager: manager,
      gates,
      // pytest takes the files to run: a todo's gate runs the tests of its own files (SP7 §8.1).
      ...(hasPytest ? { testScoped: `${prefix}pytest {files}` } : {}),
    };
  },
};
