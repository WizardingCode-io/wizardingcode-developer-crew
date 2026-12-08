// What in a checkout shows the CI, the infrastructure tool, the cloud or the platform a row of a
// team's declaration is for (ADR 0025's amendment of 2026-12-08, item 2026-12-08-004). A sign is a
// file or a folder of a fixed name, or a file's ending, seen and never opened, with no link
// followed. The one file opened is `.git/config`, for GitHub, by the bounded read of services.ts.
// The line said of a row is no input of its state.

import { lstatSync, opendirSync } from "node:fs";
import { join } from "node:path";
import { isRegularFile } from "../fs.ts";
import type { Target } from "../types.ts";
import { originIsGitHub } from "./services.ts";

/** A tool of the table: the pages of its rows, where its signs are looked for, and the signs. */
export interface Platform {
  name: string;
  pages: readonly string[];
  /** A CI's sign stands at the checkout's root; a platform's file stands beside the app it deploys. */
  where: "root" | "root and targets";
  /** Regular files of these names. */
  files?: readonly string[];
  /** Folders at these paths, each part a folder and no link. */
  folders?: readonly (readonly string[])[];
  /** Regular files whose names end so. */
  extensions?: readonly string[];
  /** An origin that is GitHub's, by the checkout's own git config. */
  origin?: true;
}

/**
 * The closed table, each sign from the tool's own documentation as read on 2026-12-08. Left out,
 * because no file of a fixed name shows them or the file shows something else: Kubernetes, Argo
 * CD, Flux, Helm, Harness, Kubecost and OpenCost (manifests of any name, a chart in a folder of
 * any name); Ansible's platform, which `ansible.cfg` does not show; AWS beyond the CDK, Google
 * Cloud and Azure; LocalStack and what a Compose file shows by its content; containers as such,
 * which no row is for; Terraform in a folder that is no target.
 */
export const PLATFORMS: readonly Platform[] = [
  // docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax
  {
    name: "GitHub",
    pages: ["https://github.com/github/github-mcp-server"],
    where: "root",
    folders: [[".github", "workflows"]],
    origin: true,
  },
  // buildkite.com/docs/pipelines/configure/defining-steps
  {
    name: "Buildkite",
    pages: ["https://buildkite.com/docs/apis/mcp-server", "https://github.com/buildkite/skills"],
    where: "root",
    folders: [[".buildkite"]],
  },
  // learn.microsoft.com/en-us/azure/devops/pipelines/create-first-pipeline
  {
    name: "Azure Pipelines",
    pages: [
      "https://learn.microsoft.com/en-us/azure/devops/mcp-server/remote-mcp-server?view=azure-devops",
    ],
    where: "root",
    files: ["azure-pipelines.yml"],
  },
  // opentofu.org/docs/language/files
  {
    name: "OpenTofu",
    pages: ["https://github.com/opentofu/opentofu-mcp-server"],
    where: "root and targets",
    extensions: [".tofu", ".tf"],
  },
  // developer.hashicorp.com/terraform/language/files
  {
    name: "Terraform",
    pages: [
      "https://github.com/hashicorp/terraform-mcp-server",
      "https://github.com/hashicorp/agent-skills",
    ],
    where: "root and targets",
    extensions: [".tf"],
  },
  // pulumi.com/docs/iac/concepts/projects
  {
    name: "Pulumi",
    pages: ["https://github.com/pulumi/agent-skills"],
    where: "root and targets",
    files: ["Pulumi.yaml", "Pulumi.yml"],
  },
  // infracost.io/docs/features/config_file
  {
    name: "Infracost",
    pages: ["https://github.com/infracost/agent-skills"],
    where: "root and targets",
    files: ["infracost.yml", "infracost.yml.tmpl"],
  },
  // render.com/docs/infrastructure-as-code
  {
    name: "Render",
    pages: ["https://github.com/render-oss/skills"],
    where: "root and targets",
    files: ["render.yaml"],
  },
  // fly.io/docs/reference/configuration
  {
    name: "Fly.io",
    pages: ["https://github.com/superfly/skills"],
    where: "root and targets",
    files: ["fly.toml"],
  },
  // docs.railway.com/reference/config-as-code
  {
    name: "Railway",
    pages: ["https://github.com/railwayapp/railway-skills"],
    where: "root and targets",
    files: ["railway.toml", "railway.json"],
  },
  // docs.netlify.com/build/configure-builds/file-based-configuration
  {
    name: "Netlify",
    pages: ["https://github.com/netlify/context-and-tools"],
    where: "root and targets",
    files: ["netlify.toml"],
  },
  // developers.cloudflare.com/workers/wrangler/configuration
  {
    name: "Cloudflare Workers",
    pages: [
      "https://github.com/cloudflare/skills",
      "https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/",
    ],
    where: "root and targets",
    files: ["wrangler.jsonc", "wrangler.json", "wrangler.toml"],
  },
  // vercel.com/docs/project-configuration
  {
    name: "Vercel",
    pages: ["https://github.com/vercel/vercel-plugin"],
    where: "root and targets",
    files: ["vercel.json", "vercel.toml", "vercel.ts"],
  },
  // docs.aws.amazon.com/cdk/v2/guide/projects.html
  {
    name: "the AWS CDK",
    pages: [
      "https://github.com/awslabs/mcp/tree/main/src/aws-knowledge-mcp-server",
      "https://github.com/aws/agent-toolkit-for-aws",
    ],
    where: "root and targets",
    files: ["cdk.json"],
  },
];

