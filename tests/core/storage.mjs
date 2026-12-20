import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configuredRoot, create, list, checkpoint } from "../../src/core/projects/storage.ts";
import { saveArtifact, readArtifactPage } from "../../src/core/projects/artifacts.ts";
import { resumeBundle } from "../../src/core/projects/session.ts";
import { knowledgeOperation } from "../../src/core/knowledge/library.ts";
import {
  prepareArtifactDelegation,
  readDelegatedArtifactPage,
} from "../../src/core/projects/delegation.ts";
import {
  defaultDatabaseFile,
  initialize,
  readRows,
  resolveStorePaths,
  validateDatabase,
  withExistingRead,
} from "../../src/core/shared/database.ts";
import { capacityFixture } from "./fixtures/capacity.mjs";
import { guidance } from "../../src/core/shared/guidance.ts";
import { randomUUID } from "node:crypto";
import {
  insertDocument,
  insertDocumentRevision,
  updateDocument,
  readDocuments,
  validateDocumentCatalog,
  documentBytes,
  documentDescriptor,
  nextDocumentOrdinal,
} from "../../src/core/projects/documents.ts";

const scratch = mkdtempSync(join(tmpdir(), "context-storage-"));
const originalEnv = {
  HOME: process.env.HOME,
  CONTEXT_STORE_PATH: process.env.CONTEXT_STORE_PATH,
  PI_TODO_PATH: process.env.PI_TODO_PATH,
};
try {
  // Document-table constraints on a real disposable current-schema SQLite connection.
  const documentFile = join(scratch, "document-boundary.sqlite");
  const documentDb = new DatabaseSync(documentFile);
  try {
    documentDb.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON");
    initialize(documentDb, "synthetic");
    validateDatabase(documentDb);
    assert.deepEqual(readRows(documentDb, scratch), []);
    const owner = randomUUID(),
      otherOwner = randomUUID(),
      briefId = "ffffffff-ffff-ffff-ffff-ffffffffffff",
      topicId = "00000000-0000-0000-0000-000000000000";
    // Owners are checked by the current owner DDL; body identity is separate.
    for (const id of [owner, otherOwner]) {
      const project = {
        version: 5,
        id,
        type: "project",
        title: "SQL fixture",
        outcome: "Synthetic only",
        status: "todo",
        revision: 1,
        created_at: "2025-01-01T00:00:00.000Z",
        updated_at: "2025-01-01T00:00:00.000Z",
        context_refs: [],
        open_questions: [],
        depends_on: [],
        external_links: [],
      };
      documentDb
        .prepare("INSERT INTO owners(id,document) VALUES(?,?)")
        .run(id, JSON.stringify(project));
    }
    const brief = {
      owner_id: owner,
      id: briefId,
      ordinal: 0,
      role: "brief",
      kind: null,
      format: "markdown",
      title: "Project brief",
      description: "Current preserved understanding and pointers",
      lifecycle: "current",
      required: true,
      current_version: `artifacts/${briefId}-1.md`,
      applies_to: [],
    };
    const topic = {
      ...brief,
      id: topicId,
      ordinal: 1,
      role: "topic",
      kind: "imported-historical-kind",
      title: "Historical topic",
      applies_to: [otherOwner],
      // A legal imported alias: the opaque token is not document identity.
      current_version: brief.current_version,
    };
    documentDb.exec("BEGIN IMMEDIATE");
    insertDocument(documentDb, topic);
    insertDocumentRevision(
      documentDb,
      owner,
      topicId,
      topic.current_version,
      Buffer.from("alias bytes\n"),
    );
    insertDocument(documentDb, brief);
    insertDocumentRevision(documentDb, owner, briefId, brief.current_version, Buffer.from("a😀\n"));
    const catalog = readDocuments(documentDb, owner);
    validateDocumentCatalog(owner, catalog);
    assert.deepEqual(
      catalog.map((row) => row.id),
      [briefId, topicId],
    );
    assert.equal(catalog[0].chars, 4); // UTF16 code units, not 6 UTF8 bytes or 3 code points.
    assert.equal(catalog[1].kind, "imported-historical-kind");
    assert.equal(nextDocumentOrdinal(documentDb, owner), 2);
    assert.equal(
      documentBytes(documentDb, owner, topicId, topic.current_version).toString(),
      "alias bytes\n",
    );
    assert.throws(
      () => documentBytes(documentDb, otherOwner, topicId, topic.current_version),
      /Missing/,
    );
    assert.throws(
      () => documentBytes(documentDb, owner, topicId, `artifacts/${topicId}-9.md`),
      /Missing/,
    );
    const descriptor = documentDescriptor(catalog[1]);
    assert.equal(descriptor.version, topic.current_version);
    assert.equal(descriptor.read.expected_version, topic.current_version);
    assert.equal(descriptor.artifact_id, topicId);
    assert.equal(Object.hasOwn(descriptor, "path"), false);
    assert.throws(
      () =>
        insertDocumentRevision(
          documentDb,
          owner,
          topicId,
          topic.current_version,
          Buffer.from("replacement"),
        ),
      /UNIQUE/,
    );
    assert.throws(() => updateDocument(documentDb, { ...brief, required: false }), /Brief/);
    assert.throws(() => updateDocument(documentDb, { ...topic, applies_to: [] }), /provenance/);
    updateDocument(documentDb, { ...topic, title: "Updated imported title" });
    assert.equal(readDocuments(documentDb, owner)[1].title, "Updated imported title");
    const archiveId = randomUUID();
    const archive = {
      ...brief,
      id: archiveId,
      ordinal: 2,
      role: "archive",
      format: "json",
      lifecycle: "reference",
      required: false,
      current_version: `artifacts/${archiveId}-1.md`,
    };
    const rawArchive = Buffer.from(' { "retired" : "' + "x".repeat(100001) + '" }\n');
    insertDocument(documentDb, archive);
    insertDocumentRevision(documentDb, owner, archiveId, archive.current_version, rawArchive);
    const withArchive = readDocuments(documentDb, owner);
    validateDocumentCatalog(owner, withArchive);
    assert.equal(withArchive[2].chars, rawArchive.toString("utf8").length);
    assert(withArchive[2].chars > 100000);
    assert.equal(documentDescriptor(withArchive[2]).read_only, true);
    assert.deepEqual(
      documentBytes(documentDb, owner, archiveId, archive.current_version),
      rawArchive,
    );
    assert.throws(() => updateDocument(documentDb, { ...archive, format: "markdown" }), /archive/);
    documentDb.exec("COMMIT");
    const before = readDocuments(documentDb, owner);
    // Deferred composite FK must not accept another document's retained version or another owner.
    for (const [identity, token] of [
      [topicId, `artifacts/${briefId}-2.md`],
      [topicId, `artifacts/${topicId}-999.md`],
      [randomUUID(), brief.current_version],
    ]) {
      documentDb.exec("BEGIN IMMEDIATE");
      try {
        insertDocumentRevision(
          documentDb,
          owner,
          briefId,
          `artifacts/${briefId}-2.md`,
          Buffer.from("new brief"),
        );
        documentDb
          .prepare("UPDATE project_documents SET current_version=? WHERE owner_id=? AND id=?")
          .run(token, owner, identity);
        // The missing-document case inserts a pointer whose owner/version exists on another document.
        if (identity !== topicId)
          documentDb
            .prepare(
              "INSERT INTO project_documents SELECT ?,?,2,'topic','design','markdown','Wrong pointer','Synthetic','current',0,?, '[]'",
            )
            .run(otherOwner, identity, token);
        assert.throws(() => documentDb.exec("COMMIT"), /FOREIGN KEY/);
      } finally {
        if (documentDb.isTransaction) documentDb.exec("ROLLBACK");
      }
      assert.deepEqual(readDocuments(documentDb, owner), before);
      assert.throws(
        () => documentBytes(documentDb, owner, briefId, `artifacts/${briefId}-2.md`),
        /Missing/,
      );
    }
    for (const ordinal of [-1, 0]) {
      documentDb.exec("BEGIN IMMEDIATE");
      try {
        assert.throws(
          () =>
            documentDb
              .prepare("UPDATE project_documents SET ordinal=? WHERE owner_id=? AND id=?")
              .run(ordinal, owner, topicId),
          /CHECK|UNIQUE/,
        );
      } finally {
        documentDb.exec("ROLLBACK");
      }
    }
    assert.deepEqual(readDocuments(documentDb, owner), before);
  } finally {
    documentDb.close();
  }

  // Default path is ~/.local/share/context with context.sqlite
  process.env.HOME = join(scratch, "home");
  delete process.env.CONTEXT_STORE_PATH;
  process.env.PI_TODO_PATH = join(scratch, "retired-env-is-ignored");
  mkdirSync(process.env.HOME, { recursive: true });
  const defaultRoot = configuredRoot();
  assert.equal(defaultRoot, join(process.env.HOME, ".local", "share", "context"));
  assert.deepEqual(resolveStorePaths(defaultRoot), {
    dir: defaultRoot,
    fileName: defaultDatabaseFile,
  });

  // CONTEXT_STORE_PATH directory override
  const customDir = join(scratch, "custom-dir");
  process.env.CONTEXT_STORE_PATH = customDir;
  assert.equal(configuredRoot(), customDir);
  await create(configuredRoot(), "project", "Custom dir project", "Verify custom directory store");
  assert(existsSync(join(customDir, "context.sqlite")));
  assert.equal((await list(configuredRoot())).length, 1);

  // CONTEXT_STORE_PATH explicit .sqlite file path override
  const explicitFile = join(scratch, "explicit-dir", "custom.sqlite");
  process.env.CONTEXT_STORE_PATH = explicitFile;
  assert.equal(configuredRoot(), explicitFile);
  assert.deepEqual(resolveStorePaths(explicitFile), {
    dir: join(scratch, "explicit-dir"),
    fileName: "custom.sqlite",
  });
  const createdExplicit = await create(
    configuredRoot(),
    "project",
    "Explicit file project",
    "Verify explicit sqlite file path",
  );
  assert(existsSync(explicitFile));
  assert(!existsSync(join(scratch, "explicit-dir", "context.sqlite")));
  assert.equal((await list(explicitFile)).length, 1);
  assert.equal(
    withExistingRead(explicitFile, (db) => db.prepare("SELECT count(*) AS n FROM owners").get().n),
    1,
  );

  // Delegated-read preparation preserves the explicit canonical database filename (not just directory)
  const savedArt = await saveArtifact(explicitFile, createdExplicit.todo.id, 1, {
    title: "Explicit-file design",
    kind: "design",
    description: "Verify delegated read preserves explicit filename",
    lifecycle: "current",
    required: true,
    applies_to: [],
    body: "Delegated explicit-file body\n",
  });
  const art = savedArt.documents.find((document) => document.id === savedArt.artifact_id);
  const delegation = prepareArtifactDelegation([
    { id: createdExplicit.todo.id, artifact_id: art.id, expected_version: art.current_version },
  ]);
  assert.equal(
    delegation.root.endsWith("custom.sqlite"),
    true,
    `expected explicit filename in delegation.root, got ${delegation.root}`,
  );
  const delegatedPage = readDelegatedArtifactPage(delegation, {
    id: createdExplicit.todo.id,
    artifact_id: art.id,
    expected_version: art.current_version,
  });
  assert.equal(delegatedPage.body, "Delegated explicit-file body\n");
  assert.equal(delegatedPage.complete, true);

  // The historical basename is still a valid explicit filename for current stores.
  const namedFile = join(scratch, "explicit-name", "todo.sqlite");
  await create(namedFile, "project", "Explicit basename", "No basename restriction");
  assert.equal((await list(namedFile)).length, 1);
  const secondFile = join(scratch, "explicit-name", "second.sqlite");
  const second = await create(secondFile, "project", "Second explicit store", "Independent file");
  assert.equal((await list(secondFile))[0].todo.id, second.todo.id);
  assert.equal((await list(namedFile))[0].todo.title, "Explicit basename");

  // Unsupported roots/fences must not acquire a new default database over historical data.
  for (const marker of [
    "11111111-1111-1111-1111-111111111111",
    "11111111-1111-1111-1111-111111111111.creating",
    ".write-lock",
    ".todo-import-unresolved",
    "todo.sqlite",
  ]) {
    const historicalRoot = join(scratch, `unsupported-${marker}-root`);
    mkdirSync(historicalRoot);
    if (marker === "todo.sqlite") writeFileSync(join(historicalRoot, marker), "historical bytes");
    else mkdirSync(join(historicalRoot, marker));
    await assert.rejects(list(historicalRoot), /Unsupported historical/);
    assert(!existsSync(join(historicalRoot, "context.sqlite")));
    if (marker === "todo.sqlite")
      assert.equal(readFileSync(join(historicalRoot, marker), "utf8"), "historical bytes");
  }
  // Older or unknown schema versions are refused unchanged, without naming retired converters.
  for (const userVersion of [1, 2, 3, 5]) {
    const file = join(scratch, `schema${userVersion}.sqlite`);
    const old = new DatabaseSync(file);
    old.exec(
      `CREATE TABLE historical(value TEXT); INSERT INTO historical VALUES('unchanged'); PRAGMA user_version=${userVersion}`,
    );
    old.close();
    for (const read of [() => list(file), async () => withExistingRead(file, () => undefined)])
      await assert.rejects(read, (error) => {
        assert.match(error.message, /Unsupported project database schema/);
        assert.doesNotMatch(error.message, /migrat/i);
        return true;
      });
    const unchanged = new DatabaseSync(file, { readOnly: true });
    assert.equal(unchanged.prepare("PRAGMA user_version").get().user_version, userVersion);
    assert.equal(unchanged.prepare("SELECT value FROM historical").get().value, "unchanged");
    unchanged.close();
  }
  // A current-version store with altered objects or metadata is refused, not repaired.
  for (const [name, mutate, message] of [
    ["extra-table", "CREATE TABLE unexpected(id TEXT)", /schema objects/],
    [
      "wrong-application",
      "UPDATE store_metadata SET value='wrong' WHERE key='application'",
      /Not a supported/,
    ],
    [
      "wrong-model",
      "UPDATE store_metadata SET value='4' WHERE key='context_model'",
      /project model metadata/,
    ],
  ]) {
    const file = join(scratch, name, "context.sqlite");
    await create(file, "project", `Tampered ${name}`, "Refused without repair");
    const db = new DatabaseSync(file);
    db.exec(mutate);
    db.close();
    await assert.rejects(list(file), message);
    await assert.rejects(async () => withExistingRead(file, () => undefined), message);
  }

  // Full-capacity current store: ordinary readers and writers over retained current shapes.
  const capacityFile = join(scratch, "capacity", "context.sqlite");
  const fx = capacityFixture(capacityFile);
  const rows = await list(capacityFile);
  assert.equal(rows.length, 301);
  const main = rows.find((row) => row.todo.id === fx.main.id);
  assert.deepEqual(main.todo, fx.main);
  assert.equal(main.todo.context_refs.length, 500);
  assert.equal(main.documents.length, 202);
  assert.deepEqual(
    main.documents.map((d) => [d.ordinal, d.role]).filter(([, role]) => role !== "topic"),
    [
      [0, "brief"],
      [201, "archive"],
    ],
  );
  assert.equal(main.documents[1].kind, "imported-contract");
  assert.deepEqual(main.documents[1].applies_to, [fx.sources[0].id]);
  assert.equal(
    main.documents.find((d) => d.id === fx.currentAlias.id).current_version,
    fx.historicalAliasVersion,
  );
  assert.equal(
    main.documents.find((d) => d.id === fx.historicalTopic.id).current_version,
    fx.historicalTopic.current_version,
  );

  // Orientation inlines only Briefs, indexes current visible topics plus the archive.
  const orientation = await resumeBundle(capacityFile, fx.main.id);
  assert.equal(orientation.context_model, 3);
  assert.equal(orientation.brief.body, fx.briefBody);
  assert.equal(orientation.grounding.length, 300);
  assert.equal(orientation.grounding[0].brief.body, `Brief for ${fx.sources[0].title}\n`);
  const indexed = new Set(orientation.document_index.map((d) => d.artifact_id));
  assert(indexed.has(fx.archive.id));
  assert(indexed.has(fx.topics[0].id));
  assert(!indexed.has(fx.historicalTopic.id)); // hidden by context policy
  assert(!indexed.has(fx.topics[1].id)); // reference lifecycle
  assert.equal(
    orientation.document_index.find((d) => d.artifact_id === fx.topics[0].id).origin.type,
    "schema1-artifact",
  );
  assert(!JSON.stringify(orientation).includes(fx.archiveJson.slice(0, 200)));

  // Pinned paging reconstructs the oversized read-only archive and the maximum topic body.
  let reconstructed = "",
    offset = 0;
  do {
    const page = await readArtifactPage(
      capacityFile,
      main,
      fx.archive.id,
      offset,
      12000,
      fx.archive.current_version,
    );
    assert(page.body.length <= 12000);
    assert.equal(page.read_only, true);
    reconstructed += page.body;
    offset = page.next_offset;
  } while (offset !== null);
  assert(fx.archiveJson.length > 100000);
  assert.equal(reconstructed, fx.archiveJson);
  const maxTopic = main.documents.find((d) => d.id === fx.maxTopic.id);
  assert.equal(maxTopic.chars, 100001);
  const maxFirstPage = await readArtifactPage(
    capacityFile,
    main,
    maxTopic.id,
    0,
    12000,
    maxTopic.current_version,
  );
  assert.equal(maxFirstPage.body, fx.maxBody.slice(0, 12000));
  assert.equal(maxFirstPage.next_offset, 12000);
  const maxLastPage = await readArtifactPage(
    capacityFile,
    main,
    maxTopic.id,
    99990,
    12000,
    maxTopic.current_version,
  );
  assert.equal(maxLastPage.body, fx.maxBody.slice(99990));
  assert.equal(maxLastPage.complete, true);
  await assert.rejects(
    readArtifactPage(capacityFile, main, maxTopic.id, 12000, 12000, fx.opaque),
    /changed|version/i,
  );

  // Shared alias tokens, opaque older revisions, knowledge origins and retained files stay readable.
  withExistingRead(capacityFile, (db) => {
    for (const document of [fx.currentAlias, fx.historicalTopic])
      assert.deepEqual(
        documentBytes(db, fx.main.id, document.id, fx.historicalAliasVersion),
        fx.historicalAliasBytes,
      );
    assert.equal(
      documentBytes(db, fx.main.id, fx.opaqueTopic.id, fx.opaque).toString(),
      "Explicit older alias origin\n",
    );
    for (const origin of fx.origins)
      assert(documentBytes(db, origin.project_id, origin.artifact_id, origin.artifact_version));
    for (const [path, body] of fx.retainedFiles)
      assert.deepEqual(
        Buffer.from(
          db
            .prepare("SELECT body FROM retained_legacy_files WHERE owner_id=? AND relative_path=?")
            .get(fx.main.id, path).body,
        ),
        body,
      );
  });
  for (const [revision, origin] of fx.origins.entries())
    assert.deepEqual(
      knowledgeOperation(capacityFile, {
        action: "read",
        id: fx.knowledgeId,
        revision: revision + 1,
      }).provenance.origin,
      origin,
    );

  // Retired Project4 inputs, archive writes and capacity overflow are refused at full capacity.
  await assert.rejects(
    checkpoint(capacityFile, fx.main.id, fx.main.revision, { evidence: [] }, "retired", "s"),
    /retired|Brief/,
  );
  await assert.rejects(
    checkpoint(capacityFile, fx.main.id, fx.main.revision - 1, { title: "Stale" }, "stale", "s"),
    /Stale revision/,
  );
  await assert.rejects(
    saveArtifact(capacityFile, fx.main.id, fx.main.revision, {
      id: fx.archive.id,
      expected_version: fx.archive.current_version,
      body: "rewrite",
    }),
    /archive|read.only/i,
  );
  await assert.rejects(
    saveArtifact(capacityFile, fx.main.id, fx.main.revision, {
      title: "No spare topic",
      kind: "design",
      description: "At topic capacity",
      lifecycle: "current",
      required: false,
      body: "new",
    }),
    /200|limit/i,
  );
  assert.equal((await list(capacityFile)).find((r) => r.todo.id === fx.main.id).todo.revision, 9);
  // Existing-ID updates consume no slots; the shared alias token keeps the other topic's bytes.
  const updated = await saveArtifact(capacityFile, fx.main.id, fx.main.revision, {
    id: fx.currentAlias.id,
    expected_version: fx.historicalAliasVersion,
    body: "Alias advanced",
  });
  assert.equal(updated.todo.revision, fx.main.revision + 1);
  assert.equal(updated.todo.context_refs.length, 500);
  withExistingRead(capacityFile, (db) => {
    assert.equal(
      documentBytes(
        db,
        fx.main.id,
        fx.currentAlias.id,
        `artifacts/${fx.currentAlias.id}-${fx.main.revision + 1}.md`,
      ).toString(),
      "Alias advanced\n",
    );
    assert.deepEqual(
      documentBytes(db, fx.main.id, fx.historicalTopic.id, fx.historicalAliasVersion),
      fx.historicalAliasBytes,
    );
  });

  // Pi guidance retains native tooling and journal references.
  assert.match(guidance, /codemode|pi-history/);

  console.log(
    "PASS: storage paths, document constraints, unsupported schema refusal, full-capacity current readers/aliases/paging/writers, and Pi guidance",
  );
} finally {
  if (originalEnv.HOME === undefined) delete process.env.HOME;
  else process.env.HOME = originalEnv.HOME;
  if (originalEnv.CONTEXT_STORE_PATH === undefined) delete process.env.CONTEXT_STORE_PATH;
  else process.env.CONTEXT_STORE_PATH = originalEnv.CONTEXT_STORE_PATH;
  if (originalEnv.PI_TODO_PATH === undefined) delete process.env.PI_TODO_PATH;
  else process.env.PI_TODO_PATH = originalEnv.PI_TODO_PATH;
  rmSync(scratch, { recursive: true, force: true });
}
