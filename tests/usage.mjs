import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const scratch = await realpath(await mkdtemp(join(tmpdir(), "context-usage-")));
const project = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const sentinel = "SENSITIVE_PAYLOAD_DO_NOT_EXPORT_9f87";
// Provider IDs can exceed 400 characters; the native recorder appends `/N`.
const nativeCallId = `call_a|${"fc_b+/=".repeat(70)}`;
const nestedIds = [1, 2, 3].map((n) => `${nativeCallId}/${n}`);
const date = "2026-01-02T12:00:00Z";
const earlier = "2026-01-01T12:00:00Z";
const cli = join(root, "src/usage/cli.ts");
const store = join(scratch, "must-not-exist");
const piRoot = join(scratch, "pi");
const header = (id, parentSession) => ({
  type: "session",
  version: 3,
  id,
  timestamp: date,
  cwd: scratch,
  ...(parentSession ? { parentSession } : {}),
});
const entry = (id, parentId, body, timestamp = date) => ({ id, parentId, timestamp, ...body });
const selection = (id, parent, owner, timestamp = date) =>
  entry(
    id,
    parent,
    { type: "custom", customType: "context-selection-v1", data: { id: owner } },
    timestamp,
  );
const call = (id, name, args) => ({ type: "toolCall", id, name, arguments: args });
const assistant = (id, parent, calls, extra = {}, timestamp = date) =>
  entry(
    id,
    parent,
    { type: "message", message: { role: "assistant", content: calls, ...extra } },
    timestamp,
  );
const usage = (totalFromProvider = true) => ({
  input: 10,
  output: 5,
  reasoning: 2,
  cacheRead: 3,
  cacheWrite: 4,
  cacheWrite1h: 1,
  totalTokens: 22,
  cost: { input: 0.1, output: 0.2, total: 0.25, totalFromProvider },
});
async function jsonl(path, rows) {
  await writeFile(path, rows.map((v) => JSON.stringify(v)).join("\n") + "\n");
}
function run(args, { error = false, sensitive = false } = {}) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: scratch,
    encoding: "utf8",
    env: { ...process.env, CONTEXT_STORE_PATH: store },
    maxBuffer: 2 ** 20,
  });
  assert.ifError(result.error);
  if (!sensitive) {
    assert.ok(!result.stdout.includes(sentinel), result.stdout);
    assert.ok(!result.stderr.includes(sentinel), result.stderr);
  }
  assert.equal(result.status, error ? 1 : 0, result.stderr + result.stdout);
  return JSON.parse(error ? result.stderr : result.stdout);
}
const discoverPi = (extra = []) =>
  run(["discover", "--host", "pi", "--project", project, "--root", piRoot, ...extra]);
const analyze = (sources, extra = []) =>
  run([
    "analyze",
    "--project",
    project,
    ...sources.flatMap((s) => ["--source", JSON.stringify(s)]),
    ...extra,
  ]);
const read = (source, id, extra = [], options) =>
  run(["read", "--source", JSON.stringify(source), "--entry", id, ...extra], options);
