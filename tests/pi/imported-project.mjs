import assert from "node:assert/strict";
import { importedProject } from "../core/fixtures/imported-project.mjs";
import { list, locate, readKnown, checkpoint } from "../../src/core/projects/storage.ts";
import { withRead } from "../../src/core/shared/database.ts";
import { restoreSelection, resumeBundle } from "../../src/core/projects/session.ts";

// Read imported data through the real SDK, then reclassify a topic without changing history.
export async function checkImportedProject(legacyRoot, { instance, bodyBytes, savedJSON }) {
  const frozen = importedProject(legacyRoot);
  const { project: imported, sourceBytes } = frozen;
  const previous = process.env.CONTEXT_STORE_PATH;
  process.env.CONTEXT_STORE_PATH = legacyRoot;
  try {
    const curator = await instance([], true);
    const legacyItem = await locate(legacyRoot, imported.id);
    assert.deepEqual(
      await readKnown(legacyRoot, { ...legacyItem, directory: "/not/a/storage/path" }),
      legacyItem,
    );
    const archive = legacyItem.documents.find((doc) => doc.role === "archive");
    const legacyTopic = legacyItem.documents.find((doc) => doc.id === frozen.artifactId);
    assert.equal(legacyTopic.kind, "runbook");
    assert.equal(legacyTopic.current_version, frozen.path);
    assert.deepEqual(bodyBytes(legacyItem, archive.current_version), sourceBytes);
    const before = await list(legacyRoot),
      beforeJSON = before.map(savedJSON);
    const retained = () =>
      withRead(legacyRoot, (db) =>
        db
          .prepare(
            "SELECT owner_id,relative_path,hex(body) body FROM retained_legacy_files ORDER BY owner_id,relative_path",
          )
          .all(),
      );
    const retainedBefore = retained();
    for (let repeat = 0; repeat < 2; repeat++) {
      const full = await curator.call("context_project", {
        action: "read",
        selector: imported.id,
        view: "full",
      });
      assert.equal(full.todo.version, 5);
      for (const retired of [
        "current_state",
        "decisions",
        "references",
        "next_actions",
        "artifacts",
      ])
        assert.equal(full.todo[retired], undefined);
      assert.ok(full.documents.some((doc) => doc.artifact_id === archive.id && doc.read_only));
      assert.equal(
        (
          await curator.call("context_document", {
            action: "read",
            id: imported.id,
            artifact_id: legacyTopic.id,
          })
        ).body,
        bodyBytes(legacyItem, frozen.path).toString("utf8"),
      );
      await curator.call("context_session", { action: "attach", selector: imported.id });
      const bundle = await resumeBundle(legacyRoot, imported.id);
      assert.ok(bundle.brief.body.includes("Exact historical evidence"));
      assert.ok(
        bundle.document_index.some((doc) => doc.artifact_id === archive.id && doc.read_only),
      );
      assert.ok(!JSON.stringify(bundle).includes("Preserved legacy narrative"));
      const hit = (
        await curator.call("context_search", {
          selector: imported.id,
          query: "Preserved legacy narrative",
          view: "full",
        })
      ).results[0];
      assert.equal(hit.artifact_id, archive.id);
      assert.equal(
        (
          await curator.call("context_search", {
            selector: imported.id,
            query: "Preserved legacy narrative",
          })
        ).results.length,
        0,
      );
      const { tool, ...args } = hit.read;
      assert.ok((await curator.call(tool, args)).body.includes("Preserved legacy narrative"));
    }
    const recovered = await instance(curator.stored);
    assert.equal(restoreSelection(recovered.stored), imported.id);
    curator.confirmations.push(true);
    for (const changes of [
      { current_state: { evidence: [] } },
      { current_state: undefined },
      { evidence: { add: [] } },
      { evidence: { update: [] } },
      { decisions: [] },
      { references: [] },
    ]) {
      await assert.rejects(
        curator.call("context_project", {
          action: "update",
          id: imported.id,
          revision: 1,
          key: "old-accepted",
          changes: { ...changes, outcome: "Would otherwise prompt" },
        }),
        /retired/i,
      );
      await assert.rejects(
        checkpoint(legacyRoot, imported.id, 1, changes, "old-accepted", "old-session"),
        /retired/i,
      );
      await assert.rejects(
        curator.call("context_document", {
          action: "set_context_state",
          id: imported.id,
          revision: legacyItem.todo.revision,
          reason: "Retired curation",
          ...changes,
        }),
      );
      assert.deepEqual((await list(legacyRoot)).map(savedJSON), beforeJSON);
    }
    assert.deepEqual(curator.confirmations, [true]);
    await assert.rejects(
      curator.call("context_document", {
        action: "save",
        id: imported.id,
        revision: legacyItem.todo.revision,
        artifact_id: archive.id,
        expected_version: archive.current_version,
        body: "Cannot edit historical source",
      }),
      /read.only/i,
    );
    await assert.rejects(
      curator.call("context_document", {
        action: "save",
        id: imported.id,
        revision: legacyItem.todo.revision,
        artifact_id: legacyTopic.id,
        expected_version: legacyTopic.current_version,
        kind: "runbook",
      }),
      /validation/i,
    );
    const reclassified = await curator.call("context_document", {
      action: "save",
      id: imported.id,
      revision: legacyItem.todo.revision,
      artifact_id: legacyTopic.id,
      expected_version: legacyTopic.current_version,
      kind: "research",
    });
    const reclassifiedOwner = await locate(legacyRoot, imported.id);
    assert.equal(
      reclassifiedOwner.documents.find((doc) => doc.id === legacyTopic.id).kind,
      "research",
    );
    assert.equal(reclassified.version, legacyTopic.current_version);
    assert.deepEqual(bodyBytes(legacyItem, archive.current_version), sourceBytes);
    assert.deepEqual(retained(), retainedBefore);
  } finally {
    if (previous === undefined) delete process.env.CONTEXT_STORE_PATH;
    else process.env.CONTEXT_STORE_PATH = previous;
  }
}
