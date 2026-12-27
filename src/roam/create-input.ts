import { invalid, type Static } from "@earendil-works/pi-roam/v1";
import { validateProjectInput } from "../core/projects/inputs.ts";
import type { CreateProject } from "./contract.ts";

export function validateCreateInput(input: unknown): Static<typeof CreateProject> {
  const message = "Provide only a nonblank project title and outcome within their length limits.";
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => key !== "title" && key !== "outcome")
  )
    throw invalid("args", message);
  const params: unknown = { ...input, action: "create" };
  try {
    validateProjectInput(params);
    const { title, outcome } = params;
    if (title.trim() && outcome.trim()) return { title, outcome };
  } catch {
    // The validator can mention caller-provided field names.
  }
  throw invalid("args", message);
}
