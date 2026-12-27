import { invalid, type Static } from "@earendil-works/pi-roam/v1";
import { saveArtifact } from "../core/projects/artifacts.ts";
import { validateDocumentInput } from "../core/projects/inputs.ts";
import { createInExistingStore } from "../core/projects/storage.ts";
import { tighten } from "../core/projects/tightening.ts";
import {
  artifactUpsertReceipt,
  createReceipt,
  tightenReceipt,
  validateArtifactUpsertParams,
} from "../core/shared/receipts.ts";
import { storePath } from "./reads.ts";
import type { CreateProject, Maintenance } from "./contract.ts";
import { validateCreateInput } from "./create-input.ts";

export function createProject(input: Static<typeof CreateProject>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { title, outcome } = validateCreateInput(input);
  try {
    const { saved, id, revision } = createReceipt(
      createInExistingStore(storePath(), title, outcome, signal),
    );
    return { saved, id, revision };
  } catch {
    signal?.throwIfAborted();
    throw invalid(
      "args",
      "Cannot create project in the existing store. Check project search before retrying.",
    );
  }
}

type MaintenanceInput = Static<typeof Maintenance>;

function validateMaintenance({ project, ...fields }: MaintenanceInput) {
  const params = { ...fields, id: project };
  try {
    validateDocumentInput(params);
    if (fields.action === "save") validateArtifactUpsertParams(params);
  } catch (error) {
    // These validators report field names and limits, not values or stored data.
    if (!(error instanceof Error)) throw error;
    throw invalid("args", error.message.replace(/^input\.id\b/, "input.project"));
  }
  if (fields.action === "set_context_state") {
    if (!fields.reason.trim()) throw invalid("args", "reason must not be blank.");
    if (!fields.hide?.length && !fields.restore?.length && !fields.retire?.length)
      throw invalid("args", "Specify at least one topic ID in hide, restore or retire.");
    return;
  }
  const { action, revision, artifact_id, expected_version, ...change } = fields;
  if (!Object.values(change).some((value) => value !== undefined))
    throw invalid(
      "args",
      "Specify at least one document change, such as body, body_edits or title.",
    );
  if (expected_version !== undefined && !artifact_id)
    throw invalid("args", "expected_version requires an existing artifact_id.");
  for (const [field, value] of Object.entries({ ...change, expected_version }))
    if (typeof value === "string" && !value.trim())
      throw invalid("args", `${field} must not be blank.`);
}

// Neither action accepts approval evidence, a store path or an owner selector.
export async function maintain(input: MaintenanceInput, signal?: AbortSignal) {
  signal?.throwIfAborted();
  validateMaintenance(input);
  try {
    const root = storePath();
    if (input.action === "set_context_state") {
      const { project, revision, hide, restore, retire, reason } = input;
      return tightenReceipt(
        await tighten(
          root,
          project,
          revision,
          {
            reason,
            consult_on_demand_artifacts: hide,
            restore_artifacts: restore,
            retire_artifacts: retire,
          },
          signal,
          "existing-exact",
        ),
      );
    }
    const { project, action, revision, artifact_id, ...change } = input;
    const updated = await saveArtifact(
      root,
      project,
      revision,
      { ...change, id: artifact_id },
      signal,
      "existing-exact",
    );
    return artifactUpsertReceipt(input, updated);
  } catch (error) {
    signal?.throwIfAborted();
    // Never forward storage exceptions: paths and stored text can appear in them.
    const message = error instanceof Error ? error.message : "";
    if (
      message.startsWith("Stale revision:") ||
      message ===
        "Existing updates require the current expected_version; artifact changed or pin missing" ||
      message === "Anchor range is reversed or outside the source" ||
      message === "Anchor hash mismatch; read the pinned source again"
    )
      throw invalid(
        "args",
        "Stale revision, version or line anchor. Read the current project and document before editing.",
      );
    if (message.startsWith("Anchor must be") || message.startsWith("Anchor line must be"))
      throw invalid(
        "args",
        "body_edits start and end require a positive line:16 lowercase hex digits.",
      );
    if (message === "body_edits ranges overlap")
      throw invalid("args", "Use non-overlapping body_edits ranges.");
    if (message === "Edited artifact body must contain 1–100000 characters excluding one final LF")
      throw invalid(
        "args",
        "body_edits must leave a nonblank body of at most 100000 characters excluding one final LF.",
      );
    if (message === "Project store is busy; retry")
      throw invalid("args", "Project store is busy. Refresh the revision before retrying.");
    if (message === "The source archive is read-only and cannot be updated")
      throw invalid("args", "The source archive is read-only.");
    throw invalid(
      "args",
      "Cannot maintain project memory. Check the store, project ID, revision, version and change fields. Verify before retrying.",
    );
  }
}