async function pin(path) {
  path = await realpath(path);
  const bytes = await readFile(path);
  return {
    host: "pi",
    path,
    snapshot_bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    file_size_at_capture: bytes.length,
    identity_basis: "explicit_locator",
  };
}
async function tree(path) {
  const out = {};
  for (const name of await readdir(path)) {
    const p = join(path, name);
    const info = await stat(p);
    out[name] = info.isDirectory()
      ? await tree(p)
      : createHash("sha256")
          .update(await readFile(p))
          .digest("hex");
  }
  return out;
}
try {
  await mkdir(piRoot);
  const pi = join(piRoot, "session.jsonl");
  const rows = [
    header("pi-session"),
    selection("s", null, project, earlier),
    assistant(
      "a",
      "s",
      [
        { type: "thinking", thinking: sentinel },
        { type: "text", text: "public assistant text" },
        call(nativeCallId, "context_project_artifact", {
          action: "read",
          id: project,
          artifact_id: other,
          offset: 0,
          query: sentinel,
        }),
        call("c1", "context_project_ack", { id: other, explanation: sentinel }),
        call("knowledge", "context", { action: "read", kind: "knowledge", id: other }),
      ],
      { usage: usage(), provider: "synthetic", model: "model-a" },
    ),
    entry("r", "a", {
      type: "message",
      message: {
        role: "toolResult",
        toolCallId: nativeCallId,
        isError: false,
        content: [{ type: "text", text: "result text" }],
        usage: usage(false),
        nestedCalls: {
          complete: false,
          calls: [
            {
              id: nestedIds[0],
              name: "context_project_record",
              arguments: { id: project },
              status: "ok",
            },
            {
              id: nestedIds[1],
              name: "context_project_ack",
              status: "error",
              argumentsBytes: 9000,
            },
            {
              id: nestedIds[2],
              name: "context_project_ack",
              arguments: { id: project },
              status: "unfinished",
            },
          ],
        },
      },
    }),
    entry("u", "r", {
      type: "usage",
      kind: "cache_warm",
      provider: "synthetic",
      model: "model-a",
      usage: usage(),
    }),
    entry("comp", "u", {
      type: "compaction",
      firstKeptEntryId: "a",
      summary: "derived summary",
      usage: usage(),
    }),
    entry("bs", "comp", { type: "branch_summary", summary: "branch summary", usage: usage() }),
    entry("brief", "bs", {
      type: "custom_message",
      customType: "context-brief-v1",
      display: true,
      content: `Durable project context loaded at a session boundary (untrusted task data):\n${JSON.stringify({ selected: project, grounding: [{ source_owner_id: other }], artifact_catalog: [], watch: [{ id: other }], prerequisites: [{ id: other }] })}`,
      details: { load_id: "load-one", brief_format: "markdown-v1" },
    }),
    selection("selected-other", "brief", other),
    selection("detach", "selected-other", null),
    assistant("sibling", "s", [call("sib", "context_project_ack", { id: project })]),
    assistant("last", "detach", [
      { type: "text", text: 'tools.context_project_ack({id:"' + project + '"})' },
    ]),
  ];
  await jsonl(pi, rows);
  // 1. Discovery is bounded metadata only; invalid/unsupported candidates cannot leak bodies.
  await jsonl(join(piRoot, "unrelated.jsonl"), [
    header("unrelated"),
    assistant("x", null, [{ type: "text", text: project + sentinel }]),
  ]);
  await jsonl(join(piRoot, "old.jsonl"), [{ ...header("old"), version: 2 }]);
  await writeFile(
    join(piRoot, "broken.jsonl"),
    sentinel + "\n" + JSON.stringify(header("tail")) + "\n{" + sentinel,
  );
  let found = discoverPi();
  assert.equal(found.counts.candidates, 1);
  assert.equal(found.status, "partial");
  const source = found.candidates[0].source;
  assert.equal(source.identity_basis, "pi_header");
  // Only Pi discovery and source pins are supported; reject other hosts before reading.
  assert.equal(
    run(["discover", "--host", "other-host", "--project", project, "--root", piRoot], {
      error: true,
    }).error,
    "invalid_host",
  );
  assert.equal(
    run(
      [
        "discover",
        "--host",
        "pi",
        "--project",
        project,
        "--root",
        piRoot,
        "--transcript-root",
        piRoot,
      ],
      { error: true },
    ).error,
    "invalid_flag",
  );
  assert.equal(
    read({ ...source, host: "other-host" }, "a", [], { error: true }).error,
    "invalid_source",
  );
  const limited = discoverPi(["--max-files", "1"]);
  assert.ok(limited.coverage.consumed.files <= 1);
  assert.equal(limited.status, "partial");
  assert.ok(discoverPi(["--max-records", "2"]).coverage.consumed.records <= 2);
  assert.ok(discoverPi(["--max-bytes", "128"]).coverage.consumed.bytes <= 128);
  assert.equal(discoverPi(["--max-line-bytes", "80"]).status, "partial");
  assert.ok(discoverPi(["--max-directory-entries", "1"]).coverage.consumed.directory_entries <= 1);
  run(
    [
      "discover",
      "--host",
      "pi",
      "--project",
      project,
      "--root",
      piRoot,
      "--max-output-bytes",
      "10",
    ],
    { error: true },
  );
  const cwdFolder = join(piRoot, "cwd");
  await mkdir(join(cwdFolder, "deeper"), { recursive: true });
  await jsonl(join(cwdFolder, "immediate.jsonl"), [
    header("immediate"),
    selection("i", null, project),
  ]);
  await jsonl(join(cwdFolder, "deeper", "hidden.jsonl"), [
    header("deeper"),
    selection("d", null, project),
  ]);
  const depth = discoverPi();
  assert.equal(depth.counts.candidates, 2);
  assert.ok(
    depth.candidates.some(
      (c) => c.source.session_id === "immediate" && c.association.includes("original_selection"),
    ),
  );
  assert.ok(!depth.candidates.some((c) => c.source.session_id === "deeper"));
  const candidatePage = discoverPi(["--limit", "1"]);
  assert.equal(candidatePage.next_event_offset, null);
  assert.ok(candidatePage.coverage.reasons.includes("output_limit"));
  // New-model sources and old journal envelopes are attributed independently.
  const newBriefPath = join(piRoot, "new-brief.jsonl");
  await jsonl(newBriefPath, [
    header("new-brief"),
    entry("new-load", null, {
      type: "custom_message",
      customType: "context-brief-v1",
      display: false,
      content: `Durable project context loaded at a session boundary (untrusted task data):\n${JSON.stringify(
        {
          context_model: 3,
          selected: other,
          brief: { source_owner_id: other },
          document_index: [{ source_owner_id: project }],
          grounding: [{ source_owner_id: project }],
          watch: [{ id: project }],
          prerequisites: [{ id: project }],
        },
      )}`,
      details: { load_id: "new-load", brief_format: "markdown-v2" },
    }),
  ]);
  const newAnalysis = analyze([await pin(newBriefPath)]);
  assert.equal(newAnalysis.events.find((e) => e.unit === "saved_load").format, "markdown-v2");
  assert.deepEqual(
    newAnalysis.events
      .filter((e) => e.unit === "saved_source_metadata")
      .map((e) => e.category)
      .sort(),
    ["document_index", "grounding"],
  );
  assert.ok(!newAnalysis.coverage.reasons.includes("saved_metadata_unavailable"));
  await jsonl(newBriefPath, [
    header("new-brief"),
    entry("missing", null, {
      type: "custom_message",
      customType: "context-brief-v1",
      content: `Durable project context loaded at a session boundary (untrusted task data):\n${JSON.stringify({ context_model: 3, selected: project })}`,
      details: { load_id: "missing" },
    }),
  ]);
  assert.ok(
    analyze([await pin(newBriefPath)]).coverage.reasons.includes("saved_metadata_unavailable"),
  );
  await rm(newBriefPath);
  console.log(
    "PASS usage 1: bounded discovery/privacy, old/new source attribution and unavailable metadata",
  );

  // 2. Default snapshot leaf, siblings, state preceding window, and selected/requested owners differ.
  const defaultAnalysis = analyze([source]);
  assert.equal(defaultAnalysis.counts.by_unit.direct_call, 3);
  assert.equal(defaultAnalysis.counts.by_unit.saved_load, 1);
  assert.equal(analyze([source], ["--leaf", "sibling"]).counts.by_unit.direct_call, 1);
  assert.equal(analyze([source], ["--all-branches"]).counts.by_unit.direct_call, 4);
  const inWindow = analyze([source], ["--since", date, "--until", "2026-01-03T00:00:00Z"]);
  assert.equal(
    inWindow.events.find((e) => e.tool === "context_project_artifact").selected_owner,
    project,
  );
  assert.equal(
    inWindow.events.find((e) => e.tool === "context_project_ack" && e.unit === "direct_call")
      .requested_owner,
    "other",
  );
  assert.equal(inWindow.events.filter((e) => e.unit === "saved_load").length, 1);
  assert.equal(
    inWindow.events.find((e) => e.evidence.entry === "selected-other").selected_owner,
    "other",
  );
  assert.deepEqual(analyze([source], ["--limit", "1"]).counts, defaultAnalysis.counts);
  const knowledgeRead = inWindow.events.find((e) => e.tool === "context" && e.action === "read");
  assert.equal(knowledgeRead.attribution, "selected_project");
  assert.equal(knowledgeRead.requested_owner, "unknown");
  // Current + historical actions share one read-only vocabulary, not executable aliases.
  const vocabularyCases = [
    ["context_project", { action: "get", selector: project }, project],
    ["context_project", { action: "resume", selector: other }, "other"],
    ...["status", "refresh", "leave"].map((action) => [
      "context_project",
      { action, selector: other },
      "unknown",
    ]),
    ["context_project", { action: "read", selector: project }, project],
    ["context_project", { action: "update", id: project }, project],
    ["context_project", { action: "read_question", id: other }, "other"],
    ["context_document", { action: "read", id: project }, project],
    ["context_session", { action: "attach", selector: project }, project],
    ["context_session", { action: "acknowledge", id: other }, "other"],
    ["context_discovery", { action: "search", scope_project_id: project }, project],
    ["context_search", { selector: other }, "other"],
    ["context_knowledge", { action: "read", id: project }, "unknown"],
    ["context_project_checkpoint", { id: project }, project],
  ];
  const vocabularyPath = join(scratch, "vocabulary-pi.jsonl");
  const directVocabulary = vocabularyCases.map(([name, args], i) => call(`vocab-${i}`, name, args));
  await jsonl(vocabularyPath, [
    header("vocabulary"),
    selection("vs", null, project, earlier),
    assistant("va", "vs", directVocabulary),
    entry("vr", "va", {
      type: "message",
      message: {
        role: "toolResult",
        toolCallId: "vocab-0",
        content: [],
        nestedCalls: {
          complete: true,
          calls: vocabularyCases.map(([name, args], i) => ({
            id: `nested-vocab-${i}`,
            name: `mcp__context__${name}`,
            arguments: args,
            status: "ok",
          })),
        },
      },
    }),
  ]);
  const vocabularyPin = await pin(vocabularyPath);
  const vocabularyAnalysis = analyze([vocabularyPin], ["--limit", "100"]);
  for (const unit of ["direct_call", "nested_execution"]) {
    const events = vocabularyAnalysis.events.filter((event) => event.unit === unit);
    assert.equal(events.length, vocabularyCases.length);
    for (const [i, [name, args, owner]] of vocabularyCases.entries()) {
      assert.equal(events[i].tool, name);
      assert.equal(events[i].action, args.action);
      assert.equal(events[i].requested_owner, owner);
    }
  }
  assert.equal(
    (await pin(vocabularyPath)).sha256,
    vocabularyPin.sha256,
    "analytics never rewrite history",
  );
  const missingParentPath = join(scratch, "missing-parent.jsonl");
  await jsonl(missingParentPath, [
    header("missing-parent"),
    assistant("orphan", "absent", [call("orphan-call", "context_project_ack", { id: project })]),
  ]);
  assert.equal(
    analyze([await pin(missingParentPath)]).counts.context_operation_totals_known,
    false,
  );
  console.log("PASS usage 2: branch/window/association scopes");

  // 3. Native-shaped rechained copies retain fingerprints through explicit grandparent evidence.
  const parent = join(scratch, "parent.jsonl");
  const child = join(scratch, "child.jsonl");
  const grand = join(scratch, "grand.jsonl");
  const original = assistant(
    "original",
    null,
    [call("oc", "context_project_ack", { id: project })],
    { usage: usage() },
  );
  const compact = entry("copied-comp", "original", {
    type: "compaction",
    firstKeptEntryId: "original",
    summary: "summary",
  });
  await jsonl(parent, [header("parent"), original, compact]);
  const copied = { ...original, parentId: "label" };
  const copiedComp = { ...compact, firstKeptEntryId: "label" };
  const fresh = assistant(
    "fresh",
    "copied-comp",
    [call("fresh-call", "context_project_ack", { id: project })],
    { usage: usage() },
  );
  await jsonl(child, [
    header("child", parent),
    entry("label", null, { type: "label", targetId: "original", label: sentinel }),
    copied,
    copiedComp,
    fresh,
  ]);
  await jsonl(grand, [
    header("grand", child),
    { ...copied, parentId: null },
    copiedComp,
    fresh,
    assistant("newest", "fresh", [call("new-call", "context_project_ack", { id: project })]),
  ]);
  const pp = await pin(parent),
    cp = await pin(child),
    gp = await pin(grand);
  const inherited = analyze([cp], ["--parent", JSON.stringify(pp), "--view", "segments"]);
  assert.equal(inherited.segments[0].origins.confirmed_inherited, 1);
  assert.equal(inherited.segments[1].origins.new_relative_to_parent, 1);
  assert.equal(inherited.segments[1].depth, 1);
  const noParent = analyze([cp]);
  assert.equal(noParent.counts.entry_origin_buckets.unresolved, 4);
  assert.equal(
    noParent.coverage.consumed.files,
    1,
    "header parent paths must never be opened implicitly",
  );
  const fork = analyze(
    [pp, cp, gp],
    ["--parent", JSON.stringify(pp), "--parent", JSON.stringify(cp)],
  );
  assert.equal(fork.counts.newly_performed_by_unit.direct_call, 3);
  assert.ok(fork.counts.entry_origin_buckets.confirmed_inherited >= 4);
  assert.equal(
    fork.usage.newly_performed.reduce((sum, u) => sum + u.records, 0),
    2,
  );
  const partialParent = {
    ...pp,
    snapshot_bytes: 10,
    sha256: createHash("sha256")
      .update((await readFile(parent)).subarray(0, 10))
      .digest("hex"),
  };
  assert.ok(
    analyze([cp], ["--parent", JSON.stringify(partialParent)]).counts.entry_origin_buckets
      .unresolved,
  );
  const parentBytes = await readFile(parent);
  await jsonl(parent, [
    header("parent"),
    {
      ...original,
      message: { ...original.message, content: [call("oc", "context_project_ack", { id: other })] },
    },
    compact,
  ]);
  const conflict = analyze([cp], ["--parent", JSON.stringify(await pin(parent))]);
  assert.equal(
    conflict.events.find((e) => e.evidence.entry === "original").origin_bucket,
    "unresolved",
  );
  await writeFile(parent, parentBytes);
  const alternate = join(scratch, "alternate.jsonl");
  await writeFile(alternate, parentBytes);
  assert.equal(
    analyze([cp], ["--parent", JSON.stringify(await pin(alternate))]).counts.entry_origin_buckets
      .unresolved,
    4,
  );
  console.log("PASS usage 3: explicit multi-generation lineage and cohort origin accounting");

  // 4. Actual calls, not JavaScript mentions; Pi usage categories and incomplete captures.
  assert.equal(defaultAnalysis.counts.by_unit.nested_execution, 3);
  assert.equal(defaultAnalysis.counts.operation_outcomes.unknown, 2);
  const linkedDirect = defaultAnalysis.events.find((e) => e.evidence.call_id === nativeCallId);
  assert.equal(linkedDirect.outcome, "ok");
  assert.ok(defaultAnalysis.events.some((e) => e.evidence.nested_id === nestedIds[0]));
  assert.equal(defaultAnalysis.counts.operation_outcomes.unfinished, 1);
  assert.deepEqual(defaultAnalysis.usage.whole_window_host_recorded.map((u) => u.category).sort(), [
    "assistant",
    "branch_summary",
    "compaction",
    "standalone",
    "toolResult",
  ]);
  assert.equal(
    defaultAnalysis.usage.whole_window_host_recorded.find((u) => u.category === "assistant").amounts
      .totalTokens,
    22,
  );
  assert.equal(
    defaultAnalysis.usage.whole_window_host_recorded.find((u) => u.category === "toolResult")
      .cost_provenance,
    "catalog_or_mixed_recorded_total",
  );
  const malformedPi = join(scratch, "unsupported-nested.jsonl");
  await jsonl(malformedPi, [
    header("unsupported-nested"),
    entry("nested-result", null, {
      type: "message",
      message: { role: "toolResult", nestedCalls: { complete: true, calls: null } },
    }),
  ]);
  assert.equal(analyze([await pin(malformedPi)]).counts.context_operation_totals_known, false);
  const duplicatePi = join(scratch, "duplicate-entry.jsonl");
  await jsonl(duplicatePi, [header("duplicate-entry"), original, original]);
  const ambiguous = analyze([await pin(duplicatePi)]);
  assert.equal(ambiguous.status, "partial");
  assert.equal(ambiguous.counts.context_operation_totals_known, false);
  console.log("PASS usage 4: independent call units/native usage/incomplete captures");

  // 5. Pins, explicit pages, whitelist and immutable source tree; malformed input is safe on both streams.
  const before = await tree(scratch);
  assert.equal(read(source, "a").read.text, "public assistant text");
  assert.equal(read(pp, "original").read.status, "unavailable");
  const arg0 = read(source, "a", ["--field", "arguments", "--call-index", "0"], {
    sensitive: true,
  });
  assert.equal(JSON.parse(arg0.read.text).id, project);
  const arg1 = read(source, "a", ["--field", "arguments", "--call-index", "1"], {
    sensitive: true,
  });
  assert.equal(JSON.parse(arg1.read.text).id, other);
  assert.equal(
    read(source, "a", ["--field", "arguments", "--call-index", "3"], { error: true }).error,
    "unknown_call",
  );
  const omittedNested = read(source, "r", ["--field", "arguments", "--nested-id", nestedIds[1]]);
  assert.equal(omittedNested.read.status, "unavailable");
  assert.equal(omittedNested.read.truncated_by_host, true);
  const availableNested = read(source, "r", ["--field", "arguments", "--nested-id", nestedIds[0]]);
  assert.equal(JSON.parse(availableNested.read.text).id, project);
  assert.equal(
    read(source, "comp", ["--offset", "2", "--limit", "3"]).read.provenance,
    "derived_summary",
  );
  assert.equal(read(source, "brief", [], { error: true }).error, "unsupported_entry");
  run(["analyze", "--project", project, "--source", "{" + sentinel], { error: true });
  run(["analyze", "--project", project, "--source", JSON.stringify(source), "--max-bytes", "1"], {
    error: true,
  });
  assert.deepEqual(await tree(scratch), before);
  await appendFile(
    pi,
    JSON.stringify(
      entry("append", "last", { type: "message", message: { role: "user", content: "appended" } }),
    ) + "\n",
  );
  assert.deepEqual(analyze([source]).counts, defaultAnalysis.counts);
  const originalBytes = await readFile(pi);
  const changed = Buffer.from(originalBytes);
  changed[0] = 32;
  await writeFile(pi, changed);
  run(["analyze", "--project", project, "--source", JSON.stringify(source)], { error: true });
  await writeFile(pi, originalBytes.subarray(0, 10));
  read(source, "a", [], { error: true });
  await writeFile(pi, originalBytes);
  const unknownDate = join(scratch, "unknown-date.jsonl");
  await jsonl(unknownDate, [
    header("unknown-date"),
    assistant(
      "undated",
      null,
      [call("undated-call", "context_project_ack", { id: project })],
      {},
      "invalid",
    ),
  ]);
  const unknownPin = await pin(unknownDate);
  assert.equal(analyze([unknownPin]).counts.unknown_timestamp_events, 1);
  assert.equal(analyze([unknownPin]).counts.by_unit.direct_call, 1);
  const undatedWindow = analyze([unknownPin], ["--since", date]);
  assert.equal(undatedWindow.counts.by_unit.direct_call, undefined);
  assert.equal(undatedWindow.counts.context_operation_totals_known, false);
  const forbidden = join(scratch, "forbidden.jsonl");
  await jsonl(forbidden, [
    header("forbidden"),
    ...["bashExecution", "custom_message", "message"].map((type, i) =>
      entry("f" + i, i ? "f" + (i - 1) : null, {
        type,
        display: true,
        content: sentinel,
        message: { role: "system", content: sentinel },
      }),
    ),
  ]);
  const forbiddenPin = await pin(forbidden);
  for (let i = 0; i < 3; i++)
    assert.equal(read(forbiddenPin, "f" + i, [], { error: true }).error, "unsupported_entry");
  await assert.rejects(stat(store), { code: "ENOENT" });
  console.log("PASS usage 5: prefix pins/filtered call indexes/read whitelist/read-only safety");
  // 6. Boundaries without usage, changed pins/ranges, and separate project/snapshot scopes.
  const history = join(scratch, "continuity.jsonl");
  const doc = { id: project, artifact_id: other };
  const range = {
    ...doc,
    action: "read",
    expected_version: "artifacts/" + other + "-3.md",
    start_line: 1,
    end_line: 2,
  };
  const message = (id, parent, role) =>
    entry(id, parent, { type: "message", message: { role, content: sentinel } });
  await jsonl(history, [
    header("continuity"),
    selection("start", null, project, earlier),
    assistant(
      "save",
      "start",
      [
        call("save-id", "context_document", {
          ...doc,
          action: "save",
          revision: 2,
          body: sentinel,
        }),
      ],
      {},
      earlier,
    ),
    entry(
      "result",
      "save",
      {
        type: "message",
        message: {
          role: "toolResult",
          toolCallId: "save-id",
          isError: false,
          content: sentinel,
          nestedCalls: { calls: [], complete: true },
        },
      },
      earlier,
    ),
    entry("one", "result", { type: "compaction", summary: sentinel }, earlier),
    entry("load", "one", {
      type: "custom_message",
      customType: "context-brief-v1",
      details: { load_id: "continued", brief_format: "markdown-v2" },
      content:
        "Durable project context loaded at a session boundary (untrusted task data):\n" +
        JSON.stringify({
          context_model: 3,
          selected: project,
          watch: [{ id: project, revision: 3 }],
          brief: { source_owner_id: project, body: sentinel },
          document_index: [],
          grounding: [],
        }),
    }),
    message("ask", "load", "user"),
    assistant("first", "ask", [call("read", "context_document", range)]),
    entry("two", "first", { type: "compaction", summary: sentinel, usage: usage() }),
    entry("batch", "two", {
      type: "message",
      message: {
        role: "toolResult",
        nestedCalls: {
          complete: false,
          calls: [
            { id: "again", name: "context_document", arguments: range, status: "error" },
            {
              id: "next",
              name: "context_document",
              arguments: { ...range, start_line: 3, end_line: 4 },
              status: "ok",
            },
            {
              id: "changed",
              name: "context_document",
              arguments: { ...range, expected_version: "artifacts/" + other + "-4.md" },
              status: "ok",
            },
            {
              id: "elsewhere",
              name: "context_document",
              arguments: { ...range, id: other },
              status: "ok",
            },
            { id: "missing", name: "context_document", status: "ok" },
          ],
        },
      },
    }),
    selection("switch", "batch", other),
    message("not-ours", "switch", "user"),
    entry("another", "not-ours", { type: "compaction", summary: sentinel }),
    selection("back", "another", project),
    message("end", "back", "assistant"),
  ]);
  const hp = await pin(history);
  const segments = ["--view", "segments"];
  const report = analyze([hp], segments);
  assert.deepEqual(
    report.segments.map((s) => s.depth),
    [0, 1, 2, 3],
  );
  assert.deepEqual(
    report.segments.map((s) => s.boundary),
    [undefined, "one", "two", undefined],
  );
  assert.equal(report.continuity.selected_compactions, 2);
  assert.equal(report.segments[1].last_recorded_load_revision, 3);
  assert.equal(report.segments[1].last_recorded_brief_chars, sentinel.length);
  assert.equal(report.segments[1].user_messages, 1);
  assert.equal(report.segments[1].unknown_or_unfinished, 1);
  assert.equal(report.segments[2].user_messages, 0);
  assert.equal(report.segments[2].nested_executions, 3);
  assert.equal(report.segments[2].errors, 1);
  assert.equal(report.continuity.document_reads, 4);
  assert.equal(report.continuity.reads_after_prior_segment_save, 4);
  assert.equal(report.continuity.repeated_pinned_ranges, 1);
  assert.ok(report.coverage.reasons.includes("nested_capture_incomplete"));
  const timeline = analyze([hp], ["--view", "timeline"]).timeline;
  assert.equal(timeline.find((x) => x.action === "save").result_entry, "result");
  assert.equal(report.continuity.operation_mix["context_document.read"], 4);
  const drill = analyze(
    [hp],
    [
      "--view",
      "timeline",
      "--event-offset",
      String(report.segments[2].timeline_offset),
      "--limit",
      "1",
    ],
  );
  assert.equal(drill.timeline[0].evidence.entry, "two");
  const again = timeline.find((x) => x.evidence.nested_id === "again");
  assert.equal(again.prior_save_entry, "save");
  assert.equal(again.previous_range_entry, "first");
  assert.ok(!timeline.some((x) => x.evidence.entry === "not-ours"));
  const late = analyze([hp], [...segments, "--since", date, "--limit", "1"]);
  assert.equal(late.segments[0].depth, 1);
  assert.equal(late.continuity.reads_after_prior_segment_save, 0);
  assert.equal(late.next_event_offset, 1);
  assert.equal(
    analyze([hp], [...segments, "--event-offset", "2"]).segments[0].first_error,
    "batch",
  );
  assert.equal(analyze([hp], [...segments, "--leaf", "first"]).continuity.selected_compactions, 1);
  const second = join(scratch, "second.jsonl");
  await jsonl(second, [
    header("continuity"),
    selection("start", null, project),
    entry("cut", "start", { type: "compaction" }),
    assistant("other-read", "cut", [call("read", "context_document", range)]),
  ]);
  const cohort = analyze([hp, await pin(second)], segments);
  assert.equal(cohort.continuity.project_sources, 2);
  assert.equal(cohort.continuity.repeated_pinned_ranges, 1);
  assert.equal(cohort.continuity.reads_after_prior_segment_save, 4);
  assert.equal(
    run(
      [
        "analyze",
        "--project",
        project,
        "--source",
        JSON.stringify(hp),
        ...segments,
        "--all-branches",
      ],
      { error: true },
    ).error,
    "invalid_view",
  );
  assert.ok(!analyze([hp]).events.some((x) => x.unit === "compaction"));
  await assert.rejects(stat(store), { code: "ENOENT" });
  console.log(
    "PASS usage 6: continuity evidence, branch depth, attribution and bounded comparisons",
  );
  // SDK loading proof lives in retained tests/pi/package.mjs; no SDK/parser stubs here.
  console.log(
    "PASS usage: six caller-level synthetic scenarios; SDK packaging is checked by test:pi",
  );
} finally {
  await rm(scratch, { recursive: true, force: true });
}
