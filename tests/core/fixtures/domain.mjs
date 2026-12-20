// Synthetic schema4/Project5 store shaped like an already-migrated cutover: legacy provenance,
// materialized refs and links, intrinsic Brief/archive, historical revisions, retained bytes and a
// date-only external observation. Written with current DDL and catalog helpers, not a converter.
// Import only after the test has isolated HOME and CONTEXT_STORE_PATH.
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { initialize } from "../../../src/core/shared/database.ts";
import { insertDocument, insertDocumentRevision } from "../../../src/core/projects/documents.ts";
import { insertLink } from "../../../src/core/links/links.ts";
import { validate } from "../../../src/core/projects/state.ts";

const created = "2025-01-01T00:00:00.000Z";
const migrated = "2025-02-01T00:00:00.000Z";

function project(title, outcome, revision, fields = {}) {
  return {
    version: 5,
    id: randomUUID(),
    type: "project",
    title,
    outcome,
    status: "todo",
    revision,
    created_at: created,
    updated_at: migrated,
    depends_on: [],
    external_links: [],
    context_refs: [],
    open_questions: [],
    ...fields,
  };
}
function document(owner, role, ordinal, version, fields = {}) {
  const id = fields.id ?? randomUUID();
  return {
    owner_id: owner.id,
    id,
    ordinal,
    role,
    kind: null,
    format: role === "archive" ? "json" : "markdown",
    title: role === "archive" ? "Pre-cutover project source" : "Project brief",
    description:
      role === "archive"
        ? "Exact historical pre-cutover JSON; not current authority or approval"
        : "Current preserved understanding and pointers",
    lifecycle: role === "archive" ? "reference" : "current",
    required: role === "brief",
    current_version: version ?? `artifacts/${id}-${owner.revision}.md`,
    applies_to: [],
    ...fields,
  };
}
export const oldChanges = {
  linear: { url: "https://linear.app/example/issue/EX-1/preserved", coverage: "partial" },
};

export function migratedStore(root) {
  const parent = project("Synthetic parent", "Legacy goal", 2, { legacy: { type: "project" } });
  const child = project("Synthetic child", "Child goal", 8);
  const sibling = project("Synthetic sibling", "Sibling goal", 2, { depends_on: [child.id] });
  const external = project("Synthetic external", "Other goal", 2);
  // A historical date-only observation and an accepted retry of a now-retired linear change.
  const tracked = project("Synthetic tracked", "Tracked goal", 3, {
    external_links: [
      {
        id: randomUUID(),
        url: oldChanges.linear.url,
        label: "Linear EX-1",
        kind: "tracking",
        coverage: "partial",
        observation: { status: "Opaque status", observed_at: "2020-01-01" },
      },
    ],
    last_checkpoint: {
      key: "old-accepted",
      digest: createHash("sha256").update(JSON.stringify(oldChanges)).digest("hex"),
      session_id: "old-session",
      at: created,
      base_revision: 2,
    },
  });
  const topic = (title, kind, description, version, applies_to) => {
    const id = randomUUID();
    return { id, title, kind, description, applies_to, path: `artifacts/${id}-${version}.md` };
  };
  const scoped = topic("Child-only design", "design", "scoped-doc-needle", 2, [child.id]);
  const wide = topic("Ownerwide research", "research", "wide-doc-needle", 3, []);
  const historical = `artifacts/${wide.id}-1.md`;
  const bytes = Buffer.from([0x00, 0xff, 0x41, 0x0a]);
  const evidence = new Map([
    [parent, "source-grounding-needle"],
    [child, "evidence exact text"],
  ]);

  for (const item of [child, sibling])
    item.context_refs.push({
      id: randomUUID(),
      kind: "project-grounding",
      source_project_id: parent.id,
      reason: "Former parent working context",
      origin: { type: "schema1-parent", parent_id: parent.id },
    });
  for (const [item, artifact] of [
    [parent, wide],
    [child, scoped],
    [child, wide],
    [sibling, wide],
  ])
    item.context_refs.push({
      id: randomUUID(),
      kind: "artifact",
      source_owner_id: parent.id,
      artifact_id: artifact.id,
      follow: "current",
      requirement: "source",
      reason: "Materialized legacy artifact audience",
      origin: { type: "schema1-artifact", owner_id: parent.id },
    });
  child.legacy = sibling.legacy = { type: "simple", parent_id: parent.id };

  mkdirSync(root);
  const db = new DatabaseSync(join(root, "context.sqlite"));
  db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE");
  initialize(db, "synthetic-migrated", "old-fingerprint");
  db.prepare("INSERT INTO store_metadata VALUES(?,?)").run(
    "migration:project-memory:schema3-to-4",
    JSON.stringify({ source_version: 3, mapping_version: 1, migrated_at: migrated }),
  );
  for (const item of [parent, child, sibling, external, tracked]) {
    db.prepare("INSERT INTO owners VALUES(?,?)").run(item.id, JSON.stringify(validate(item)));
    const topics = item === parent ? [scoped, wide] : [];
    const brief = document(item, "brief", 0);
    const archive = document(item, "archive", topics.length + 1);
    const finding = evidence.has(item)
      ? `## Finding ${randomUUID()}\n\n${evidence.get(item)}\n\n`
      : "";
    const source = { ...item, version: 4, current_state: { evidence: [] }, artifacts: topics };
    for (const [entry, body] of [
      [brief, `# Project brief\n\n${finding}## Historical source\n\nRead-only archive.\n`],
      [archive, JSON.stringify(source)],
    ]) {
      insertDocument(db, entry);
      insertDocumentRevision(db, item.id, entry.id, entry.current_version, Buffer.from(body));
    }
    topics.forEach((t, index) => {
      insertDocument(
        db,
        document(item, "topic", index + 1, t.path, {
          id: t.id,
          kind: t.kind,
          title: t.title,
          description: t.description,
          required: true,
          applies_to: t.applies_to,
        }),
      );
    });
  }
  for (const [id, version, body] of [
    [scoped.id, scoped.path, "child required body\n"],
    [wide.id, wide.path, "wide required body\n"],
    [wide.id, historical, "old committed body\n"],
  ])
    insertDocumentRevision(db, parent.id, id, version, Buffer.from(body));
  db.prepare("INSERT INTO retained_legacy_files VALUES(?,?,?)").run(
    parent.id,
    "artifacts/unknown.bin",
    bytes,
  );
  for (const item of [child, sibling])
    insertLink(db, {
      id: randomUUID(),
      revision: 1,
      from_kind: "project",
      from_id: item.id,
      to_kind: "project",
      to_id: parent.id,
      relation: "contributes-to",
      reason: "Former parent association",
      active: true,
      created_at: created,
      updated_at: created,
      origin: { type: "schema1-parent", parent_id: parent.id },
    });
  db.exec("COMMIT");
  return {
    db,
    ids: { parent, child, sibling, external, tracked },
    scoped,
    wide,
    historical,
    bytes,
  };
}
