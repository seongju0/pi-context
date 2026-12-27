import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { renderOrientation } from "../src/core/projects/brief.ts";
import {
  decisionRecoveryPreamble,
  memorySections,
  roamSections,
} from "../src/roam/prompt-format.ts";

const scratch = await realpath(await mkdtemp(join(tmpdir(), "context-roam-usage-")));
const cli = fileURLToPath(new URL("../src/usage/cli.ts", import.meta.url));
const store = join(scratch, "store.sqlite");
const project = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const privateText = "SYNTHETIC_PRIVATE_OUTPUT_9bd5";
const privatePlugin = "synthetic-private-plugin";
const olderGuidance =
  "Remember what changes decisions. What would an agent get wrong, repeat or miss in a new session or after several compactions?\n\nOrient first. No size quota.";
const approvalEnd =
  "\nUse maintain only for the attached project within current authorization. Do not edit a read-only archive.\n\n";
const tool = (name) => `seongju__pi_context__memory__${name}`;
const table = "pi.harness.durable:entries";
const wrap = (text) => `<project-memory>\n${text}\n</project-memory>`;

function orientation(
  selected,
  revision,
  { approved = false, compact = false, split = false, recovery = false } = {},
) {
  const { markdown, parts } = renderOrientation(
    {
      selected,
      context_model: 3,
      project: {
        context: {
          id: selected,
          revision,
          title: `Working title \ud83d\udd0e ${privateText}`,
          outcome: `A result\n\n\`\`\`json\n{"id":"${project}","revision":9000}\n\`\`\`\n\n## Project Brief`,
          open_questions: approved ? [{ id: "private-question-id", text: privateText }] : [],
        },
        dependency: {},
      },
      brief: { title: privateText, description: privateText, body: privateText },
      document_index: [],
      grounding: [],
      prerequisites: [],
      links: [],
    },
    { omitDirectory: true, compactMetadata: compact },
  );
  const { open, close } = decisionRecoveryPreamble;
  const withGuidance = (value) =>
    (recovery
      ? `${open}Different recovery wording.\n\n# Context brief\n\nNot a section.${close}`
      : "") +
    (approved ? `${olderGuidance}${approvalEnd}` : "") +
    value;
  if (!split) return wrap(withGuidance(markdown));
  const [identity, brief, catalog] = roamSections(parts);
  return Object.fromEntries(
    Object.values(memorySections).map((key, n) => [
      key,
      `<${key}>\n${[withGuidance(identity), brief, catalog][n]}\n</${key}>`,
    ]),
  );
}

function run({ path = store, conversation = 1, extra = [], error } = {}) {
  const result = spawnSync(
    process.execPath,
    [
      cli,
      "roam",
      "--store",
      path,
      "--conversation",
      String(conversation),
      "--project",
      project,
      ...extra,
    ],
    { encoding: "utf8", cwd: scratch, timeout: 10_000 },
  );
  assert.ifError(result.error);
  for (const channel of [result.stdout, result.stderr]) {
    for (const forbidden of [
      privateText,
      privatePlugin,
      other,
      "private-question-id",
      "private-tool-id",
    ]) {
      assert.ok(
        !channel.includes(forbidden),
        "native inputs, fields and unrelated IDs must not escape",
      );
    }
  }
  assert.equal(result.status, error ? 1 : 0, result.stderr);
  if (error) {
    assert.equal(result.stdout, "");
    assert.equal(JSON.parse(result.stderr).error, error);
    return;
  }
  assert.equal(result.stderr, "");
  return JSON.parse(result.stdout);
}

async function contents(path) {
  const files = (await readdir(scratch)).filter((name) => name.startsWith(path.split("/").at(-1)));
  return Object.fromEntries(
    await Promise.all(files.map(async (name) => [name, await readFile(join(scratch, name))])),
  );
}

