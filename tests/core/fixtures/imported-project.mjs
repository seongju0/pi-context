// A current store with history that ordinary authoring cannot create.
import { randomUUID } from "node:crypto";
import { withWrite } from "../../../src/core/shared/database.ts";
import { createTodo, validate } from "../../../src/core/projects/state.ts";
import { insertDocument, insertDocumentRevision } from "../../../src/core/projects/documents.ts";

export function importedProject(root) {
  const project = createTodo("project", "Imported project", "Read retained history");
  project.revision = 8;
  project.legacy = { type: "project" };
  project.last_checkpoint = {
    key: "old-accepted",
    session_id: "old-session",
    base_revision: 6,
    at: project.created_at,
    digest: "a".repeat(64),
  };
  const artifactId = randomUUID();
  const path = `artifacts/${artifactId}-2.md`;
  project.context_refs.push({
    id: randomUUID(),
    kind: "artifact",
    source_owner_id: project.id,
    artifact_id: artifactId,
    follow: "current",
    requirement: "source",
    reason: "Imported topic",
    origin: { type: "schema1-artifact" },
  });
  const sourceBytes = Buffer.from(
    JSON.stringify({
      version: 4,
      id: project.id,
      current_state: { summary: "Preserved legacy narrative" },
      next_actions: ["Preserved legacy instruction"],
    }),
  );
  const operationResult = JSON.stringify({
    historical: "Project3 linear context_project_linear",
    bytes: "unchanged",
  });
  withWrite(root, (db) => {
    db.prepare("INSERT INTO owners VALUES(?,?)").run(project.id, JSON.stringify(validate(project)));
    function document(ordinal, role, id, body) {
      const version = role === "topic" ? path : `artifacts/${id}-8.md`;
      insertDocument(db, {
        owner_id: project.id,
        id,
        ordinal,
        role,
        kind: role === "topic" ? "runbook" : null,
        format: role === "archive" ? "json" : "markdown",
        title: "Imported " + role,
        description: "Retained source",
        lifecycle: role === "archive" ? "reference" : "current",
        required: role !== "archive",
        current_version: version,
        applies_to: [],
      });
      insertDocumentRevision(db, project.id, id, version, body);
    }
    document(0, "brief", randomUUID(), Buffer.from("Exact historical evidence\n"));
    document(1, "topic", artifactId, Buffer.from("Frozen body\n"));
    document(2, "archive", randomUUID(), sourceBytes);
    db.prepare("INSERT INTO retained_legacy_files VALUES(?,?,?)").run(
      project.id,
      "historical.bin",
      Buffer.from([0, 255, 127]),
    );
    db.prepare("INSERT INTO context_operations VALUES(?,?,?,?,?)").run(
      "old-session",
      "retained-operation",
      "a".repeat(64),
      operationResult,
      project.created_at,
    );
  });
  return { project, artifactId, path, sourceBytes, operationResult };
}
