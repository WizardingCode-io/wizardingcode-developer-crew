// Item 2026-12-01-003: a research run's evidence map and its validator (the researchers' definition,
// docs/specs/2026-11-15-researchers-team-design.md:206, and build-evidence-map's rules, line 275).
// The session writes `.crew/work/<id>/evidence-map.json`; the engine checks its structure, never
// that it is true: "Never describe a structurally valid map as proven true".

import { lstatSync } from "node:fs";
import { readRegular } from "./fs.ts";

/** The map as read: its text, the fault of a link or an oversize file, or null where there is none. */
export type MapInput = { text: string } | { fault: string } | null;

export interface MapCounts {
  positions: number;
  claims: number;
  evidence: number;
  unknowns: number;
  edges: number;
}

const MAP_MAX_BYTES = 256 * 1024;
const NODE_KINDS = ["position", "claim", "evidence", "unknown"] as const;
const EDGE_KINDS = ["supports", "contradicts", "qualifies", "missing"] as const;
const PREFIX = "evidence-map.json:";
/** A confidence given as a percentage ("80% confident", "confidence: 80%"); a figure a source gives is none. */
const CONFIDENCE =
  /\d+(?:\.\d+)?\s*%\s*(?:confident|confidence|likely|certain|sure)\b|\bconfidence\b[^.%\d]{0,20}\d+(?:\.\d+)?\s*%/i;

interface MapNode {
  id: string;
  kind: string;
  text: string;
  fact?: string;
  [key: string]: unknown;
}
interface MapEdge {
  from: string;
  to: string;
  kind: string;
  [key: string]: unknown;
}

/** The map file read as a regular file under the cap, never through a link. */
export function readMap(path: string): MapInput {
  const bytes = readRegular(path, MAP_MAX_BYTES);
  if (bytes === null) {
    // A link (or anything not a regular file) that exists is a fault; an absent file is no map.
    try {
      lstatSync(path);
      return { fault: "evidence-map.json is not a regular file under 256 KiB" };
    } catch {
      return null;
    }
  }
  if (bytes === "over cap")
    return { fault: "evidence-map.json is not a regular file under 256 KiB" };
  return { text: bytes.toString("utf8") };
}

/** An id as a fault names it: cut at 60 characters. */
const named = (id: string) => (id.length > 60 ? `${id.slice(0, 60)}…` : id);

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: Record<string, unknown>, keys: readonly string[]) =>
  keys.every((k) => typeof v[k] === "string");

function parse(text: string): { nodes: MapNode[]; edges: MapEdge[] } | string {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return `${PREFIX} not JSON`;
  }
  const shape = `${PREFIX} nodes and edges are arrays of objects with string fields`;
  if (!isObject(raw) || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) return shape;
  const nodesOk = raw.nodes.every(
    (n) =>
      isObject(n) &&
      strings(n, ["id", "kind", "text"]) &&
      (n.fact === undefined || typeof n.fact === "string"),
  );
  const edgesOk = raw.edges.every((e) => isObject(e) && strings(e, ["from", "to", "kind"]));
  if (!nodesOk || !edgesOk) return shape;
  return { nodes: raw.nodes as MapNode[], edges: raw.edges as MapEdge[] };
}

/** The map's faults in a fixed order, each naming its node or edge; none for a valid structure. */
export function mapFaults(text: string, factIds: readonly string[]): string[] {
  const parsed = parse(text);
  if (typeof parsed === "string") return [parsed];
  const { nodes, edges } = parsed;
  const faults: string[] = [];
  const edgeName = (e: MapEdge) => `edge ${named(e.from)} -> ${named(e.to)}`;
  for (const n of nodes)
    if (!(NODE_KINDS as readonly string[]).includes(n.kind))
      faults.push(
        `${PREFIX} node ${named(n.id)} has the kind ${named(n.kind)} (position, claim, evidence or unknown)`,
      );
  for (const e of edges)
    if (!(EDGE_KINDS as readonly string[]).includes(e.kind))
      faults.push(
        `${PREFIX} ${edgeName(e)} has the kind ${named(e.kind)} (supports, contradicts, qualifies or missing)`,
      );
  const seen = new Set<string>();
  for (const n of nodes) {
    if (seen.has(n.id)) faults.push(`${PREFIX} node id ${named(n.id)} is used twice`);
    seen.add(n.id);
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const e of edges)
    for (const end of [e.from, e.to])
      if (!byId.has(end)) faults.push(`${PREFIX} ${edgeName(e)} names no node ${named(end)}`);
  for (const n of nodes)
    if (n.kind === "evidence" && (n.fact === undefined || !factIds.includes(n.fact)))
      faults.push(`${PREFIX} evidence node ${named(n.id)} has no fact of conclave/researcher.md`);
  const kindOf = (id: string) => byId.get(id)?.kind;
  for (const n of nodes) {
    if (n.kind === "claim") {
      const supported = edges.some(
        (e) => e.to === n.id && e.kind === "supports" && kindOf(e.from) === "evidence",
      );
      const missing = edges.some(
        (e) => e.from === n.id && e.kind === "missing" && kindOf(e.to) === "unknown",
      );
      if (!supported && !missing)
        faults.push(
          `${PREFIX} claim ${named(n.id)} has no supports edge from an evidence node and no missing edge to an unknown node`,
        );
    }
    if (
      n.kind === "position" &&
      !edges.some((e) => e.to === n.id && e.kind === "supports" && kindOf(e.from) === "claim")
    )
      faults.push(`${PREFIX} position ${named(n.id)} has no supports edge from a claim`);
  }
  for (const e of edges)
    if (e.kind === "missing" && byId.has(e.to) && kindOf(e.to) !== "unknown")
      faults.push(`${PREFIX} missing ${edgeName(e)} points at a node that is not unknown`);
  const scored = (v: Record<string, unknown>) => "confidence" in v || "probability" in v;
  for (const n of nodes)
    if (scored(n))
      faults.push(`${PREFIX} node ${named(n.id)} carries a confidence or probability field`);
  for (const e of edges)
    if (scored(e))
      faults.push(`${PREFIX} ${edgeName(e)} carries a confidence or probability field`);
  for (const n of nodes)
    if (CONFIDENCE.test(n.text))
      faults.push(`${PREFIX} node ${named(n.id)} gives a confidence as a percentage`);
  return faults;
}

/** The map's counts for status, or null where it does not parse. */
export function mapCounts(text: string): MapCounts | null {
  const parsed = parse(text);
  if (typeof parsed === "string") return null;
  const count = (kind: string) => parsed.nodes.filter((n) => n.kind === kind).length;
  return {
    positions: count("position"),
    claims: count("claim"),
    evidence: count("evidence"),
    unknowns: count("unknown"),
    edges: parsed.edges.length,
  };
}

/** The status line of a valid map. */
export function mapLine(c: MapCounts): string {
  return `  evidence map: ${c.positions} positions, ${c.claims} claims, ${c.evidence} evidence, ${c.unknowns} unknowns, ${c.edges} edges; a valid structure, not proof the answer is true`;
}
