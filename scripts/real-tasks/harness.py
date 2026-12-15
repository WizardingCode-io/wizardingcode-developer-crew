"""The public harness's own words for one task (swebench 3.0.17, run through uv).

plan <rows.json> <instance id>          prints the task's build plan as JSON
grade <rows.json> <instance id> <log>   prints the graded tests of one test log as JSON

Nothing here decides what solved means: the specification, the test command, the log parser and the
report are the harness's (docs/benchmark/real-tasks/README.md).
"""

import json
import sys

from swebench.harness.constants import FAIL_TO_PASS, MAP_REPO_VERSION_TO_SPECS, PASS_TO_PASS
from swebench.harness.grading import get_eval_tests_report, get_resolution_status
from swebench.harness.log_parsers import MAP_REPO_TO_PARSER
from swebench.harness.test_spec.python import get_requirements, get_test_directives
from swebench.harness.test_spec.test_spec import make_test_spec


def main() -> None:
    command, rows_path, instance_id = sys.argv[1], sys.argv[2], sys.argv[3]
    rows = {row["instance_id"]: row for row in json.load(open(rows_path))}
    task = rows[instance_id]
    specs = MAP_REPO_VERSION_TO_SPECS[task["repo"]][task["version"]]
    if command == "plan":
        named = specs.get("packages")
        print(
            json.dumps(
                {
                    "repo": task["repo"],
                    "base_commit": task["base_commit"],
                    "python": specs["python"],
                    "packages": named,
                    "requirements": get_requirements(task) if named == "requirements.txt" else None,
                    "pip_packages": specs.get("pip_packages"),
                    "install": specs["install"],
                    "test_cmd": specs["test_cmd"],
                    "test": " ".join([specs["test_cmd"], *get_test_directives(task)]),
                }
            )
        )
        return
    if command == "grade":
        log = open(sys.argv[4], errors="replace").read()
        status = MAP_REPO_TO_PARSER[task["repo"]](log, make_test_spec(task))
        gold = {
            FAIL_TO_PASS: json.loads(task["FAIL_TO_PASS"]),
            PASS_TO_PASS: json.loads(task["PASS_TO_PASS"]),
        }
        report = get_eval_tests_report(status, gold)
        print(
            json.dumps(
                {
                    "resolution": get_resolution_status(report),
                    "failToPass": {
                        "passed": len(report[FAIL_TO_PASS]["success"]),
                        "failed": len(report[FAIL_TO_PASS]["failure"]),
                    },
                    "passToPass": {
                        "passed": len(report[PASS_TO_PASS]["success"]),
                        "failed": len(report[PASS_TO_PASS]["failure"]),
                    },
                }
            )
        )
        return
    raise SystemExit("usage: harness.py plan|grade <rows.json> <instance id> [<log>]")


if __name__ == "__main__":
    main()
