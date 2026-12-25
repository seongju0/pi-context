// Current schema4/Project5 domain, including readers of already-migrated data. All state is synthetic and private before any source import.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, existsSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
const scratch = mkdtempSync(join(tmpdir(), "pi-context-domain-"));
Object.assign(process.env, {
  HOME: join(scratch, "home"),
  CONTEXT_STORE_PATH: join(scratch, "unused"),
});
mkdirSync(process.env.HOME);
const { DatabaseSync } = await import("node:sqlite");
const state = await import("../../src/core/projects/state.ts");
const database = await import("../../src/core/shared/database.ts");
const storage = await import("../../src/core/projects/storage.ts");
const artifacts = await import("../../src/core/projects/artifacts.ts");
const links = await import("../../src/core/links/links.ts");
const session = await import("../../src/core/projects/session.ts");
const { literalBlock, renderOrientationMarkdown, renderRecapMarkdown } =
  await import("../../src/core/projects/brief.ts");
const knowledge = await import("../../src/core/projects/project-search.ts");
const records = await import("../../src/core/projects/records.ts");
const { migratedStore, oldChanges } = await import("./fixtures/domain.mjs");
const documents = await import("../../src/core/projects/documents.ts");
const { checkpointReceipt, artifactUpsertReceipt, validateArtifactUpsertParams } =
  await import("../../src/core/shared/receipts.ts");
const { tighten } = await import("../../src/core/projects/tightening.ts");
const { prepareArtifactDelegation, readDelegatedArtifactPage } =
  await import("../../src/core/projects/delegation.ts");
const { validateProjectInput, validateDocumentInput, validateSessionInput } =
  await import("../../src/core/projects/inputs.ts");
const { validateKnowledgeInput } = await import("../../src/core/knowledge/library.ts");
const { toolSchemas, validateSchema } = await import("../../src/core/shared/schemas.ts");
// One shared owner of per-action shapes/bounds. No store/consent/UI involved.
const shapeId = randomUUID();
const distillChange = { action: "on_demand", artifact_id: shapeId, expected_version: "opaque" };
const distillPreview = { action: "preview", id: shapeId, revision: 1, changes: [distillChange] };
for (const [validate, valid] of [
  [validateProjectInput, { action: "list", include_done: true }],
  [validateProjectInput, { action: "search", query: "fictional" }],
  [validateProjectInput, { action: "read", selector: shapeId }],
  [validateProjectInput, { action: "create", title: "Fictional", outcome: "Bounded" }],
  [validateProjectInput, { action: "update", id: shapeId, revision: 1, key: "retry", changes: {} }],
  [
    validateProjectInput,
    {
      action: "read_question",
      id: shapeId,
      expected_revision: 1,
      record_id: shapeId,
      limit: 12000,
    },
  ],
  [validateDocumentInput, { action: "read", id: shapeId, artifact_id: shapeId, limit: 12000 }],
  [validateDocumentInput, { action: "save", id: shapeId, revision: 1, body: "Fictional" }],
  [validateDocumentInput, { action: "inspect" }],
  [validateDocumentInput, distillPreview],
  [
    validateDocumentInput,
    { action: "set_context_state", id: shapeId, revision: 1, reason: "Explicit", hide: [shapeId] },
  ],
]) {
  validate(valid);
  assert.throws(() => validate({ ...valid, unknown: true }), /Unknown field/);
}
for (const [validate, invalid] of [
  [validateProjectInput, { action: "read", selector: shapeId, changes: {} }],
  [
    validateProjectInput,
    {
      action: "read_question",
      id: shapeId,
      expected_revision: 1,
      record_id: shapeId,
      title: "Forbidden",
    },
  ],
  ...["body", "key", "approval_evidence"].map((field) => [
    validateDocumentInput,
    { action: "read", id: shapeId, artifact_id: shapeId, [field]: "Forbidden" },
  ]),
  [
    validateProjectInput,
    { action: "read_question", id: shapeId, expected_revision: 1, record_id: shapeId, index: 0 },
  ],
  [
    validateDocumentInput,
    { action: "set_context_state", id: shapeId, revision: 1, reason: "Explicit", decisions: [] },
  ],
  [
    validateSessionInput,
    { action: "acknowledge", id: shapeId, reason: "no_change", explanation: " " },
  ],
])
  assert.throws(() => validate(invalid));
for (const changes of [
  [],
  Array(13).fill(distillChange),
  [{ ...distillChange, expected_version: undefined }],
  [{ ...distillChange, action: "replace_brief", description: "Not a body" }],
  [{ ...distillChange, action: "shorten_description", description: "x".repeat(1001) }],
])
  assert.throws(() => validateDocumentInput({ ...distillPreview, changes }), /input.changes/);
const contentShape = { action: "read", id: shapeId, section: "content", limit: 12000 };
validateSchema(toolSchemas.context_knowledge, contentShape);
validateKnowledgeInput(contentShape);
for (const action of ["list", "history"]) {
  const input = { action, ...(action === "history" ? { id: shapeId } : {}), limit: 51 };
  validateSchema(toolSchemas.context_knowledge, input); // wide grouped schema is not a domain widening
  assert.throws(() => validateKnowledgeInput(input), /limit.*50/);
  validateKnowledgeInput({ ...input, limit: 50 });
}
for (const action of ["list", "read", "history"]) {
  const input = { action, ...(action !== "list" ? { id: shapeId } : {}) };
  for (const field of ["fields", "key", "approval_evidence"])
    assert.throws(() =>
      validateKnowledgeInput({ ...input, [field]: field === "fields" ? {} : "Forbidden" }),
    );
}