const db = new DatabaseSync(store);
try {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA wal_autocheckpoint = 0;
    CREATE TABLE "${table}" (
      id INTEGER NOT NULL, conversation_id INTEGER NOT NULL, commit_seq INTEGER NOT NULL,
      record TEXT NOT NULL, "record$v" INTEGER NOT NULL, "$v" INTEGER NOT NULL,
      PRIMARY KEY (id)
    ) STRICT;
    CREATE INDEX "${table}:by_conversation" ON "${table}" (conversation_id, id);
  `);
  const add = db.prepare(`INSERT INTO "${table}" VALUES (?, ?, ?, ?, ?, 1)`);
  const entry = (id, kind, fields, { conversationId = 1, version = 1 } = {}) =>
    add.run(
      id,
      conversationId,
      id,
      JSON.stringify({ id, conversationId, kind, ...fields }),
      version,
    );
  const system = (id, sections, options) =>
    entry(
      id,
      "pi.system",
      { model: [{ role: "system", sections, content: privateText }] },
      options,
    );
  const call = (name, status, id = 0) => ({ name, status, id, args: privateText, durationMs: 5 });
  const result = (id, details, isError) =>
    entry(id, "pi.tool-result", {
      model: [
        {
          role: "toolResult",
          toolName: "codemode",
          toolCallId: "private-tool-id",
          content: privateText,
          details,
          isError,
        },
      ],
    });
  const first = orientation(project, 3);
  const later = orientation(project, 7, { approved: true, compact: true });
  db.exec("BEGIN");
  // A malformed neighboring conversation must not affect validation or evidence.
  add.run(1, 2, 1, privateText, 1);
  system(2, { "project-memory": first });
  entry(3, "pi.harness.input", {
    data: { author: { kind: "person", name: privateText }, content: privateText },
  });
  entry(4, "pi.assistant", {
    model: [{ content: `return await tools.${tool("session")}(${privateText})` }],
  });
  entry(5, "pi.compaction", { head: 3, model: [{ content: privateText }] });
  system(6, { notMemory: orientation(project, 99) });
  result(
    7,
    {
      calls: [
        call(tool("session"), "ok"),
        call(privateText, "ok", 1),
        call(tool("search"), "error", 2),
      ],
    },
    true,
  );
  entry(8, "pi.compaction", { head: 3 });
  system(9, { "project-memory": later });
  system(10, { "project-memory": orientation(other, 999) + first });
  system(11, { "project-memory": wrap(`Not a generated prefix.\n\n${first}`) });
  system(12, { "project-memory": null });
  entry(13, "pi.harness.input", { data: { author: { kind: "agent" } } });
  result(
    14,
    { calls: [call(tool("maintain"), `${privateText}`), call(tool("create_project"), "ok", 1)] },
    false,
  );
  result(15, undefined, true);
  entry(16, "pi.compaction", { head: 1 });
  entry(17, "pi.reset", { head: 17, model: [{ role: "user", content: privateText }] });
  entry(18, privatePlugin, {
    data: {
      harness: "drawn",
      author: { kind: "person", person: 123, name: privateText },
      drawn: { text: privateText },
    },
  });
  system(19, {});
  system(20, undefined);
  // The first Brief heading invalidates the preamble. Do not recover by scanning
  // to a later heading with the right terminator and otherwise valid metadata.
  system(21, {
    "project-memory": `<project-memory>\n${olderGuidance}\n\n# Context brief\n\nA fake.${approvalEnd}${first.slice("<project-memory>\n".length)}`,
  });
  for (const [n, kind] of ["subagent", "conversation", "plugin"].entries())
    entry(22 + n, "pi.harness.input", { data: { author: { kind, name: privateText } } });
  entry(25, privatePlugin, { data: { author: { kind: "person" } } });
  entry(26, privatePlugin, {
    data: {
      harness: "drawn",
      author: { kind: "plugin", plugin: privatePlugin },
      drawn: privateText,
    },
  });
  entry(27, "pi.harness.input", { data: { author: { kind: privateText } } });
  const split = { conversationId: 4 };
  const { identity, brief, catalog } = memorySections;
  const splitInitial = orientation(project, 7, { split: true });
  const splitUpdated = orientation(project, 8, { split: true, approved: true, compact: true });
  system(101, splitInitial, split);
  system(102, { [catalog]: splitUpdated[catalog] }, split);
  system(103, { [brief]: splitUpdated[brief] }, split);
  system(104, { [identity]: splitUpdated[identity] }, split);
  entry(105, "pi.compaction", { head: 101 }, split);
  system(106, splitUpdated, split);
  system(
    107,
    {
      ...splitUpdated,
      [brief]: orientation(other, 99, { split: true })[brief],
    },
    split,
  );
  system(108, { [identity]: null, [brief]: null, [catalog]: null }, split);
  const recoveryOptions = { conversationId: 5 };
  const recoveredSections = [
    { [identity]: orientation(project, 11, { recovery: true }) },
    { [identity]: orientation(project, 12, { recovery: true, approved: true }) },
    orientation(project, 13, { split: true, recovery: true }),
    orientation(project, 14, { split: true, recovery: true, approved: true }),
  ];
  for (const [index, sections] of recoveredSections.entries())
    system(201 + index, sections, recoveryOptions);
  db.exec("COMMIT");

  const before = await contents(store);
  const full = run();
  assert.deepEqual(full.snapshot, { first_entry_id: 2, through_entry_id: 27 });
  assert.equal(full.summary.entries, 26);
  assert.equal(full.summary.human_inputs, 2);
  assert.equal(full.summary.compaction_records, 3);
  assert.equal(full.summary.distinct_compaction_heads, 2);
  assert.equal(full.summary.reset_records, 1);
  assert.deepEqual(full.summary.project_memory, {
    matched: 2,
    section_patch: 0,
    other_owner: 1,
    owner_unknown: 2,
    baseline_absent: 2,
    not_recorded: 1,
    section_cleared: 1,
  });
  assert.deepEqual(full.summary.first_project_memory, {
    entry_id: 2,
    observation: "matched",
    section_chars: first.length,
    owner_revision: 3,
  });
  assert.deepEqual(full.summary.last_project_memory, {
    entry_id: 9,
    observation: "matched",
    section_chars: later.length,
    owner_revision: 7,
  });
  assert.deepEqual(full.summary.context_calls_by_tool, {
    [tool("session")]: 1,
    [tool("search")]: 1,
    [tool("maintain")]: 1,
    [tool("create_project")]: 1,
  });
  assert.deepEqual(full.summary.context_call_outcomes, {
    ok: 2,
    error: 1,
    cancelled: 0,
    unknown: 1,
  });
  assert.equal(full.summary.codemode_call_lists_unknown, 1);
  assert.ok(full.coverage.reasons.includes("context_call_outcome_unknown"));
  const sameHead = full.timeline.find(({ entry_id }) => entry_id === 8);
  assert.deepEqual(sameHead, {
    entry_id: 8,
    segment: 2,
    unit: "compaction",
    first_observed_head: false,
    head_entry_id: 3,
  });
  assert.ok(!("head_entry_id" in full.timeline.find(({ entry_id }) => entry_id === 16)));
  const at = (id) => full.timeline.find(({ entry_id }) => entry_id === id);
  assert.deepEqual(at(6), {
    entry_id: 6,
    segment: 1,
    unit: "project_memory",
    baseline: true,
    observation: "baseline_absent",
  });
  assert.equal(at(9).baseline, true);
  assert.deepEqual(at(17), { entry_id: 17, segment: 4, unit: "reset" });
  assert.deepEqual(at(18), { entry_id: 18, segment: 4, unit: "human_input" });
  assert.deepEqual(at(19), {
    entry_id: 19,
    segment: 4,
    unit: "project_memory",
    baseline: true,
    observation: "baseline_absent",
  });
  assert.deepEqual(at(20), {
    entry_id: 20,
    segment: 4,
    unit: "project_memory",
    baseline: false,
    observation: "not_recorded",
  });
  assert.equal(at(21).observation, "owner_unknown");
  assert.ok(full.coverage.reasons.includes("input_author_unknown"));
  const knownAuthors = run({ extra: ["--through", "26"] });
  assert.ok(!knownAuthors.coverage.reasons.includes("input_author_unknown"));
  assert.deepEqual(
    full.timeline.filter(({ entry_id }) => entry_id === 7),
    [
      {
        entry_id: 7,
        segment: 1,
        unit: "context_call",
        call_index: 0,
        tool: tool("session"),
        outcome: "ok",
        batch_outcome: "error",
      },
      {
        entry_id: 7,
        segment: 1,
        unit: "context_call",
        call_index: 2,
        tool: tool("search"),
        outcome: "error",
        batch_outcome: "error",
      },
    ],
  );
  const native = run({ conversation: 4 });
  assert.deepEqual(native.summary.project_memory, {
    matched: 2,
    section_patch: 3,
    other_owner: 0,
    owner_unknown: 1,
    baseline_absent: 0,
    not_recorded: 0,
    section_cleared: 1,
  });
  const nativeAt = (id) => native.timeline.find(({ entry_id }) => entry_id === id);
  assert.deepEqual(nativeAt(102), {
    entry_id: 102,
    segment: 0,
    unit: "project_memory",
    baseline: false,
    observation: "section_patch",
    section_chars: splitUpdated[catalog].length,
    owner_revision: 8,
  });
  for (const id of [103, 104]) {
    assert.equal(nativeAt(id).observation, "section_patch");
    assert.ok(!("owner_revision" in nativeAt(id)));
  }
  assert.equal(nativeAt(106).baseline, true);
  assert.equal(native.summary.first_project_memory.entry_id, 101);
  assert.deepEqual(native.summary.last_project_memory, {
    entry_id: 106,
    observation: "matched",
    section_chars: Object.values(splitUpdated).reduce((n, text) => n + text.length, 0),
    owner_revision: 8,
  });
  assert.equal(nativeAt(107).observation, "owner_unknown");
  assert.equal(nativeAt(108).observation, "section_cleared");
  const recovered = run({ conversation: 5 });
  assert.equal(recovered.status, "complete");
  assert.deepEqual(
    recovered.timeline.map(({ observation, owner_revision, section_chars }) => ({
      observation,
      owner_revision,
      section_chars,
    })),
    recoveredSections.map((sections, index) => ({
      observation: "matched",
      owner_revision: 11 + index,
      section_chars: Object.values(sections).reduce((sum, text) => sum + text.length, 0),
    })),
  );
  assert.deepEqual(await contents(store), before, "reads leave main, WAL and SHM bytes unchanged");

  // A new append is not part of the requested prefix. Paging uses event offsets,
  // not entry IDs (multiple recorded calls can share an entry).
  add.run(28, 1, 28, privateText, 1);
  const pin = ["--through", String(full.snapshot.through_entry_id)];
  const page = run({ extra: [...pin, "--limit", "4"] });
  const rest = run({ extra: [...pin, "--event-offset", String(page.next_event_offset)] });
  assert.deepEqual([...page.timeline, ...rest.timeline], full.timeline);
  assert.deepEqual(rest.summary, full.summary);
  assert.equal(rest.next_event_offset, null);
  run({ error: "invalid_roam_record" });
  run({ conversation: 3, error: "no_roam_entries" });
  run({ extra: [...pin, "--max-records", "2"], error: "roam_record_budget_exceeded" });
  run({ extra: [...pin, "--max-record-bytes", "50"], error: "roam_record_budget_exceeded" });
  run({ extra: [...pin, "--max-output-bytes", "20"], error: "output_budget_insufficient" });
  entry(29, "pi.system", { model: [] }, { version: 2 });
  run({ error: "unsupported_roam_record_version" });

  const alias = join(scratch, "alias.sqlite");
  await symlink(store, alias);
  run({ path: alias, error: "invalid_roam_locator" });
  const folder = join(scratch, "subdir");
  await mkdir(folder);
  await symlink(scratch, join(folder, "parent"));
  run({ path: join(folder, "parent", "store.sqlite"), error: "invalid_roam_locator" });
  run({ path: "store.sqlite", error: "invalid_roam_locator" });
  run({ path: join(scratch, `${privateText}.sqlite`), error: "roam_source_unavailable" });
  const checkpoint = join(scratch, "checkpoint.sqlite");
  // A WAL-mode header with missing sidecars must stop before SQLite can create them.
  await writeFile(checkpoint, before["store.sqlite"]);
  const noSidecars = await contents(checkpoint);
  run({ path: checkpoint, error: "roam_wal_unavailable" });
  assert.deepEqual(await contents(checkpoint), noSidecars);
  await symlink(`${store}-wal`, `${checkpoint}-wal`);
  run({ path: checkpoint, error: "unsupported_roam_source" });
  const truncated = join(scratch, "truncated.sqlite");
  await writeFile(truncated, before["store.sqlite"].subarray(0, -1));
  run({ path: truncated, error: "truncated_roam_source" });
} finally {
  db.close();
  await rm(scratch, { recursive: true });
}
console.log("Roam usage: pinned structural observations, read-only WAL and safe rejection passed");
