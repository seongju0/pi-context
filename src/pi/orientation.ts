import {
  onDemandRecoveryGuidance,
  type OrientationPresentation,
} from "../core/projects/orientation-presentation.ts";

const onDemandWarning =
  "Hiding removes the topic from the active index and active context_search here and in referencing projects. Use context_project read or context_search with view: full for retained sources.";
export const piOrientationPresentation: OrientationPresentation = {
  inlineDocumentRead: (read) => ({ read }),
  documentRead: {
    tool: "context_document",
    input_defaults: { action: "read" },
    input_fields: {
      id: "source_owner_id",
      artifact_id: "artifact_id",
      expected_version: "version",
    },
  },
  documentReadGuidance:
    "To read any document here (including a direct-source Brief, foreign topic or archive), call document_read.tool with input_defaults and input_fields mapping each argument to its descriptor field (after applying document_defaults).",
  reviewGuidance: `Review once when relevant to the work, not on every turn. Use context_document with action: inspect, then read pinned evidence with context_document and context_search. Propose exact before/after lessons with rationale, scope and uncertainty. ${onDemandWarning} ${onDemandRecoveryGuidance} Use context_document with action: preview to estimate savings for this orientation only. Ask for explicit approval of the specific cleanup before using context_document save or set_context_state, and only within your assignment. Size or age alone is not a reason to cut. Use fresh pins and verify receipts and readback. Stop on drift or a partial save.`,
  onDemandWarning,
  excludedFromEstimate: "session guidance and the boundary marker",
};
