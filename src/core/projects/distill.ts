import {
  onDemandRecoveryGuidance,
  renderCompactSections,
  type OrientationPresentation,
} from "./orientation-presentation.ts";
import type { OrientationBundle } from "./session.ts";

type Pin = { artifact_id: string; expected_version: string };
type Change = Pin &
  (
    | { action: "replace_brief"; body: string }
    | { action: "shorten_description"; description: string }
    | { action: "on_demand" }
  );
export type DistillInput =
  | { action: "inspect" }
  | { action: "preview"; project: string; revision: number; changes: Change[] };

export class DistillInputError extends Error {}

type IndexEntry = OrientationBundle["document_index"][number];
const pin = ({ artifact_id, version }: IndexEntry): Pin => ({
  artifact_id,
  expected_version: version,
});

function inspect(bundle: OrientationBundle, presentation: OrientationPresentation) {
  const { footprint, documentEntryChars } = renderCompactSections(bundle, presentation);
  const protected_index_entries = { required_owner: 0, external: 0, archive: 0 };
  const optional: Array<Pin & { title: string; index_chars: number }> = [];
  bundle.document_index.forEach((entry, n) => {
    if (entry.role === "archive") protected_index_entries.archive++;
    else if (entry.source_owner_id !== bundle.selected) protected_index_entries.external++;
    else if (entry.required) protected_index_entries.required_owner++;
    else optional.push({ ...pin(entry), title: entry.title, index_chars: documentEntryChars[n] });
  });
  const { title, revision } = bundle.project.context;
  return {
    action: "inspect" as const,
    project: bundle.selected,
    revision,
    title,
    footprint,
    brief: pin(bundle.brief),
    optional_topics: optional.sort((a, b) => b.index_chars - a.index_chars).slice(0, 12),
    optional_topic_count: optional.length,
    protected_index_entries,
  };
}

export function distill(
  bundle: OrientationBundle,
  input: DistillInput,
  presentation: OrientationPresentation,
) {
  if (input.action === "inspect") return inspect(bundle, presentation);
  if (input.project !== bundle.selected)
    throw new DistillInputError("Distillation preview requires the attached project ID.");
  if (input.revision !== bundle.project.context.revision)
    throw new DistillInputError(
      "Stale project revision. Inspect again and reconcile the proposal.",
    );

  let brief = bundle.brief;
  const changes = new Map<string, Change>();
  for (const change of input.changes) {
    const { artifact_id, expected_version, action } = change;
    if (changes.has(artifact_id))
      throw new DistillInputError("Propose at most one change per artifact.");
    changes.set(artifact_id, change);
    const document =
      action === "replace_brief"
        ? bundle.brief
        : bundle.document_index.find(
            (entry) =>
              entry.artifact_id === artifact_id &&
              entry.source_owner_id === bundle.selected &&
              entry.role === "topic",
          );
    if (document?.artifact_id !== artifact_id)
      throw new DistillInputError(
        "Target the attached Brief or a currently indexed owner topic, not an archive, external or already on-demand document.",
      );
    if (document.version !== expected_version)
      throw new DistillInputError(
        "Stale document version. Inspect and read the current evidence again.",
      );
    if (action === "on_demand" && document.required)
      throw new DistillInputError("Required topics cannot be made on demand.");
    if (
      action === "shorten_description" &&
      (!change.description.trim() ||
        change.description.includes("\0") ||
        change.description.length >= document.description.length)
    )
      throw new DistillInputError(
        "Provide a nonblank description shorter than the current description.",
      );
    if (action === "replace_brief") {
      if (!change.body.trim())
        throw new DistillInputError("Provide a nonblank replacement Brief body.");
      // Match saveArtifact's full-body UTF-8 round trip, trim and final LF.
      const body = Buffer.from(change.body.trim() + "\n").toString("utf8");
      brief = { ...brief, body, chars: body.length };
    }
  }

  const document_index = bundle.document_index.flatMap((entry) => {
    if (entry.role !== "topic" || entry.source_owner_id !== bundle.selected) return [entry];
    const change = changes.get(entry.artifact_id);
    if (change?.action === "on_demand") return [];
    if (change?.action !== "shorten_description") return [entry];
    return [{ ...entry, description: Buffer.from(change.description).toString("utf8") }];
  });
  // Hiding removes index entries, not context references or bodies. Re-render
  // so a reference to a now-hidden entry is shown in full again.
  const { footprint: before } = renderCompactSections(bundle, presentation);
  const { footprint: after } = renderCompactSections(
    { ...bundle, brief, document_index },
    presentation,
  );
  return {
    action: "preview" as const,
    project: bundle.selected,
    revision: input.revision,
    before,
    after,
    savings_chars: before.total_chars - after.total_chars,
    estimate_limits:
      `JavaScript string characters, not tokens. Estimates only the attached project's orientation, including its review cue, excluding ${presentation.excludedFromEstimate}; revision, version, timestamps, status and other content are held fixed. Does not check semantic quality or grant approval.` +
      (input.changes.some(({ action }) => action === "on_demand")
        ? ` ${presentation.onDemandWarning} ${onDemandRecoveryGuidance}`
        : ""),
  };
}
