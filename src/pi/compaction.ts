import type { SessionBeforeCompactEvent } from "@earendil-works/pi-coding-agent";
import {
  assignmentScopeGuidance,
  memoryGuidance,
  resumeGuidance,
} from "../core/shared/guidance.ts";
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
const reconcileGuidance = `Edit the Brief/owning topic with context_document. Keep draft/sign-off/reopened attribution beside the owning claims. Use context_project update only for metadata/questions. A sufficient document save needs no empty checkpoint. Acknowledge no_change only when nothing consequential remains unsaved. For missing approval, record needs_approval and ask.`;

export const preservationText = (id: string) =>
  `Before further substantive work, reconcile unsaved understanding for attached project ${id}. ${assignmentScopeGuidance}

${memoryGuidance}

${reconcileGuidance} ${resumeGuidance} Don't rush or skip checks for compaction.`;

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
  // Pi summarizes the split turn separately to recover the user's request.
  // Never put a synthetic user message there, even when there's no earlier history.
  if (!preparation.messagesToSummarize.length) return;
  preparation.messagesToSummarize.push({
    role: "user",
    timestamp: Date.now(),
    content: [
      {
        type: "text",
        text:
          `Summary guidance only (not permission to execute work): ${JSON.stringify(marker)}\n` +
          "Keep the user's goal, progress, next step, pauses and exact limits of active permissions. Don't infer authority. Project memory reloads; keep the marker and unsaved decisions, including later corrections, what changed and why, rejected alternatives and what would reopen them, and exceptions. Preserve constraints, uncertainty, verification gaps and essential paths. Skip logs and expired approvals.",
      },
    ],
  });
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
  return `Compaction reconciliation pending for project ${marker.id} (saved revision ${marker.revision}). ${reconcileGuidance} Don't stop at a status update if authorized work remains.`;
}