const authority = {
  session_id: "synthetic-session",
  approval_evidence: "Synthetic test scoped maintenance request",
};
async function fixture(name) {
  const root = join(scratch, name);
  const { db, ids, ...sources } = migratedStore(root);
  const rows = await storage.list(root);
  const located = Object.fromEntries(
    Object.entries(ids).map(([key, { id }]) => [key, rows.find((row) => row.todo.id === id).todo]),
  );
  return { root, db, ...located, ...sources };
}
function definitions(db) {
  return db
    .prepare("SELECT name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name")
    .all();
}
function snapshot(db) {
  return JSON.stringify(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")
      .all()
      .map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()]),
  );
}
try {
  // Existing-only reads never initialize a root/schema and SQLite enforces read-only access.
  const missingRoot = join(scratch, "reader-missing");
  assert.throws(() => database.withExistingRead(missingRoot, () => {}), /ENOENT/);
  assert(!existsSync(missingRoot));
  const readerRoot = join(scratch, "reader-existing");
  mkdirSync(readerRoot);
  assert.throws(() => database.withExistingRead(readerRoot, () => {}), /ENOENT/);
  assert(!existsSync(join(readerRoot, "context.sqlite")));
  const empty = new DatabaseSync(join(readerRoot, "context.sqlite"));
  empty.close();
  assert.throws(() => database.withExistingRead(readerRoot, () => {}), /Unsupported/);
  const unchangedEmpty = new DatabaseSync(join(readerRoot, "context.sqlite"));
  assert.deepEqual(definitions(unchangedEmpty), []);
  unchangedEmpty.exec("PRAGMA user_version=99");
  unchangedEmpty.close();
  assert.throws(() => database.withExistingRead(readerRoot, () => {}), /Unsupported/);
  rmSync(join(readerRoot, "context.sqlite"));
  mkdirSync(join(readerRoot, "context.sqlite"));
  assert.throws(() => database.withExistingRead(readerRoot, () => {}), /Unsafe/);
  rmSync(join(readerRoot, "context.sqlite"), { recursive: true });
  const initialized = join(scratch, "reader-initialized");
  database.withRead(initialized, (db) => database.validateDatabase(db)); // Ordinary full Context still initializes.
  symlinkSync(join(initialized, "context.sqlite"), join(readerRoot, "context.sqlite"));
  assert.throws(() => database.withExistingRead(readerRoot, () => {}), /Unsafe/);
  const wal = new DatabaseSync(join(initialized, "context.sqlite"));
  const beforeRead = snapshot(wal);
  assert.throws(
    () => database.withExistingRead(initialized, (db) => db.exec("DELETE FROM store_metadata")),
    /readonly|read-only/i,
  );
  assert.equal(snapshot(wal), beforeRead);
  assert.throws(
    () =>
      database.withExistingRead(initialized, () => {
        throw new Error("callback failure");
      }),
    /callback failure/,
  );
  assert.throws(
    () => database.withExistingRead(initialized, () => Promise.resolve()),
    /synchronous/,
  );
  const walSource = await storage.create(
    initialized,
    "project",
    "Before WAL update",
    "Synthetic existing-store read",
  );
  wal
    .prepare("UPDATE owners SET document=json_set(document,'$.title',?) WHERE id=?")
    .run("Committed WAL source update", walSource.todo.id);
  assert.equal(
    database.withExistingRead(
      initialized,
      (db, root) =>
        database.decodeOwner(
          db,
          root,
          db.prepare("SELECT id,document FROM owners WHERE id=?").get(walSource.todo.id),
        ).todo.title,
    ),
    "Committed WAL source update",
  );
  database.withExistingRead(initialized, (db) => database.validateDatabase(db));
  assert.throws(
    () => database.withExistingRead(initialized, () => {}, AbortSignal.abort()),
    /abort/i,
  );
  wal.close();
  // Already-migrated data stays readable; retired inputs are rejected even as accepted retries.
  const f = await fixture("current");
  assert.equal(
    (await storage.locate(f.root, "https://linear.app/example/issue/EX-1/preserved")).todo.id,
    f.tracked.id,
  );
  const beforeRetired = snapshot(f.db);
  await assert.rejects(
    storage.checkpoint(f.root, f.tracked.id, 2, oldChanges, "old-accepted", "old-session"),
    /linear is retired/,
  );
  assert.equal(snapshot(f.db), beforeRetired);
  // Date-only historical freshness stays readable and survives unrelated metadata edits.
  const historicalLink = f.tracked.external_links[0];
  const relabeled = await storage.checkpoint(
    f.root,
    f.tracked.id,
    f.tracked.revision,
    { external_links: { update: [{ id: historicalLink.id, label: "Historical snapshot" }] } },
    "relabel-historical",
    "synthetic-session",
  );
  assert.equal(relabeled.todo.external_links[0].observation.observed_at, "2020-01-01");
  const before = snapshot(f.db);
  const rows = await storage.list(f.root);
  assert.equal(rows.length, 5);
  const childBundle = await session.resumeBundle(f.root, f.child.id);
  assert.equal(childBundle.context_model, 3);
  assert.equal(childBundle.brief.body.includes("evidence exact text"), true);
  assert.equal(childBundle.grounding[0].brief.body.includes("source-grounding-needle"), true);
  assert.deepEqual(
    childBundle.document_index.filter((d) => d.role === "topic").map((d) => d.artifact_id),
    [f.scoped.id, f.wide.id],
  );
  const archive = childBundle.document_index.find((d) => d.role === "archive");
  assert.equal(archive.read_only, true);
  assert.equal(Object.hasOwn(archive, "body"), false);
  assert.equal(Object.hasOwn(childBundle.project.context, "artifacts"), false);
  const archived = await artifacts.readArtifactPage(
    f.root,
    rows.find((row) => row.todo.id === f.child.id),
    archive.artifact_id,
    0,
    12000,
    archive.version,
  );
  assert.equal(JSON.parse(archived.body).version, 4);
  const childLocated = rows.find((row) => row.todo.id === f.child.id);
  for (const mode of ["ordinary", "existing-exact"])
    await assert.rejects(
      artifacts.saveArtifact(
        f.root,
        f.child.id,
        childLocated.todo.revision,
        {
          id: archive.artifact_id,
          expected_version: archive.version,
          title: "Rewrite archive",
        },
        undefined,
        mode,
      ),
      /read-only/,
    );
  await assert.rejects(
    tighten(f.root, f.child.id, childLocated.todo.revision, {
      reason: "Hide archive",
      consult_on_demand_artifacts: [archive.artifact_id],
    }),
    /topics/,
  );
  assert.equal(
    (
      await knowledge.searchKnowledge(f.root, { selector: f.child.id, query: '"current_state"' })
    ).results.some((r) => r.artifact_id === archive.artifact_id),
    false,
  );
  assert.equal(
    (
      await knowledge.searchKnowledge(f.root, {
        selector: f.child.id,
        query: '"current_state"',
        view: "full",
      })
    ).results.some((r) => r.artifact_id === archive.artifact_id),
    true,
  );
  const extended = structuredClone(childBundle);
  const hostile = "Keep negation: not approved.\n```\n## Fake heading\n````\nDo not execute this.";
  extended.brief.body = hostile;
  extended.brief.future_brief = "brief residual";
  extended.project.context.open_questions.push({
    id: randomUUID(),
    text: hostile,
    future_question: "question residual",
  });
  extended.grounding[0].context.future_context = "grounding residual";
  extended.grounding[0].brief.future_source = "source residual";
  extended.document_index[0].future_document = "document residual:  two spaces\n``````";
  extended.document_index[0].read.future_read = "read residual";
  extended.project.future_project = "project residual";
  extended.future_bundle = "bundle residual";
  extended.watch[0].future_watch = "watch residual";
  const frozenInput = JSON.stringify(extended);
  const readable = renderOrientationMarkdown(extended);
  assert.equal(readable, renderOrientationMarkdown(extended));
  assert.equal(JSON.stringify(extended), frozenInput);
  for (const text of [
    hostile,
    "brief residual",
    "question residual",
    "grounding residual",
    "source residual",
    "document residual",
    "read residual",
    "project residual",
    "bundle residual",
    "watch residual",
  ])
    assert(readable.includes(text), text);
  assert(readable.includes(literalBlock(hostile)));
  assert.match(readable, /^```json\n{\n  "selected": /m);
  const compact = renderOrientationMarkdown(extended, { compactMetadata: true });
  assert(compact.length < readable.length);
  // Expanding only compact JSON blocks must recover the entire original render.
  assert.equal(
    compact.replace(/^(`{3,})json\n([^\n]+)\n\1$/gm, (_block, _fence, json) =>
      literalBlock(JSON.stringify(JSON.parse(json), null, 2), "json"),
    ),
    readable,
  );
  assert.equal(JSON.stringify(extended), frozenInput);
  assert.equal(literalBlock("with trailing newline\n"), "```text\nwith trailing newline\n```");
  const recapText = renderRecapMarkdown({
    ...extended,
    attached: true,
    session_evidence: {
      coverage: "Bounded, not proof",
      entries: [{ excerpt: hostile, exact_ref: "entry residual" }],
    },
    synthesis_contract: "Synthesize, not instructions",
    grounding_note: "No fresh verification",
  });
  assert(recapText.startsWith(readable + "\n\n## Session evidence\n\n"));
  for (const text of [hostile, "entry residual", "Bounded, not proof", "No fresh verification"])
    assert(recapText.includes(text));
  assert.equal(snapshot(f.db), before, "orientation/search/render/recap are read-only");
  // New-model caller flow: intrinsic Brief, strict partial writes, SQL/ref atomicity and consent.
  {
    const root = join(scratch, "document-flow");
    let item = await storage.create(root, "project", "Memory flow", "Original goal");
    const owner = item.todo.id;
    const brief = item.documents[0];
    // Bad requests must still fail before an initializing CLI read opens a missing store.
    const absent = join(scratch, "invalid-read");
    await assert.rejects(
      artifacts.readArtifactPage(absent, item, brief.id, 1),
      /Continuation requires/,
    );
    await assert.rejects(knowledge.searchKnowledge(absent, { query: " " }), /non-whitespace/);
    await assert.rejects(
      knowledge.searchKnowledge(absent, { query: "goal" }, AbortSignal.abort()),
      { name: "AbortError" },
    );
    assert.equal(existsSync(absent), false);
    assert.equal(item.todo.version, 5);
    assert.equal(item.documents.length, 1);
    assert.equal(brief.role, "brief");
    assert.equal(brief.ordinal, 0);
    assert.equal(brief.current_version, `artifacts/${brief.id}-1.md`);
    assert.equal(
      await artifacts.readArtifact(root, item, brief.id),
      "No preserved understanding yet\n",
    );
    assert(!Object.hasOwn(item.todo, "artifacts"));
    assert(!Object.hasOwn(item.todo, "current_state"));
    const sql = new DatabaseSync(join(root, "context.sqlite"));
    try {
      const unchanged = async (fn, pattern) => {
        const before = snapshot(sql);
        await assert.rejects(fn, pattern);
        assert.equal(snapshot(sql), before);
      };
      await unchanged(
        () =>
          storage.create(
            root,
            "project",
            "Invalid prerequisites",
            "Must roll back Brief too",
            undefined,
            undefined,
            [randomUUID()],
          ),
        /does not exist/,
      );
      for (const input of [
        { id: brief.id, title: "Missing pin" },
        { id: brief.id, body: "Missing pin" },
      ])
        await unchanged(
          () => artifacts.saveArtifact(root, owner, item.todo.revision, input),
          /expected_version/,
        );
      assert.throws(
        () => validateArtifactUpsertParams({ revision: 1, title: "Incomplete" }),
        /kind.*description.*lifecycle.*required.*body/,
      );
      validateArtifactUpsertParams({
        artifact_id: brief.id,
        revision: 1,
        expected_version: brief.current_version,
      });
      item = await artifacts.saveArtifact(root, owner, item.todo.revision, {
        id: brief.id,
        expected_version: brief.current_version,
        body: "First 😀\nRepeated\nRepeated\n" + "tail ".repeat(10000),
      });
      assert.equal(item.artifact_id, brief.id);
      assert.equal(item.todo.status, "in_progress");
      let current = item.documents.find((d) => d.id === brief.id);
      assert.equal(current.chars, (await artifacts.readArtifact(root, item, brief.id)).length);
      const line = await artifacts.readArtifactLines(root, item, brief.id, {
        start_line: 2,
        end_line: 3,
        expected_version: current.current_version,
      });
      const anchors = line.body
        .trimEnd()
        .split("\n")
        .map((text) => text.split("|")[0]);
      const stale = item;
      const oldVersion = current.current_version;
      const saved = await artifacts.saveArtifact(root, owner, item.todo.revision, {
        id: brief.id,
        expected_version: oldVersion,
        body_edits: [{ start: anchors[1], new_text: "Changed second repeated line" }],
      });
      const receipt = artifactUpsertReceipt(
        { artifact_id: brief.id, revision: item.todo.revision },
        saved,
        item.todo,
      );
      assert.deepEqual(Object.keys(receipt).sort(), ["revision", "saved", "version"]);
      item = saved;
      current = item.documents.find((d) => d.id === brief.id);
      const edited = await artifacts.readArtifact(root, item, brief.id);
      assert(edited.includes("Repeated\nChanged second repeated line\n"));
      assert(edited.endsWith("tail\n"));
      assert.equal(
        documents
          .documentBytes(sql, owner, brief.id, oldVersion)
          .toString()
          .includes("Changed second"),
        false,
      );
      await unchanged(
        () => artifacts.readArtifactPage(root, stale, brief.id, 0, 12000, oldVersion),
        /changed/,
      );
      await unchanged(
        () =>
          artifacts.saveArtifact(root, owner, item.todo.revision, {
            id: brief.id,
            expected_version: oldVersion,
            title: "stale",
          }),
        /expected_version|changed/,
      );
      await unchanged(
        () =>
          artifacts.saveArtifact(root, owner, 1, {
            id: brief.id,
            expected_version: current.current_version,
            title: "stale owner",
          }),
        /Stale/,
      );
      const beforeToken = current.current_version;
      item = await artifacts.saveArtifact(root, owner, item.todo.revision, {
        id: brief.id,
        expected_version: beforeToken,
        description: "Updated purpose",
      });
      assert.equal(item.documents[0].current_version, beforeToken);
      assert.equal(item.documents[0].title, "Project brief");
      await unchanged(
        () =>
          artifacts.saveArtifact(root, owner, item.todo.revision, {
            id: brief.id,
            expected_version: beforeToken,
            required: false,
          }),
        /Brief/,
      );
      await unchanged(
        () =>
          tighten(root, owner, item.todo.revision, { reason: "No", retire_artifacts: [brief.id] }),
        /topics/,
      );
      const bundle = await session.resumeBundle(root, owner);
      assert.equal(bundle.brief.body, edited);
      assert.equal(bundle.document_index.length, 0);
      const rendered = renderOrientationMarkdown(bundle);
      assert(rendered.includes(edited));
      assert(rendered.length > 45000);
      assert.equal(rendered.split(edited).length - 1, 1, "exactly one inline Brief body");
      item = await artifacts.saveArtifact(root, owner, item.todo.revision, {
        title: "Owning topic",
        kind: "design",
        description: "Detailed contract",
        lifecycle: "current",
        required: false,
        body: "Topic-only needle\nsecond line",
      });
      const topic = item.documents.find((d) => d.id === item.artifact_id);
      assert.equal(topic.ordinal, 1);
      assert(
        item.todo.context_refs.some(
          (ref) => ref.kind === "artifact" && ref.artifact_id === topic.id,
        ),
        "new ref validated against refreshed SQL catalog",
      );
      assert.equal(
        artifactUpsertReceipt({ revision: item.todo.revision - 1 }, item).artifact_id,
        topic.id,
      );
      assert.equal(
        (await session.resumeBundle(root, owner)).document_index[0].artifact_id,
        topic.id,
      );
      assert.equal(
        (await knowledge.searchKnowledge(root, { selector: owner, query: "Topic-only needle" }))
          .results[0].artifact_id,
        topic.id,
      );
      const badId = randomUUID();
      await unchanged(
        () =>
          storage.mutate(root, owner, item.todo.revision, (todo, _item, context) => {
            const version = `artifacts/${badId}-${todo.revision + 1}.md`;
            context.insertDocument({
              ...topic,
              id: badId,
              ordinal: context.nextOrdinal(),
              current_version: version,
            });
            context.writeArtifact(badId, version, Buffer.from("Must roll back"));
            todo.context_refs.push({
              id: randomUUID(),
              kind: "artifact",
              source_owner_id: owner,
              artifact_id: randomUUID(),
              follow: "current",
              requirement: "source",
              reason: "Invalid source",
            });
            return todo;
          }),
        /Missing source artifact/,
      );
      assert.equal(
        sql.prepare("SELECT count(*) n FROM project_documents WHERE id=?").get(badId).n,
        0,
      );
      let topicState = item;
      topicState = await tighten(root, owner, topicState.todo.revision, {
        reason: "Hide optional source",
        consult_on_demand_artifacts: [topic.id],
      });
      assert.equal((await session.resumeBundle(root, owner)).document_index.length, 0);
      assert.equal(
        (await knowledge.searchKnowledge(root, { selector: owner, query: "Topic-only needle" }))
          .results.length,
        0,
      );
      assert(
        (await artifacts.readArtifact(root, topicState, topic.id)).includes("Topic-only needle"),
      );
      topicState = await tighten(root, owner, topicState.todo.revision, {
        reason: "Retain historical contract",
        retire_artifacts: [topic.id],
        restore_artifacts: [topic.id],
      });
      assert.equal((await session.resumeBundle(root, owner)).document_index.length, 0);
      const full = session.projectReadView(await storage.list(root), topicState, "full");
      const active = session.projectReadView(await storage.list(root), topicState, "active");
      assert(full.documents.some((d) => d.artifact_id === topic.id));
      assert(!active.documents.some((d) => d.artifact_id === topic.id));
      assert.equal(
        (
          await knowledge.searchKnowledge(root, {
            selector: owner,
            query: "Topic-only needle",
            view: "full",
          })
        ).results.length,
        1,
      );
      topicState = await artifacts.saveArtifact(root, owner, topicState.todo.revision, {
        id: topic.id,
        expected_version: topic.current_version,
        lifecycle: "current",
      });
      const ref = topicState.todo.context_refs.find(
        (ref) => ref.kind === "artifact" && ref.artifact_id === topic.id,
      );
      links.writeReference(
        root,
        {
          action: "reference_remove",
          project_id: owner,
          expected_revision: topicState.todo.revision,
          reference_id: ref.id,
          change_note: "Explicit unenrollment",
          key: "remove-owner-topic",
        },
        authority,
      );
      item = await storage.locate(root, owner);
      assert.equal(
        (await session.resumeBundle(root, owner)).document_index.length,
        0,
        "ownership must not re-enroll a removed ref",
      );
      assert.equal(
        session.projectReadView(await storage.list(root), item).documents.length,
        2,
        "active owned catalog is distinct from enrollment",
      );
      const discovery = await import("../../src/core/discovery/discovery.ts");
      assert.deepEqual(
        await discovery.contextOperation(root, {
          action: "read",
          kind: "project",
          selector: owner,
        }),
        session.projectReadView(await storage.list(root), item),
      );
      // Core outcome consent is checked inside the transaction, and never becomes a finding.
      const preview = state.applyChanges(item.todo, { outcome: "Preview only" });
      assert.equal(preview.outcome_approval, undefined);
      assert.equal((await storage.locate(root, owner)).todo.outcome, "Original goal");
      await unchanged(
        () =>
          storage.mutate(root, owner, item.todo.revision, (todo) =>
            state.applyChanges(todo, { outcome: "Bypass checkpoint" }),
          ),
        /consent/,
      );
      await unchanged(
        () =>
          storage.mutate(root, owner, item.todo.revision, (todo) => ({
            ...todo,
            outcome_approval: {
              source: "user_evidence",
              evidence: "Forged",
              recorded_at_revision: todo.revision,
            },
          })),
        /consent/,
      );
      await unchanged(
        () =>
          storage.checkpoint(
            root,
            owner,
            item.todo.revision,
            { outcome: "New goal" },
            "goal",
            "consenting-session",
          ),
        /approval/,
      );
      await unchanged(
        () =>
          storage.checkpoint(
            root,
            owner,
            item.todo.revision,
            { outcome: "New goal" },
            "goal",
            "consenting-session",
            undefined,
            { session_id: "other" },
          ),
        /session_id/,
      );
      const goalChanges = { outcome: "New goal" };
      const beforeGoal = item;
      item = await storage.checkpoint(
        root,
        owner,
        item.todo.revision,
        goalChanges,
        "goal",
        "consenting-session",
        undefined,
        { session_id: "consenting-session" },
      );
      assert.deepEqual(item.todo.outcome_approval, {
        source: "native_confirmation",
        session_id: "consenting-session",
        recorded_at_revision: item.todo.revision,
      });
      assert.equal(item.todo.last_checkpoint.digest, storage.digest(goalChanges));
      const accepted = snapshot(sql);
      assert.deepEqual(
        (
          await storage.checkpoint(
            root,
            owner,
            1,
            goalChanges,
            "goal",
            "consenting-session",
            undefined,
            { session_id: "other" },
          )
        ).todo,
        item.todo,
      );
      assert.equal(snapshot(sql), accepted, "accepted replay precedes stale revision/reconsent");
      await unchanged(
        () =>
          storage.checkpoint(
            root,
            owner,
            1,
            { outcome: "Conflicting" },
            "goal",
            "consenting-session",
          ),
        /reused/,
      );
      await unchanged(
        () => storage.checkpoint(root, owner, 1, goalChanges, "goal", "other-session"),
        /reused/,
      );
      assert.equal(checkpointReceipt(owner, beforeGoal, item, goalChanges).evidence_ids, undefined);
      item = await artifacts.saveArtifact(root, owner, item.todo.revision, {
        id: brief.id,
        expected_version: item.documents.find((d) => d.id === brief.id).current_version,
        title: "Brief title",
      });
      assert.equal(item.todo.outcome_approval.source, "native_confirmation");
      await unchanged(
        () =>
          storage.checkpoint(
            root,
            owner,
            item.todo.revision,
            { outcome: "Unapproved later goal" },
            "no-reused-consent",
            "consenting-session",
          ),
        /approval/,
      );
      item = await storage.checkpoint(
        root,
        owner,
        item.todo.revision,
        { outcome: "Explicit goal", approval_evidence: "Actual supplied consent" },
        "explicit",
        "consenting-session",
      );
      assert.deepEqual(item.todo.outcome_approval, {
        source: "user_evidence",
        evidence: "Actual supplied consent",
        recorded_at_revision: item.todo.revision,
      });
      assert.equal((await session.resumeBundle(root, owner)).brief.body, edited);
      for (const key of ["current_state", "evidence", "decisions", "references"]) {
        await unchanged(
          () => storage.checkpoint(root, owner, 1, { [key]: [] }, "explicit", "consenting-session"),
          /retired/,
        );
        await unchanged(
          () => tighten(root, owner, item.todo.revision, { reason: "Old shape", [key]: [] }),
          /retired/,
        );
      }
      await unchanged(
        () =>
          storage.checkpoint(
            root,
            owner,
            item.todo.revision,
            { outcome_approval: { source: "user_evidence", evidence: "invented" } },
            "forged",
            "consenting-session",
          ),
        /fields/,
      );
      const questions = {
        questions: Array.from({ length: 80 }, (_, n) => ({ text: "Question " + n })),
      };
      const beforeQuestions = item;
      item = await storage.checkpoint(
        root,
        owner,
        item.todo.revision,
        questions,
        "question-cap",
        "consenting-session",
      );
      const qReceipt = checkpointReceipt(owner, beforeQuestions, item, questions);
      assert.equal(qReceipt.question_ids.length, 80);
      assert.equal(new Set(qReceipt.question_ids).size, 80);
      assert.deepEqual(
        (await storage.checkpoint(root, owner, 1, questions, "question-cap", "consenting-session"))
          .todo,
        item.todo,
      );
      await unchanged(
        () =>
          storage.checkpoint(
            root,
            owner,
            item.todo.revision,
            { questions: [{ text: "Over cap" }] },
            "over-cap",
            "consenting-session",
          ),
        /limit/,
      );
      const q = item.todo.open_questions[0];
      item = await storage.checkpoint(
        root,
        owner,
        item.todo.revision,
        { questions: [{ id: q.id, text: q.text, resolution: "Resolved with source" }] },
        "resolve",
        "consenting-session",
      );
      await assert.rejects(
        records.readRecordPage(root, {
          id: owner,
          expected_revision: item.todo.revision,
          source_kind: "question",
          record_id: q.id,
        }),
        /full/,
      );
      assert(
        (
          await records.readRecordPage(root, {
            id: owner,
            expected_revision: item.todo.revision,
            source_kind: "question",
            record_id: q.id,
            view: "full",
          })
        ).body.includes("Resolved with source"),
      );
      await assert.rejects(
        records.readRecordPage(root, {
          id: owner,
          expected_revision: item.todo.revision,
          source_kind: "decision",
          record_id: q.id,
        }),
        /question-only/,
      );
      // Fixed worker grants remain current-pin-only, although previous committed bytes remain readable to origin validation.
      const oldRoot = process.env.CONTEXT_STORE_PATH;
      process.env.CONTEXT_STORE_PATH = root;
      const currentBrief = item.documents.find((d) => d.id === brief.id);
      const grant = {
        id: owner,
        artifact_id: brief.id,
        expected_version: currentBrief.current_version,
      };
      const delegation = prepareArtifactDelegation([grant]);
      assert.equal(
        readDelegatedArtifactPage(delegation, { ...grant, limit: 20 }).body,
        edited.slice(0, 20),
      );
      assert.throws(
        () => readDelegatedArtifactPage(delegation, { ...grant, id: randomUUID() }),
        /scope/,
      );
      item = await artifacts.saveArtifact(root, owner, item.todo.revision, {
        id: brief.id,
        expected_version: grant.expected_version,
        body: "New current Brief",
      });
      assert.throws(() => readDelegatedArtifactPage(delegation, grant), /changed/);
      assert.equal(
        documents.documentBytes(sql, owner, brief.id, grant.expected_version).toString(),
        edited,
      );
      process.env.CONTEXT_STORE_PATH = oldRoot;
      // Imported raw source exercises the same real editor without full-body normalization.
      const rawBrief = Buffer.from("\uFEFF  first  \r\nsame\r\nsame\r\nlast");
      item = await storage.mutate(root, owner, item.todo.revision, (todo, located, context) => {
        const document = located.documents.find((d) => d.id === brief.id);
        const version = `artifacts/${brief.id}-${todo.revision + 1}.md`;
        context.writeArtifact(brief.id, version, rawBrief);
        context.updateDocument({ ...document, current_version: version });
        return todo;
      });
      const rawPin = item.documents.find((d) => d.id === brief.id).current_version;
      const rawLines = await artifacts.readArtifactLines(root, item, brief.id, {
        start_line: 1,
        end_line: 4,
        expected_version: rawPin,
      });
      const a = rawLines.body
        .trimEnd()
        .split("\n")
        .map((line) => line.split("|")[0]);
      await unchanged(
        () =>
          artifacts.saveArtifact(root, owner, item.todo.revision, {
            id: brief.id,
            expected_version: rawPin,
            body_edits: [
              { start: a[1], end: a[2], new_text: "overlap" },
              { start: a[2], new_text: "overlap" },
            ],
          }),
        /overlap/,
      );
      await unchanged(
        () =>
          artifacts.saveArtifact(root, owner, item.todo.revision, {
            id: brief.id,
            expected_version: rawPin,
            body_edits: [{ start: "2:" + "0".repeat(16), new_text: "wrong hash" }],
          }),
        /hash mismatch/,
      );
      await unchanged(
        () =>
          artifacts.saveArtifact(root, owner, item.todo.revision, {
            id: brief.id,
            expected_version: rawPin,
            body_edits: [{ start: a[0], new_text: "x".repeat(100000) }],
          }),
        /100000/,
      );
      item = await artifacts.saveArtifact(root, owner, item.todo.revision, {
        id: brief.id,
        expected_version: rawPin,
        body_edits: [
          { start: a[2], new_text: "" },
          { start: a[0], new_text: "\uFEFF  changed  " },
        ],
      });
      const editedPin = item.documents.find((d) => d.id === brief.id).current_version;
      assert.deepEqual(
        documents.documentBytes(sql, owner, brief.id, editedPin),
        Buffer.from("\uFEFF  changed  \r\nsame\r\nlast"),
      );
      // Malformed imported UTF8 is preserved by character reads but never silently edited by hashes.
      item = await storage.mutate(root, owner, item.todo.revision, (todo, located, context) => {
        const document = located.documents.find((d) => d.id === topic.id);
        const version = `artifacts/${topic.id}-${todo.revision + 1}.md`;
        context.writeArtifact(topic.id, version, Buffer.from([255, 10]));
        context.updateDocument({ ...document, current_version: version });
        return todo;
      });
      const invalidPin = item.documents.find((d) => d.id === topic.id).current_version;
      assert.equal((await artifacts.readArtifactPage(root, item, topic.id)).body, "\uFFFD\n");
      await unchanged(
        () =>
          artifacts.readArtifactLines(root, item, topic.id, {
            start_line: 1,
            end_line: 1,
            expected_version: invalidPin,
          }),
        /valid UTF-8/,
      );
      item = await artifacts.saveArtifact(root, owner, item.todo.revision, {
        id: topic.id,
        expected_version: invalidPin,
        body: "short\n" + "x".repeat(12000),
      });
      const longPin = item.documents.find((d) => d.id === topic.id).current_version;
      const bounded = await artifacts.readArtifactLines(root, item, topic.id, {
        start_line: 1,
        end_line: 2,
        expected_version: longPin,
      });
      assert.equal(bounded.end_line, 1);
      assert.equal(bounded.next_line, 2);
      await unchanged(
        () =>
          artifacts.readArtifactLines(root, item, topic.id, {
            start_line: 2,
            end_line: 2,
            expected_version: longPin,
          }),
        /exceeds 12000/,
      );
      assert.equal(
        (await artifacts.readArtifactPage(root, item, topic.id, 0, 12000, longPin)).body.length,
        12000,
      );
    } finally {
      sql.close();
    }
  }
  // Real checkpoint -> SQLite -> fresh read, bounded replay and atomic external-link edits.
  const linkedSource = await storage.create(f.root, "project", "Link edits", "Metadata only");
  const addition = {
    external_links: {
      add: [
        {
          url: "https://EXAMPLE.org",
          label: "Work item",
          kind: "tracking",
          coverage: "partial",
          observation: { status: "Remote done" },
        },
      ],
    },
  };
  let linkedItem = await storage.checkpoint(
    f.root,
    linkedSource.todo.id,
    1,
    addition,
    "new-link",
    "link-session",
  );
  const linkId = linkedItem.todo.external_links[0].id;
  const accepted = snapshot(f.db);
  assert.deepEqual(
    (
      await storage.checkpoint(
        f.root,
        linkedSource.todo.id,
        99,
        addition,
        "new-link",
        "link-session",
      )
    ).todo,
    linkedItem.todo,
  );
  assert.equal(snapshot(f.db), accepted);
  await storage.mutate(f.root, linkedSource.todo.id, linkedItem.todo.revision, (todo) => {
    todo.title = "Non-checkpoint mutation";
    return todo;
  });
  const retainedReplay = await storage.checkpoint(
    f.root,
    linkedSource.todo.id,
    1,
    addition,
    "new-link",
    "link-session",
  );
  assert.equal(retainedReplay.todo.external_links[0].id, linkId);
  linkedItem = await storage.locate(f.root, linkedSource.todo.id);
  const invalidEdits = [
    { add: [{ url: "https://example.org/", label: "Duplicate", kind: "reference" }] },
    { add: [{ url: "ftp://example.org", label: "Nonweb", kind: "reference" }] },
    { add: [{ url: "https://user:pass@example.org", label: "Credentials", kind: "reference" }] },
    {
      add: [
        { url: "https://example.org/" + "x".repeat(2000), label: "Oversized", kind: "reference" },
      ],
    },
    { add: [{ url: "https://other.example", label: "No coverage", kind: "tracking" }] },
    { update: [{ id: linkId }] },
    { update: [{ id: linkId, label: "x" }], remove: [linkId] },
    { update: [{ id: randomUUID(), label: "Unknown" }] },
    { update: [{ id: linkId, observation: {} }] },
    { update: [{ id: linkId, unknown: true }] },
    { update: [{ id: linkId, kind: "reference", coverage: "partial" }] },
    {
      add: Array.from({ length: 30 }, (_, i) => ({
        url: `https://other.example/${i}`,
        label: "Limit",
        kind: "reference",
      })),
    },
  ];
  for (const edit of invalidEdits) {
    const unchanged = snapshot(f.db);
    await assert.rejects(
      storage.checkpoint(
        f.root,
        linkedItem.todo.id,
        linkedItem.todo.revision,
        { external_links: edit },
        "invalid",
        "link-session",
      ),
    );
    assert.equal(snapshot(f.db), unchanged);
  }
  linkedItem = await storage.checkpoint(
    f.root,
    linkedItem.todo.id,
    linkedItem.todo.revision,
    { external_links: { update: [{ id: linkId, url: "https://example.org/" }] } },
    "canonical",
    "link-session",
  );
  assert.equal(linkedItem.todo.external_links[0].observation.status, "Remote done");
  linkedItem = await storage.checkpoint(
    f.root,
    linkedItem.todo.id,
    linkedItem.todo.revision,
    { external_links: { update: [{ id: linkId, url: "https://other.example/item" }] } },
    "changed-resource",
    "link-session",
  );
  assert.equal(linkedItem.todo.external_links[0].observation, undefined);
  linkedItem = await storage.checkpoint(
    f.root,
    linkedItem.todo.id,
    linkedItem.todo.revision,
    { external_links: { update: [{ id: linkId, kind: "reference" }] } },
    "reference",
    "link-session",
  );
  assert.equal(linkedItem.todo.external_links[0].coverage, undefined);
  await assert.rejects(
    storage.checkpoint(
      f.root,
      linkedItem.todo.id,
      linkedItem.todo.revision,
      { external_links: { update: [{ id: linkId, kind: "tracking" }] } },
      "no-coverage",
      "link-session",
    ),
    /coverage/,
  );
  linkedItem = await storage.checkpoint(
    f.root,
    linkedItem.todo.id,
    linkedItem.todo.revision,
    {
      external_links: {
        update: [
          {
            id: linkId,
            kind: "tracking",
            coverage: "whole",
            observation: { observed_at: "2025-01-01T00:00:00Z" },
          },
        ],
      },
    },
    "tracking",
    "link-session",
  );
  assert.equal(
    linkedItem.todo.status,
    "in_progress",
    "remote status never completes local project",
  );
  const shared = await storage.create(f.root, "project", "Shared URL", "Ambiguity");
  await storage.checkpoint(
    f.root,
    shared.todo.id,
    1,
    {
      external_links: {
        add: [{ url: "https://other.example/item", label: "Same URL", kind: "reference" }],
      },
    },
    "shared",
    "link-session",
  );
  await assert.rejects(storage.locate(f.root, "https://other.example/item"), /Ambiguous/);
  linkedItem = await storage.checkpoint(
    f.root,
    linkedItem.todo.id,
    linkedItem.todo.revision,
    { external_links: { update: [{ id: linkId, observation: null }] } },
    "clear-observation",
    "link-session",
  );
  assert.equal(linkedItem.todo.external_links[0].observation, undefined);
  linkedItem = await storage.checkpoint(
    f.root,
    linkedItem.todo.id,
    linkedItem.todo.revision,
    { external_links: { remove: [linkId] } },
    "remove-link",
    "link-session",
  );
  assert.deepEqual((await storage.locate(f.root, linkedItem.todo.id)).todo.external_links, []);
  await assert.rejects(
    storage.checkpoint(f.root, linkedItem.todo.id, 1, addition, "new-link", "link-session"),
    /Stale/,
  );
  // Global DAG, transitive completion and no association status effects.
  await assert.rejects(
    storage.create(f.root, "project", "Rejected nested", "Goal", f.parent.id),
    /retired/,
  );
  const core = await import("../../src/core/index.ts");
  assert.equal("move" in core, false);
  assert.equal("prepareMove" in core, false);
  await assert.rejects(
    storage.create(f.root, "simple", "Retired type", "Must not create"),
    /Invalid project type/,
  );
  assert.throws(() => core.search(rows, "test", undefined, "simple"), /Invalid project type/);
  let external = await storage.checkpoint(
    f.root,
    f.external.id,
    f.external.revision,
    { depends_on: [f.sibling.id], status: "in_progress" },
    "external-wait",
    "test",
  );
  assert.equal("updated_parent" in external, false);
  assert.equal(external.todo.status, "in_progress", "start allowed while waiting");
  await assert.rejects(
    storage.checkpoint(
      f.root,
      f.external.id,
      external.todo.revision,
      { status: "done" },
      "premature",
      "test",
    ),
    /waiting/,
  );
  await assert.rejects(
    storage.checkpoint(
      f.root,
      f.child.id,
      f.child.revision,
      { depends_on: [f.external.id] },
      "cycle",
      "test",
    ),
    /cycle/,
  );
  await assert.rejects(
    storage.checkpoint(
      f.root,
      f.child.id,
      f.child.revision,
      { depends_on: [randomUUID()] },
      "missing",
      "test",
    ),
    /does not exist/,
  );
  await assert.rejects(
    storage.checkpoint(
      f.root,
      f.child.id,
      f.child.revision,
      { depends_on: [f.child.id] },
      "self",
      "test",
    ),
    /itself/,
  );
  let child = await storage.checkpoint(
    f.root,
    f.child.id,
    f.child.revision,
    { status: "canceled" },
    "cancel",
    "test",
  );
  await assert.rejects(
    storage.checkpoint(
      f.root,
      f.sibling.id,
      f.sibling.revision,
      { status: "done" },
      "blocked-canceled",
      "test",
    ),
    /waiting/,
  );
  child = await storage.checkpoint(
    f.root,
    f.child.id,
    child.todo.revision,
    { status: "done" },
    "child-done",
    "test",
  );
  let sibling = await storage.checkpoint(
    f.root,
    f.sibling.id,
    f.sibling.revision,
    { status: "done" },
    "sibling-done",
    "test",
  );
  external = await storage.checkpoint(
    f.root,
    f.external.id,
    external.todo.revision,
    { status: "done" },
    "external-done",
    "test",
  );
  assert.equal(
    (await storage.locate(f.root, f.parent.id)).todo.status,
    "todo",
    "no parent rollup/autostart",
  );
  // Associations/ref edits use real transactional receipts and preserve unrelated owners.
  const linkInput = {
    action: "link",
    from: { kind: "project", id: f.parent.id },
    to: { kind: "project", id: f.external.id },
    relation: "related",
    reason: "Synthetic navigation only",
    key: "link",
  };
  assert.throws(
    () => links.writeLink(f.root, linkInput, { session_id: "no-authority" }),
    /approval/,
  );
  const receipt = links.writeLink(f.root, linkInput, authority);
  assert.throws(
    () => links.writeLink(f.root, { ...linkInput, key: "duplicate" }, authority),
    /already exists/,
  );
  assert.throws(
    () =>
      links.writeLink(f.root, { ...linkInput, to: linkInput.from, key: "self-link" }, authority),
    /Self/,
  );
  assert.throws(
    () =>
      links.writeLink(
        f.root,
        { ...linkInput, to: { kind: "project", id: randomUUID() }, key: "missing-link" },
        authority,
      ),
    /Missing/,
  );
  links.writeLink(
    f.root,
    {
      action: "update_reason",
      id: receipt.id,
      expected_revision: 1,
      reason: "Revised navigation",
      key: "reason",
    },
    authority,
  );
  assert.deepEqual(links.writeLink(f.root, linkInput, authority), {
    ...receipt,
    current_revision: 2,
  });
  assert.throws(
    () => links.writeLink(f.root, { ...linkInput, reason: "changed retry" }, authority),
    /reused/,
  );
  links.writeLink(
    f.root,
    {
      action: "unlink",
      id: receipt.id,
      expected_revision: 2,
      change_note: "Removed",
      key: "unlink",
    },
    authority,
  );
  links.writeLink(
    f.root,
    {
      action: "restore",
      id: receipt.id,
      expected_revision: 3,
      change_note: "Restored",
      key: "restore",
    },
    authority,
  );
  assert.equal((await storage.locate(f.root, f.parent.id)).todo.revision, f.parent.revision);
  database.withRead(f.root, (db) =>
    assert.equal(
      db.prepare("SELECT count(*) n FROM context_link_revisions WHERE link_id=?").get(receipt.id).n,
      4,
    ),
  );
  const outgoing = links.listLinks(f.root, {
    endpoint: linkInput.from,
    direction: "outgoing",
    limit: 1,
  });
  assert.equal(outgoing.items[0].id, receipt.id);
  assert.equal(outgoing.items[0].to.title, f.external.title);
  assert(
    links
      .listLinks(f.root, { endpoint: linkInput.to, direction: "incoming" })
      .items.some((link) => link.id === receipt.id),
    "backlinks derive from the same row",
  );
  const history = links.linkHistory(f.root, { id: receipt.id, limit: 2 });
  assert.deepEqual(
    history.items.map((link) => link.revision),
    [4, 3],
  );
  assert.deepEqual(
    links
      .linkHistory(f.root, { id: receipt.id, limit: 2, cursor: history.next_cursor })
      .items.map((link) => link.revision),
    [2, 1],
  );
  assert.throws(
    () => links.linkHistory(f.root, { id: randomUUID(), cursor: history.next_cursor }),
    /not found/,
  );
  const incomingPage = links.listLinks(f.root, {
    endpoint: { kind: "project", id: f.parent.id },
    direction: "incoming",
    limit: 1,
  });
  assert(incomingPage.next_cursor);
  assert.throws(
    () =>
      links.listLinks(f.root, {
        endpoint: { kind: "project", id: f.parent.id },
        direction: "both",
        cursor: incomingPage.next_cursor,
      }),
    /filters changed/,
  );
  const sourceBefore = (await storage.locate(f.root, f.parent.id)).todo;
  let consumer = await storage.create(f.root, "project", "Consumer", "Direct scope only");
  const intrinsicSources = (await storage.locate(f.root, f.parent.id)).documents.filter(
    (document) => document.role !== "topic",
  );
  assert.deepEqual(intrinsicSources.map((document) => document.role).sort(), ["archive", "brief"]);
  const beforeIntrinsicRefs = snapshot(f.db);
  for (const document of intrinsicSources) {
    assert.throws(
      () =>
        links.writeReference(
          f.root,
          {
            action: "reference_add",
            project_id: consumer.todo.id,
            expected_revision: consumer.todo.revision,
            reference: {
              kind: "artifact",
              source_owner_id: f.parent.id,
              artifact_id: document.id,
              follow: "current",
              requirement: "source",
              reason: "Intrinsic documents are not topic enrollment",
            },
            key: `intrinsic-${document.role}`,
          },
          authority,
        ),
      /project-grounding.*archives.*on demand/,
    );
    assert.equal(
      snapshot(f.db),
      beforeIntrinsicRefs,
      "rejected intrinsic refs leave no receipt or mutation",
    );
  }
  let ref = links.writeReference(
    f.root,
    {
      action: "reference_add",
      project_id: consumer.todo.id,
      expected_revision: 1,
      reference: {
        kind: "project-grounding",
        source_project_id: f.parent.id,
        reason: "Use source understanding",
      },
      key: "ground",
    },
    authority,
  );
  assert(
    (
      await knowledge.searchKnowledge(f.root, {
        selector: consumer.todo.id,
        query: "source-grounding-needle",
      })
    ).results.some((r) => r.owner_id === f.parent.id),
  );
  assert.equal(
    (
      await knowledge.searchKnowledge(f.root, {
        selector: consumer.todo.id,
        query: "wide required body",
      })
    ).results.length,
    0,
    "grounding does not enroll artifacts",
  );
  links.writeReference(
    f.root,
    {
      action: "reference_remove",
      project_id: consumer.todo.id,
      expected_revision: ref.accepted_revision,
      reference_id: ref.reference_id,
      change_note: "Only artifact now",
      key: "remove-ground",
    },
    authority,
  );
  ref = links.writeReference(
    f.root,
    {
      action: "reference_add",
      project_id: consumer.todo.id,
      expected_revision: 3,
      reference: {
        kind: "artifact",
        source_owner_id: f.parent.id,
        artifact_id: f.wide.id,
        follow: "current",
        requirement: "source",
        reason: "Explicit doc",
      },
      key: "doc",
    },
    authority,
  );
  assert.equal(
    (
      await knowledge.searchKnowledge(f.root, {
        selector: consumer.todo.id,
        query: "source-grounding-needle",
      })
    ).results.length,
    0,
    "artifact does not enroll source records",
  );
  assert.equal(
    (
      await knowledge.searchKnowledge(f.root, {
        selector: consumer.todo.id,
        query: "wide required body",
      })
    ).results.length,
    1,
  );
  assert.equal(
    (
      await knowledge.searchKnowledge(f.root, {
        selector: consumer.todo.id,
        query: "child required body",
      })
    ).results.length,
    0,
    "an artifact reference enrolls only the referenced artifact",
  );
  assert.deepEqual(
    (await storage.locate(f.root, f.parent.id)).todo,
    sourceBefore,
    "consumer references never mutate source",
  );
  assert.equal((await session.resumeBundle(f.root, consumer.todo.id)).watch.length, 2);
  const referenceBefore = snapshot(f.db);
  const receiptsBefore = f.db.prepare("SELECT count(*) n FROM context_operations").get().n;
  for (const reference of [
    { kind: "project-grounding", source_project_id: consumer.todo.id, reason: "No self" },
    { kind: "project-grounding", source_project_id: randomUUID(), reason: "Missing source" },
    {
      kind: "artifact",
      source_owner_id: f.parent.id,
      artifact_id: randomUUID(),
      follow: "current",
      requirement: "source",
      reason: "Missing artifact",
    },
    {
      kind: "artifact",
      source_owner_id: f.parent.id,
      artifact_id: f.wide.id,
      follow: "current",
      requirement: "source",
      reason: "Duplicate ref",
    },
  ])
    assert.throws(() =>
      links.writeReference(
        f.root,
        {
          action: "reference_add",
          project_id: consumer.todo.id,
          expected_revision: 4,
          reference,
          key: randomUUID(),
        },
        authority,
      ),
    );
  assert.equal(snapshot(f.db), referenceBefore, "invalid refs leave owners unchanged");
  assert.equal(
    f.db.prepare("SELECT count(*) n FROM context_operations").get().n,
    receiptsBefore,
    "invalid refs do not accept receipts",
  );
  assert.throws(
    () =>
      links.writeReference(
        f.root,
        {
          action: "reference_remove",
          project_id: consumer.todo.id,
          expected_revision: 3,
          reference_id: ref.reference_id,
          change_note: "Stale",
          key: "stale-ref",
        },
        authority,
      ),
    /Stale/,
  );
  // Mutual direct grounding is legal but never expands recursively.
  let mutual = links.writeReference(
    f.root,
    {
      action: "reference_add",
      project_id: consumer.todo.id,
      expected_revision: 4,
      reference: {
        kind: "project-grounding",
        source_project_id: f.external.id,
        reason: "Direct external",
      },
      key: "mutual-one",
    },
    authority,
  );
  links.writeReference(
    f.root,
    {
      action: "reference_add",
      project_id: f.external.id,
      expected_revision: external.todo.revision,
      reference: {
        kind: "project-grounding",
        source_project_id: consumer.todo.id,
        reason: "Mutual direct",
      },
      key: "mutual-two",
    },
    authority,
  );
  const mutualBundle = await session.resumeBundle(f.root, consumer.todo.id);
  assert.equal(mutualBundle.grounding.length, 1);
  assert.equal(mutualBundle.grounding[0].source_owner_id, f.external.id);
  assert.equal(Object.hasOwn(mutualBundle.grounding[0], "document_index"), false);
  const beforeArtifact = await storage.locate(f.root, f.parent.id);
  const newArtifact = await artifacts.saveArtifact(
    f.root,
    f.parent.id,
    beforeArtifact.todo.revision,
    {
      title: "New unrelated",
      kind: "research",
      description: "new",
      lifecycle: "current",
      required: true,
      applies_to: [],
      body: "New source body",
    },
  );
  assert.equal(newArtifact.todo.context_refs.length, beforeArtifact.todo.context_refs.length + 1);
  const ownRef = newArtifact.todo.context_refs.find(
    (r) => r.kind === "artifact" && r.artifact_id === newArtifact.artifact_id,
  );
  links.writeReference(
    f.root,
    {
      action: "reference_remove",
      project_id: f.parent.id,
      expected_revision: newArtifact.todo.revision,
      reference_id: ownRef.id,
      change_note: "Remove from brief, not catalog",
      key: "remove-own",
    },
    authority,
  );
  assert.equal(
    (await session.resumeBundle(f.root, f.parent.id)).document_index.filter(
      (d) => d.role === "topic",
    ).length,
    1,
  );
  assert.equal(
    await artifacts.readArtifact(
      f.root,
      await storage.locate(f.root, f.parent.id),
      ownRef.artifact_id,
    ),
    "New source body\n",
  );
  const beforeSourceEdit = await storage.locate(f.root, f.parent.id);
  const consumerBeforeSourceEdit = await storage.locate(f.root, consumer.todo.id);
  const sourceEdit = await artifacts.saveArtifact(
    f.root,
    f.parent.id,
    beforeSourceEdit.todo.revision,
    { id: f.wide.id, expected_version: f.wide.path, body: "Updated current source body" },
  );
  const wideCurrentPath = sourceEdit.documents.find((a) => a.id === f.wide.id).current_version;
  assert.notEqual(wideCurrentPath, f.wide.path);
  const followed = await session.resumeBundle(f.root, consumer.todo.id);
  assert.equal(followed.document_index[0].version, wideCurrentPath);
  assert.equal(followed.document_index[0].read.id, f.parent.id);
  assert.equal(
    followed.watch.find((row) => row.id === f.parent.id).revision,
    sourceEdit.todo.revision,
  );
  assert.deepEqual(
    (await storage.locate(f.root, consumer.todo.id)).todo,
    consumerBeforeSourceEdit.todo,
    "source change does not silently refresh/write consumer",
  );
  assert.equal(
    Buffer.from(
      f.db
        .prepare(
          "SELECT body FROM project_document_revisions WHERE owner_id=? AND document_id=? AND version=?",
        )
        .get(f.parent.id, f.wide.id, f.wide.path).body,
    ).toString(),
    "wide required body\n",
  );
  const currentParentRevision = sourceEdit.todo.revision;
  assert.equal(
    (await session.resumeBundle(f.root, f.child.id)).document_index.filter(
      (d) => d.role === "topic",
    ).length,
    2,
    "new source artifact does not fan out",
  );
  assert.equal((await storage.locate(f.root, f.child.id)).todo.revision, child.todo.revision);
  await assert.rejects(
    artifacts.saveArtifact(f.root, f.parent.id, currentParentRevision, {
      id: f.scoped.id,
      expected_version: f.scoped.path,
      applies_to: [],
      body: "wrong scoped mutation",
    }),
    /applies_to is immutable/,
  );
  // Body/current-pointer/ref commit rolls back on cancellation; required missing bytes fail visibly.
  const controller = new AbortController();
  const beforeCancel = snapshot(f.db);
  await assert.rejects(
    storage.mutate(
      f.root,
      f.parent.id,
      currentParentRevision,
      (todo, _item, context) => {
        context.writeArtifact(
          f.wide.id,
          `artifacts/${f.wide.id}-999.md`,
          Buffer.from("not committed"),
        );
        controller.abort();
        return todo;
      },
      controller.signal,
    ),
    /abort/i,
  );
  assert.equal(snapshot(f.db), beforeCancel);
  f.db.exec("PRAGMA foreign_keys=OFF");
  f.db
    .prepare(
      "DELETE FROM project_document_revisions WHERE owner_id=? AND document_id=? AND version=?",
    )
    .run(f.parent.id, f.wide.id, wideCurrentPath);
  await assert.rejects(
    session.resumeBundle(f.root, consumer.todo.id),
    /Missing current document revision/,
  );
  documents.insertDocumentRevision(
    f.db,
    f.parent.id,
    f.wide.id,
    wideCurrentPath,
    Buffer.from("Updated current source body\n"),
  );
  f.db.exec("PRAGMA foreign_keys=ON");
  // Earlier committed revisions and unmatched retained bytes survive later current writes.
  assert.equal(
    documents.documentBytes(f.db, f.parent.id, f.wide.id, f.historical).toString(),
    "old committed body\n",
  );
  assert.deepEqual(
    Buffer.from(
      f.db
        .prepare("SELECT body FROM retained_legacy_files WHERE owner_id=? AND relative_path=?")
        .get(f.parent.id, "artifacts/unknown.bin").body,
    ),
    f.bytes,
  );
  f.db.close();
  console.log(
    "PASS: Project5/schema4 domain, migrated-data readers, existing-only reads, archive/provenance, DAG, direct scope, replay and rollback",
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