/** The most entries of a folder a listing reads: what stands after them is not seen. */
export const LISTING_BOUND = 4096;

/** What opens a folder for a listing: `opendirSync`, or a test's own. */
export type OpenDir = (path: string) => {
  readSync(): { name: string; isFile(): boolean } | null;
  closeSync(): void;
};

/** Whether a folder is there, and no link to one: the stat never follows a link. */
function isFolder(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Whether each part of a path under a folder is a folder and no link, in turn. */
function folderAt(dir: string, parts: readonly string[]): boolean {
  let path = dir;
  for (const part of parts) {
    path = join(path, part);
    if (!isFolder(path)) return false;
  }
  return true;
}

/**
 * The endings, of those asked, that a regular file of a folder has, by one listing of at most
 * `LISTING_BOUND` entries: names alone are read, a link is no regular file, and the listing ends
 * once every ending is found. A folder that cannot be listed has none, and nothing is thrown.
 */
export function endingsIn(
  dir: string,
  endings: readonly string[],
  open: OpenDir = opendirSync,
): Set<string> {
  const found = new Set<string>();
  let handle: ReturnType<OpenDir>;
  try {
    handle = open(dir);
  } catch {
    return found;
  }
  try {
    for (let read = 0; read < LISTING_BOUND && found.size < endings.length; read++) {
      const entry = handle.readSync();
      if (entry === null) break;
      if (!entry.isFile()) continue;
      for (const ending of endings) if (entry.name.endsWith(ending)) found.add(ending);
    }
  } catch {
    // What was seen before the read failed is all that is told.
  } finally {
    try {
      handle.closeSync();
    } catch {
      // A handle that will not close is no sign of anything.
    }
  }
  return found;
}

const ALL_ENDINGS: readonly string[] = [
  ...new Set(PLATFORMS.flatMap((platform) => platform.extensions ?? [])),
];

/**
 * What a team's project form says under a row read at a page, for one checkout: a line for a page
 * of the table, null for any other. Each folder is listed once, whatever the number of rows that
 * ask for an ending, and no name found is kept or returned.
 */
export function platformSeer(
  root: string,
  targets: readonly Pick<Target, "path">[],
  open: OpenDir = opendirSync,
): (page: string) => string | null {
  const everywhere = [...new Set([root, ...targets.map((target) => join(root, target.path))])];
  const listed = new Map<string, Set<string>>();
  const endingsOf = (dir: string): Set<string> => {
    let found = listed.get(dir);
    if (found === undefined) {
      found = isFolder(dir) ? endingsIn(dir, ALL_ENDINGS, open) : new Set();
      listed.set(dir, found);
    }
    return found;
  };
  const shown = (platform: Platform): boolean => {
    if (platform.origin === true && originIsGitHub(root)) return true;
    const dirs = platform.where === "root" ? [root] : everywhere;
    return dirs.some(
      (dir) =>
        (platform.files ?? []).some((file) => isRegularFile(join(dir, file))) ||
        (platform.folders ?? []).some((parts) => folderAt(dir, parts)) ||
        (platform.extensions ?? []).some((ending) => endingsOf(dir).has(ending)),
    );
  };
  return (page) => {
    const platform = PLATFORMS.find((entry) => entry.pages.includes(page));
    if (platform === undefined) return null;
    return `  project: ${shown(platform) ? "shows" : "does not show"} ${platform.name}`;
  };
}
