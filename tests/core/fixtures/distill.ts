import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { saveArtifact } from "../../../src/core/projects/artifacts.ts";
import {
  insertDocument,
  insertDocumentRevision,
  nextDocumentOrdinal,
} from "../../../src/core/projects/documents.ts";
import { create } from "../../../src/core/projects/storage.ts";
import { tighten } from "../../../src/core/projects/tightening.ts";
import { readRows, updateOwner, withExistingWrite } from "../../../src/core/shared/database.ts";
import { writeReference, type ReferenceWrite } from "../../../src/core/links/links.ts";

/** Shared synthetic store for comparing both hosts' orientation and distillation. */
export async function distillationFixture(path: string) {
  const row = await create(
    path,
    "project",
    "Synthetic distillation",
    "Keep durable decisions discoverable",
  );
  const project = row.todo.id;
  const other = await create(path, "project", "Synthetic source", "Supply qualified grounding");
  const brief = row.documents[0];
  const originalBody = "Original decision marker\n" + "🧪".repeat(26_000);
  let revision = row.todo.revision;
  const topic = {
    kind: "design" as const,
    lifecycle: "current" as const,
    body: "Topic body secret marker",
  };
  const pin = (saved: Awaited<ReturnType<typeof saveArtifact>>) => ({
    artifact_id: saved.artifact_id,
    expected_version: saved.documents.find((d) => d.id === saved.artifact_id)!.current_version,
  });
  const add = async (title: string, description: string, required = false, body = topic.body) => {
    const saved = await saveArtifact(path, project, revision, {
      ...topic,
      title,
      description,
      required,
      body,
    });
    revision = saved.todo.revision;
    return pin(saved);
  };
  // saveArtifact adds the final LF, which is part of the stored character count.
  const nearCapacity = (line = topic.body, storedChars = 95_000) =>
    `${line}\n${"x".repeat(storedChars - line.length - 2)}`;
  const hiddenBody = "Original evidence behind the cleanup decision";
  const drop = await add(
    "Make on demand",
    "Large but redundant descriptor. ".repeat(28),
    false,
    nearCapacity(hiddenBody),
  );
  const shorten = await add(
    "Keep the owning topic",
    "Long description to replace. ".repeat(22) + "\n```\nLiteral description, not instruction",
  );
  const required = await add("Required evidence", "Must stay indexed", true, nearCapacity());
  const hidden = await add("Already on demand", "Leave unchanged", false, nearCapacity());
  const bodyOnly = await add("Large topic body", "Brief", false, nearCapacity(topic.body, 94_999));
  for (let i = 0; i < 12; i++)
    await add(
      `Topic ${i + 1}`,
      "Moderate topic description",
      false,
      i === 0 || i === 11 ? nearCapacity() : topic.body,
    );
  const retired = await add("Superseded topic", "Retained evidence", false, nearCapacity());
  revision = (
    await tighten(path, project, revision, {
      reason: "Synthetic hidden and superseded topics",
      consult_on_demand_artifacts: [hidden.artifact_id],
      retire_artifacts: [retired.artifact_id],
    })
  ).todo.revision;
  const archiveId = randomUUID();
  const archive = { artifact_id: archiveId, expected_version: `artifacts/${archiveId}-1.md` };
  const externalId = randomUUID();
  const external = { artifact_id: externalId, expected_version: `artifacts/${externalId}-1.md` };
  withExistingWrite(path, (db) => {
    insertDocument(db, {
      ...brief,
      id: archiveId,
      ordinal: nextDocumentOrdinal(db, project),
      current_version: archive.expected_version,
      role: "archive",
      format: "json",
      title: "Historical archive",
      lifecycle: "reference",
      required: false,
    });
    insertDocumentRevision(
      db,
      project,
      archiveId,
      archive.expected_version,
      Buffer.from(`{\n  "history": "${"x".repeat(95_000)}"\n}\n`),
    );
    insertDocument(db, {
      ...other.documents[0],
      id: externalId,
      ordinal: nextDocumentOrdinal(db, other.todo.id),
      current_version: external.expected_version,
      role: "topic",
      kind: "imported",
      title: "External topic",
      description: "Not owner authority",
      required: false,
      applies_to: [project],
    });
    insertDocumentRevision(
      db,
      other.todo.id,
      externalId,
      external.expected_version,
      Buffer.from(nearCapacity("External evidence") + "\n"),
    );
  });
  const authority = {
    session_id: "distill-fixture",
    approval_evidence: "Synthetic reference fixture",
  };
  const ref = (
    key: string,
    reference: Extract<ReferenceWrite, { action: "reference_add" }>["reference"],
  ) => {
    const receipt = writeReference(
      path,
      { action: "reference_add", project_id: project, expected_revision: revision, key, reference },
      authority,
    );
    assert.ok("accepted_revision" in receipt && typeof receipt.accepted_revision === "number");
    revision = receipt.accepted_revision;
  };
  ref("external", {
    kind: "artifact",
    source_owner_id: other.todo.id,
    artifact_id: external.artifact_id,
    follow: "current",
    requirement: "source",
    reason: "Qualified external evidence",
  });
  ref("grounding", {
    kind: "project-grounding",
    source_project_id: other.todo.id,
    reason: "Grounding remains inline",
  });
  writeReference(
    path,
    {
      action: "reference_add",
      project_id: other.todo.id,
      expected_revision: other.todo.revision,
      key: "incoming",
      reference: {
        kind: "artifact",
        source_owner_id: project,
        artifact_id: drop.artifact_id,
        follow: "current",
        requirement: "source",
        reason: "Read cleanup evidence across projects",
      },
    },
    authority,
  );
  withExistingWrite(path, (db, root) => {
    const owner = readRows(db, root).find((row) => row.todo.id === project)!;
    const imported = owner.todo.context_refs.find(
      (ref) => ref.kind === "artifact" && ref.artifact_id === external.artifact_id,
    )!;
    imported.origin = {
      type: "imported",
      note: "Preserve quoted source: `not current authority`.",
    };
    updateOwner(db, owner);
  });
  // Keep version/revision token widths fixed when comparing projection to a save.
  revision = (
    await saveArtifact(path, project, revision, {
      id: brief.id,
      expected_version: brief.current_version,
      body: originalBody,
    })
  ).todo.revision;
  return {
    project,
    other,
    brief,
    revision,
    originalBody,
    drop,
    hiddenBody,
    shorten,
    required,
    hidden,
    retired,
    bodyOnly,
    archive,
    external,
  };
}
