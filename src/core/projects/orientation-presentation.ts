import { isDeepStrictEqual } from "node:util";
import { literalBlock, renderOrientation, type DocumentFields } from "./brief.ts";
import type { OrientationBundle } from "./session.ts";

type DocumentRead = OrientationBundle["brief"]["read"];

/** Host-specific syntax, access and guidance. The compact Markdown never grants access. */
export type OrientationPresentation = {
  omitDirectory?: boolean;
  inlineDocumentRead: (read: DocumentRead, selected: string) => object;
  documentRead: object;
  documentReadGuidance: string;
  reviewGuidance: string;
  onDemandWarning: string;
  excludedFromEstimate: string;
  /** A host may arrange the same rendered parts in independent prompt sections. */
  sections?: (
    parts: ReturnType<typeof renderOrientation>["parts"],
  ) => readonly [string, ...string[]];
};

export const onDemandRecoveryGuidance =
  "Before hiding, keep its full artifact ID in the discoverable Brief. A recorded version is provenance and can go stale.";

const ORIENTATION_REVIEW_CHARS = 48_000;
const TOPIC_NEAR_LIMIT_CHARS = 95_000;

function topicCapacityNote({ selected, document_index }: OrientationBundle) {
  const labels: string[] = [];
  let additional = 0;
  // The index already excludes hidden topics but can include foreign and historical sources.
  for (const [index, entry] of document_index.entries()) {
    if (
      entry.chars >= TOPIC_NEAR_LIMIT_CHARS &&
      entry.source_owner_id === selected &&
      entry.role === "topic" &&
      entry.lifecycle === "current" &&
      !entry.read_only
    ) {
      if (labels.length < 3) labels.push(`Document ${index + 1}`);
      else additional++;
    }
  }
  if (!labels.length) return "";
  const more = additional ? ` (+${additional} more)` : "";
  return `Topic capacity: ${labels.join(", ")}${more}. Near the 100,000-character authoring limit (95,000+ stored characters, including final newline; not an exact edit budget). If extending one, prefer revising in place; propose distilling or splitting only for a clear reason.`;
}

function compactMarkdown(bundle: OrientationBundle, presentation: OrientationPresentation) {
  const options = {
    omitDirectory: presentation.omitDirectory,
    compactMetadata: true,
    documentIndexNote: topicCapacityNote(bundle),
  };
  const inlineMetadata = ({ read, ...record }: DocumentFields) => ({
    ...record,
    ...presentation.inlineDocumentRead(read, bundle.selected),
  });
  const plain = renderOrientation(bundle, { ...options, documentMetadata: inlineMetadata });
  if (!bundle.document_index.length) return plain;

  const document_defaults = {
    role: "topic",
    format: "markdown",
    source_owner_id: bundle.selected,
    applies_to: [],
    read_only: false,
  };
  const documentIndexLegend = [
    `Missing document fields use document_defaults. ${presentation.documentReadGuidance}`,
    "In the Owner's context_refs, from_document points to Document N here and supplies id (reference_id), source_owner_id, artifact_id, reason and origin if present.",
    literalBlock(
      JSON.stringify({ document_defaults, document_read: presentation.documentRead }),
      "json",
    ),
  ].join("\n\n");

  // Preserve the ref list and its order. Link only refs whose shared fields have
  // an exact indexed counterpart; hidden, unindexed and grounding refs stand alone.
  const indexed = new Map(
    bundle.document_index.map((entry, n) => [entry.reference_id, { entry, number: n + 1 }]),
  );
  const ownerContextRefs = bundle.project.context.context_refs.map((ref) => {
    if (ref.kind !== "artifact") return ref;
    const match = indexed.get(ref.id);
    if (
      !match ||
      match.entry.source_owner_id !== ref.source_owner_id ||
      match.entry.artifact_id !== ref.artifact_id ||
      match.entry.reason !== ref.reason ||
      !isDeepStrictEqual(match.entry.origin, ref.origin)
    )
      return ref;
    return {
      from_document: match.number,
      kind: ref.kind,
      follow: ref.follow,
      requirement: ref.requirement,
    };
  });
  const factored = renderOrientation(bundle, {
    ...options,
    documentIndexLegend,
    ownerContextRefs,
    // A native Brief keeps its own read target; index factoring cannot change it.
    selectedBriefMetadata: presentation.sections ? inlineMetadata : undefined,
    documentMetadata: ({
      read: _,
      role,
      format,
      source_owner_id,
      applies_to,
      read_only,
      ...record
    }) => ({
      ...record,
      ...(role !== document_defaults.role ? { role } : {}),
      ...(format !== document_defaults.format ? { format } : {}),
      ...(source_owner_id !== document_defaults.source_owner_id ? { source_owner_id } : {}),
      ...(applies_to.length ? { applies_to } : {}),
      ...(read_only !== document_defaults.read_only ? { read_only } : {}),
    }),
  });
  return factored.markdown.length < plain.markdown.length ? factored : plain;
}

export function renderCompactSections(
  bundle: OrientationBundle,
  presentation: OrientationPresentation,
) {
  const { markdown, parts, documentIndexChars, documentEntryChars } = compactMarkdown(
    bundle,
    presentation,
  );
  const sections = [...(presentation.sections?.(parts) ?? [markdown])];
  const orientationChars = sections.reduce((sum, section) => sum + section.length, 0);
  const sourceBriefChars = bundle.grounding.reduce(
    (sum, source) => sum + source.brief.body.length,
    0,
  );
  const cue =
    orientationChars < ORIENTATION_REVIEW_CHARS
      ? ""
      : [
          "",
          "## Context maintenance review",
          `Orientation before this note: ${orientationChars} characters. Selected Brief body: ${bundle.brief.body.length}; document index: ${documentIndexChars}; direct-source Brief bodies: ${sourceBriefChars}. Topic bodies are available on demand.`,
          presentation.reviewGuidance,
        ].join("\n\n");
  sections[sections.length - 1] += cue;
  return {
    sections,
    documentEntryChars,
    footprint: {
      orientation_chars: orientationChars,
      review_cue_chars: cue.length,
      total_chars: orientationChars + cue.length,
      brief_body_chars: bundle.brief.body.length,
      document_index_chars: documentIndexChars,
      direct_source_brief_body_chars: sourceBriefChars,
    },
  };
}

export function renderCompactOrientation(
  bundle: OrientationBundle,
  presentation: OrientationPresentation,
) {
  const {
    sections: [text],
    ...measurements
  } = renderCompactSections(bundle, presentation);
  return { text, ...measurements };
}
