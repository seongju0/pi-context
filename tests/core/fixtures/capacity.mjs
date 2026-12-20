// Synthetic full-capacity schema4/Project5 store with the retained shapes current readers accept:
// imported topic kinds/audiences, a read-only JSON archive, shared version aliases, opaque older
// revisions, retained legacy files and knowledge origins. No converter or live data is involved.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { initialize } from "../../../src/core/shared/database.ts";
import { insertDocument, insertDocumentRevision } from "../../../src/core/projects/documents.ts";

const date = "2025-01-02T03:04:05.000Z";
const id = (n) => `aaaaaaaa-aaaa-aaaa-aaaa-${String(n).padStart(12, "0")}`;
const project = (n, fields = {}) => ({
  version: 5,
  id: id(n),
  type: "project",
  title: `Synthetic project ${n}`,
  outcome: "Synthetic current-schema fixture",
  status: "todo",
  revision: 3,
  created_at: date,
  updated_at: date,
  depends_on: [],
  external_links: [],
  context_refs: [],
  open_questions: [],
  ...fields,
});
const brief = (owner, documentId, version) => ({
  owner_id: owner,
  id: documentId,
  ordinal: 0,
  role: "brief",
  kind: null,
  format: "markdown",
  title: "Project brief",
  description: "Current preserved understanding and pointers",
  lifecycle: "current",
  required: true,
  current_version: version,
  applies_to: [],
});

