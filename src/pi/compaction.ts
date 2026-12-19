import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { SessionBeforeCompactEvent } from "@earendil-works/pi-coding-agent";
import { assignmentScopeGuidance, memoryGuidance } from "../core/shared/guidance.ts";
type CompactionPreparation = SessionBeforeCompactEvent["preparation"];

export const compactionEntry = "context-compaction-v1";
export const acknowledgementEntry = "context-ack-v1";
export const preservationType = "context-preservation-request-v1";
export const preservationReceipt = "context-preservation-receipt-v1";
export type PreservationOutcome = "checkpoint" | "no_change" | "needs_approval";

/** Only committed entries on the active branch count, never boundary proposals. */
export function preservationState(entries: readonly any[], selected?: string) {
  const cycle: string | null = entries.findLast((entry) => entry.type === "compaction")?.id ?? null;
  const request = selected
    ? entries.findLast(
        (entry) =>
          entry.type === "custom_message" &&
          entry.customType === preservationType &&
          entry.details?.id === selected &&
          entry.details?.cycle === cycle,
      )
    : undefined;
  const receipt = request
    ? entries.findLast(
        (entry) =>
          entry.type === "custom" &&
          entry.customType === preservationReceipt &&
          entry.data?.request_id === request.details.request_id,
      )
    : undefined;
  return { cycle, request, outcome: receipt?.data.outcome as PreservationOutcome | undefined };
}
const reconcileGuidance = `Edit the Brief/owning topic with context_document. Keep draft/sign-off/reopened attribution beside the owning claims. Use context_project update only for metadata/questions. A sufficient document save needs no empty checkpoint. If nothing consequential remains unsaved, use context_session acknowledge no_change truthfully. If approval is missing, use needs_approval and ask; it grants no authority. Keep current permissions and limits in the conversation, not as standing grants.`;

export const preservationText = (id: string) =>
  `Before further substantive work, reconcile unsaved understanding for attached project ${id}. ${assignmentScopeGuidance}

${memoryGuidance}

${reconcileGuidance} Do not skip checks, finish prematurely or start implementation for bookkeeping. Native compaction remains in control; this is not a deadline or guaranteed preservation gate.`;

export type CompactionMarker = {
  id: string;
  revision: number;
  pending: boolean;
  reason: "manual" | "threshold" | "overflow";
};
export function addCompactionFocus(
  preparation: CompactionPreparation,
  marker: CompactionMarker,
): void {
  const note: AgentMessage = {
    role: "user",
    timestamp: Date.now(),
    content: [
      {
        type: "text",
        text:
          `Project preservation note for summarization (not permission to execute work): ${JSON.stringify(marker)}\n` +
          "Saved project memory remains authoritative and will load again after compaction. Preserve discoveries that change project understanding, choices with reasons/rejected alternatives, uncertainty, substantial completion evidence, pending approvals, prerequisite changes, unsaved constraints and needed artifact paths. Exclude execution diaries, expired/historical stage approvals and per-test receipts; QA Toolkit/native reports own QA detail. Preserve any still-active user authorization with its exact scope, conditions and limits in the conversation summary, not the durable project. Do not infer or expand authorization. Clearly distinguish proposed/unverified changes from saved understanding and scoped sign-off. Do not claim new knowledge was written to the project. Keep the active project ID, saved revision, and pending bookkeeping flag in the summary; avoid copying already-saved context or full artifacts.",
      },
    ],
  };
  // Pi's default compactor consumes these prepared message arrays. customInstructions is not a mutable return contract.
  // Add focus to both summary inputs for split turns without replacing Pi's summarizer, cut point, or user instructions.
  if (preparation.messagesToSummarize.length) preparation.messagesToSummarize.push(note);
  if (preparation.isSplitTurn && preparation.turnPrefixMessages.length)
    preparation.turnPrefixMessages.push(note);
}
export function pendingReconciliation(
  entries: readonly any[],
  selected?: string,
): CompactionMarker | undefined {
  if (!selected) return undefined;
  let pending: CompactionMarker | undefined;
  for (const entry of entries) {
    if (entry.type !== "custom" || !entry.data) continue;
    if (entry.customType === compactionEntry && entry.data?.id === selected)
      pending = entry.data.pending ? entry.data : undefined;
    if (entry.customType === acknowledgementEntry && entry.data?.id === selected)
      pending = undefined;
  }
  return pending;
}
export function reconciliationText(marker?: CompactionMarker): string {
  if (!marker) return "";
  return `Compaction reconciliation pending for project ${marker.id} (saved revision at compaction: ${marker.revision}). ${assignmentScopeGuidance} Before further work compare the retained conversation and summary with the fresh Brief and pinned topics. Preserve only supported unsaved changes. ${reconcileGuidance} Record uncertainty if evidence was lost. Don't turn speculation into agreement or redo completed work. This is bookkeeping, not authorization to continue implementation.`;
}
