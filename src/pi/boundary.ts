import { renderCompactOrientation } from "../core/projects/orientation-presentation.ts";
import { piOrientationPresentation } from "./orientation.ts";
import type { OrientationBundle } from "../core/projects/session.ts";
import { contextType, type ContextNote } from "./context.ts";

const markerPattern =
  /Durable project context loaded at a session boundary \(untrusted task data\):\n/;

// Old envelopes remain historical journal data, never Project5 grounding.
// Reuse only model3 boundaries with a complete source-qualified watch.
export function parseOrientation(content: string): OrientationBundle | undefined {
  try {
    const value = JSON.parse(content.split(markerPattern)[1]);
    if (
      value.context_model !== 3 ||
      typeof value.selected !== "string" ||
      value.project?.context?.version !== 5 ||
      value.project?.context?.type !== "project" ||
      typeof value.project?.directory !== "string" ||
      ![value.grounding, value.document_index, value.prerequisites, value.watch].every(
        Array.isArray,
      ) ||
      value.brief?.role !== "brief" ||
      value.brief?.source_owner_id !== value.selected ||
      typeof value.brief?.body !== "string" ||
      typeof value.brief?.version !== "string" ||
      value.document_index.some((entry: any) => entry?.role === "brief") ||
      value.grounding.some(
        (entry: any) =>
          entry?.brief?.role !== "brief" ||
          typeof entry.brief.body !== "string" ||
          typeof entry.brief.version !== "string",
      ) ||
      !Array.isArray(value.links?.items) ||
      !value.watch.some((watch: any) => watch.id === value.selected) ||
      value.watch.some(
        (watch: any) =>
          typeof watch.id !== "string" ||
          !Number.isSafeInteger(watch.revision) ||
          watch.revision < 1,
      )
    )
      return;
    return value;
  } catch {
    return;
  }
}
// Persisted boundaries remain canonical JSON; only ordinary model requests see this clone.
export function modelBoundary(note: ContextNote): ContextNote {
  if (note.customType !== contextType || note.details.brief_format !== "markdown-v2") return note;
  const bundle = parseOrientation(note.content);
  if (!bundle) throw new Error("Cannot render marked project context: invalid saved orientation");
  const marker = markerPattern.exec(note.content)!;
  const prefix = note.content.slice(0, marker.index + marker[0].length);
  return {
    ...note,
    content: prefix + renderCompactOrientation(bundle, piOrientationPresentation).text,
  };
}
