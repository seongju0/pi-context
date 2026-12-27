import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { saveArtifact } from "../../src/core/projects/artifacts.ts";
import { literalBlock, renderOrientationMarkdown } from "../../src/core/projects/brief.ts";
import { resumeBundle } from "../../src/core/projects/session.ts";
import { tighten } from "../../src/core/projects/tightening.ts";
import { pendingReconciliation } from "../../src/pi/compaction.ts";

/** Reconstruct only from the delivered Markdown, not its underlying journal payload. */
export function projectedDocumentReads(text) {
  const records = [...text.matchAll(/^(`{3,})json\n([^\n]+)\n\1$/gm)].map(([, , json]) =>
    JSON.parse(json),
  );
  const legend = records.find((record) => record.document_read);
  return records
    .filter((record) => record.artifact_id && record.version)
    .map((record) => {
      if (record.read) return record;
      const { document_defaults, document_read } = legend;
      const fields = { ...document_defaults, ...record };
      return {
        ...fields,
        read: {
          tool: document_read.tool,
          ...document_read.input_defaults,
          ...Object.fromEntries(
            Object.entries(document_read.input_fields).map(([arg, field]) => [arg, fields[field]]),
          ),
        },
      };
    });
}

export async function checkDistillation(path, fixture, { tool, branch, prompt, compact }) {
  const {
    project,
    other,
    originalBody,
    drop,
    hiddenBody,
    shorten,
    external,
    archive,
    required,
    hidden,
    retired,
    bodyOnly,
  } = fixture;
  const call = (args, name = "context_document") => tool(name, args);
  const success = async (args, name) => {
    const result = await call(args, name);
    assert.ok(!result.isError, result.content[0].text);
    return result.details;
  };
  const rejects = async (args, error) => {
    const result = await call(args);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, error);
  };
  const inspect = { action: "inspect" };
  await rejects(inspect, /Attach a project first/);
  await success({ action: "attach", selector: project }, "context_session");
  const original = await resumeBundle(path, project);
  const snapshot = await readFile(path);
  const entries = () => branch().filter((entry) => entry.type !== "message");
  const before = await success(inspect);
  const injected = prompt();
  const journalBefore = structuredClone(entries());
  const cue = injected.indexOf("\n\n## Context maintenance review");
  assert.equal(before.footprint.orientation_chars, cue);
  assert.equal(before.footprint.review_cue_chars, injected.length - cue);
  assert.equal(before.footprint.total_chars, injected.length);
  assert.equal(before.footprint.brief_body_chars, originalBody.length + 1);
  assert.match(injected.slice(cue), /context_document with action: inspect/);
  assert.match(injected.slice(cue), /explicit approval/);
  const uncompressed = renderOrientationMarkdown(original);
  assert.ok(cue < uncompressed.length * 0.85);
  assert.doesNotMatch(uncompressed, /Topic capacity:/);
  assert.match(injected, /"document_read":\{"tool":"context_document"/);
  const index = injected.slice(
    injected.indexOf("## Document index"),
    injected.indexOf("\n\n## Direct-source grounding"),
  );
  const notes = injected.match(/^Topic capacity:.*$/gm);
  assert.equal(notes?.length, 1);
  assert.match(notes[0], /^Topic capacity: Document 1, Document 3, Document 5 \(\+1 more\)\./);
  assert.ok(index.includes(notes[0]));
  assert.equal(before.footprint.document_index_chars, index.length);
  assert.doesNotMatch(injected, /Topic body secret marker|Original evidence behind the cleanup/);
  assert.equal(before.optional_topic_count, 15);
  assert.equal(before.optional_topics.length, 12);
  assert.equal(before.optional_topics[0].artifact_id, drop.artifact_id);
  assert.deepEqual(before.protected_index_entries, { required_owner: 1, external: 1, archive: 1 });

  const records = projectedDocumentReads(injected);
  assert.equal(records.find((record) => record.artifact_id === bodyOnly.artifact_id).chars, 94_999);
  assert.equal(records.find((record) => record.artifact_id === drop.artifact_id).chars, 95_000);
  for (const { title, description, body: _, ...fields } of [
    original.brief,
    ...original.document_index,
    ...original.grounding.map(({ brief }) => brief),
  ]) {
    assert.ok(
      injected.includes(
        `Title\n\n${literalBlock(title)}\n\nPurpose\n\n${literalBlock(description)}`,
      ),
    );
    assert.deepEqual(
      records.find((record) => record.artifact_id === fields.artifact_id),
      fields,
    );
  }
  const pinned = (artifact) => {
    const { tool, ...input } = records.find(({ artifact_id }) => artifact_id === artifact).read;
    return { tool, input };
  };
  const archiveStart = '{\n  "history": "';
  for (const [artifact, expected, limit] of [
    [drop.artifact_id, hiddenBody + "\n", hiddenBody.length + 1],
    [external.artifact_id, "External evidence\n", "External evidence\n".length],
    [archive.artifact_id, archiveStart, archiveStart.length],
    [original.brief.artifact_id, originalBody.slice(0, 64), 64],
    [original.grounding[0].brief.artifact_id, original.grounding[0].brief.body],
  ]) {
    const { tool, input } = pinned(artifact);
    const page = await success({ ...input, ...(limit ? { limit } : {}) }, tool);
    assert.equal(page.body, expected);
    assert.equal(page.version, input.expected_version);
    assert.equal(page.read_only, artifact === archive.artifact_id);
  }

  const body = `\n  Preserve the governing exception. Retained evidence: artifact ${drop.artifact_id}.\n  `;
  const description = "Canonical decision and rationale";
  const replacement = { action: "replace_brief", ...before.brief, body };
  const shorter = { action: "shorten_description", ...shorten, description };
  const onDemand = { action: "on_demand", ...drop };
  const proposal = {
    action: "preview",
    id: project,
    revision: before.revision,
    changes: [replacement, shorter, onDemand],
  };
  const estimate = await success(proposal);
  assert.deepEqual(estimate.before, before.footprint);
  assert.equal(estimate.after.brief_body_chars, body.trim().length + 1);
  assert.equal(estimate.after.review_cue_chars, 0);
  assert.equal(estimate.savings_chars, estimate.before.total_chars - estimate.after.total_chars);
  assert.match(
    estimate.estimate_limits,
    /not tokens.*active context_search.*version is provenance/,
  );
  assert.doesNotMatch(JSON.stringify(estimate), /governing exception|Canonical decision/);
  for (const [args, error] of [
    [{ ...inspect, id: project }, /accepts only action/],
    [{ ...proposal, id: other.todo.id }, /attached project ID/],
    [{ ...proposal, hide: [drop.artifact_id] }, /Unknown field/],
    [{ ...proposal, changes: [{ ...onDemand, description }] }, /accepted shape|validation/i],
    [{ ...proposal, changes: [onDemand, shorter, onDemand] }, /at most one change/],
    [{ ...proposal, changes: [{ ...onDemand, ...required }] }, /Required topics/],
    ...[archive, external, hidden, retired].map((target) => [
      { ...proposal, changes: [{ ...onDemand, ...target }] },
      /currently indexed owner topic/,
    ]),
  ])
    await rejects(args, error);
  assert.deepEqual(await success(inspect), before);
  assert.deepEqual(await readFile(path), snapshot, "inspect, preview and rejection do not write");
  assert.deepEqual(entries(), journalBefore, "no refresh, selection, acknowledgement or receipt");

  // A competing writer applies exactly the proposed content through existing operations.
  const first = await saveArtifact(path, project, proposal.revision, {
    id: replacement.artifact_id,
    expected_version: replacement.expected_version,
    body,
  });
  const second = await saveArtifact(path, project, first.todo.revision, {
    id: shorter.artifact_id,
    expected_version: shorter.expected_version,
    description,
  });
  const third = await tighten(path, project, second.todo.revision, {
    reason: "Synthetic approved cleanup, keep evidence available",
    consult_on_demand_artifacts: [drop.artifact_id],
  });
  const stale = pinned(before.brief.artifact_id);
  await rejects(stale.input, /changed|stale/i);
  await rejects(proposal, /Stale project revision/);
  await rejects(
    { ...proposal, revision: third.todo.revision, changes: [replacement] },
    /Stale document version/,
  );
  const after = await success(inspect);
  assert.equal(after.revision, third.todo.revision);
  assert.deepEqual(after.footprint, estimate.after);
  assert.notEqual(after.brief.expected_version, before.brief.expected_version);
  assert.ok(prompt().includes(originalBody), "live inspect did not replace the prior boundary");

  await compact();
  const pending = pendingReconciliation(branch(), project);
  assert.ok(pending);
  assert.deepEqual(await success(inspect), after);
  assert.deepEqual(pendingReconciliation(branch(), project), pending);
  assert.equal(prompt().length, estimate.after.total_chars);
  assert.ok(prompt().includes(body.trim()));
  assert.match(prompt(), /^Topic capacity: Document 2, Document 4, Document 15\./m);
  assert.doesNotMatch(prompt(), /## Context maintenance review|Original decision marker/);
}