export function capacityFixture(file) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE");
  initialize(db, "synthetic-capacity");
  const insertOwner = (todo) =>
    db.prepare("INSERT INTO owners(id,document) VALUES(?,?)").run(todo.id, JSON.stringify(todo));
  const addDocument = (document, revisions) => {
    insertDocument(db, document);
    for (const [version, bytes] of revisions)
      insertDocumentRevision(db, document.owner_id, document.id, version, Buffer.from(bytes));
  };

  const sources = Array.from({ length: 300 }, (_, i) =>
    project(5000 + i, { title: `Grounding source ${i}` }),
  );
  const topics = Array.from({ length: 200 }, (_, i) => ({
    owner_id: id(1),
    id: id(4000 + i),
    ordinal: i + 1,
    role: "topic",
    kind: i === 0 ? "imported-contract" : "design",
    format: "markdown",
    title: `Topic ${i}`,
    description: "Synthetic retained topic",
    lifecycle: i % 3 === 0 ? "current" : "reference",
    required: i % 3 === 0,
    current_version: `artifacts/${id(4000 + i)}-2.md`,
    applies_to: i === 0 ? [sources[0].id] : [],
  }));
  // The alias topic points at the historical topic's older version token, which the historical
  // topic still holds after advancing. Knowledge provenance cites that older committed version.
  const historicalTopic = topics[2],
    currentAlias = topics[3],
    maxTopic = topics[4],
    opaqueTopic = topics[1];
  const historicalAliasVersion = `artifacts/${historicalTopic.id}-1.md`;
  currentAlias.current_version = historicalAliasVersion;
  const historicalAliasBytes = Buffer.from("Historical alias bytes 😀\r\n");
  const opaque = `artifacts/${opaqueTopic.id}-91.md`;
  // The largest body ordinary authoring can produce: 100000 characters plus a final newline.
  const maxBody = `${"x".repeat(100000)}\n`;
  const main = project(1, {
    title: "Synthetic full-capacity project",
    status: "in_progress",
    revision: 9,
    legacy: { type: "project", parent_id: sources[1].id },
    open_questions: [{ id: id(3000), text: "Unresolved synthetic question" }],
    context_policy: {
      consult_on_demand_artifacts: [historicalTopic.id],
      reason: "Synthetic visibility",
    },
    context_refs: [
      ...topics.map((topic, i) => ({
        id: id(6000 + i),
        kind: "artifact",
        source_owner_id: id(1),
        artifact_id: topic.id,
        follow: "current",
        requirement: "source",
        reason: `Original topic ${i}`,
        origin: { type: "schema1-artifact", owner_id: id(1) },
      })),
      ...sources.map((source, i) => ({
        id: id(7000 + i),
        kind: "project-grounding",
        source_project_id: source.id,
        reason: `Original grounding ${i}`,
      })),
    ],
  });
  const archiveJson = JSON.stringify(
    { version: 4, id: main.id, retired: "r".repeat(110000) },
    null,
    2,
  );
  const briefBody = "## Finding one\n\nSynthetic preserved understanding\n";

  sources.forEach((source, i) => {
    insertOwner(source);
    const document = brief(source.id, id(9000 + i), `artifacts/${id(9000 + i)}-3.md`);
    addDocument(document, [[document.current_version, `Brief for ${source.title}\n`]]);
  });
  insertOwner(main);
  const mainBrief = brief(main.id, id(10), `artifacts/${id(10)}-9.md`);
  addDocument(mainBrief, [[mainBrief.current_version, briefBody]]);
  for (const topic of topics) {
    const revisions = [];
    if (topic === currentAlias) revisions.push([historicalAliasVersion, historicalAliasBytes]);
    else if (topic === maxTopic) revisions.push([topic.current_version, maxBody]);
    else revisions.push([topic.current_version, `Exact topic ${topic.id} 😀\r\n`]);
    if (topic === historicalTopic) revisions.push([historicalAliasVersion, historicalAliasBytes]);
    if (topic === opaqueTopic) revisions.push([opaque, "Explicit older alias origin\n"]);
    addDocument(topic, revisions);
  }
  const archive = {
    ...mainBrief,
    id: id(11),
    ordinal: 201,
    role: "archive",
    format: "json",
    title: "Pre-cutover project source",
    description: "Exact historical source; not current authority",
    lifecycle: "reference",
    required: false,
    current_version: `artifacts/${id(11)}-9.md`,
  };
  addDocument(archive, [[archive.current_version, archiveJson]]);
  const retainedFiles = [
    ["historical.bin", Buffer.from([0, 255, 127])],
    ["legacy/😀.bin", Buffer.from("legacy/😀.bin")],
  ];
  for (const [path, body] of retainedFiles)
    db.prepare("INSERT INTO retained_legacy_files VALUES(?,?,?)").run(main.id, path, body);

  const knowledgeId = id(8000);
  const entry = (revision, origin) => ({
    id: knowledgeId,
    revision,
    version: 1,
    lifecycle: "current",
    payload: {
      title: "Synthetic knowledge",
      summary: "Retained origin",
      scope: "Fixture",
      explanation: "History",
      limits: "",
      sources: [],
    },
    provenance: { session_id: "synthetic-session", origin },
    change_note: revision === 1 ? "Created" : "Updated",
    created_at: date,
    updated_at: date,
  });
  const origins = [
    { project_id: main.id, artifact_id: opaqueTopic.id, artifact_version: opaque },
    {
      project_id: main.id,
      artifact_id: historicalTopic.id,
      artifact_version: historicalAliasVersion,
    },
  ];
  db.prepare("INSERT INTO knowledge_entries VALUES(?,?)").run(knowledgeId, 2);
  origins.forEach((origin, i) =>
    db
      .prepare("INSERT INTO knowledge_revisions VALUES(?,?,?)")
      .run(knowledgeId, i + 1, JSON.stringify(entry(i + 1, origin))),
  );
  db.exec("COMMIT");
  db.close();
  return {
    main,
    sources,
    topics,
    mainBrief,
    briefBody,
    archive,
    archiveJson,
    historicalTopic,
    currentAlias,
    historicalAliasVersion,
    historicalAliasBytes,
    maxTopic,
    maxBody,
    opaqueTopic,
    opaque,
    retainedFiles,
    knowledgeId,
    origins,
  };
}
