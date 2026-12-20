// Read-only adapters for saved Pi records. These names are never executable tools.
import type { Native } from "./evidence.ts";

export const historicalActions: Record<string, string[]> = {
  context: ["status", "list", "search", "read", "attach", "refresh", "detach"],
  context_project: ["status", "list", "search", "get", "create", "resume", "refresh", "leave"],
  context_discovery: ["list", "search"],
  context_project_record: [],
  context_project_checkpoint: [],
  context_project_tighten: [],
  context_project_ack: [],
  context_project_artifact: ["read", "upsert"],
  context_project_search: [],
  context_project_recap: [],
};

// Only fields that denoted projects in the original tool contract.
// In particular, context.id identifies knowledge, not a project.
export function historicalOwner(tool: string, args: Native): unknown {
  if (/^context_project_(record|checkpoint|artifact|tighten|ack)$/.test(tool)) return args.id;
  if (tool === "context_project" && ["get", "resume"].includes(args.action)) return args.selector;
  if (tool === "context_project_search") return args.selector;
  if ((tool === "context_discovery" || tool === "context") && args.action === "search")
    return args.scope_project_id;
  if (
    tool === "context" &&
    (args.action === "attach" || (args.action === "read" && args.kind === "project"))
  )
    return args.selector;
}

export const historicalSourceKeys = [
  "grounding",
  "artifact_catalog",
  "required_artifacts",
] as const;
