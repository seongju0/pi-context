import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx, Workspace } from "@earendil-works/pi-roam/v1";
import {
  owner,
  TEST_MODEL_PROVIDER,
  testHarness,
  testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import type { HeldThing } from "@earendil-works/pi-roam/v1/worker/harness";
import { Memory } from "../../src/roam/contract.ts";
import { literalBlock, renderOrientation } from "../../src/core/projects/brief.ts";
import { distill } from "../../src/core/projects/distill.ts";
import { orientationBundle, type OrientationBundle } from "../../src/core/projects/session.ts";
import { piOrientationPresentation } from "../../src/pi/orientation.ts";
import { renderRoamOrientation, renderRoamSections } from "../../src/roam/reads.ts";
import { memorySections } from "../../src/roam/prompt-format.ts";
import { memoryPatches, shownMemory, untagMemory } from "./prompt-fixture.ts";
import { distillationFixture } from "../core/fixtures/distill.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const documentTool = "seongju__pi_context__memory__document";

function previousRoamOrientation(bundle: OrientationBundle) {
  return renderOrientation(bundle, {
    omitDirectory: true,
    compactMetadata: true,
    documentMetadata: ({ read, ...fields }) =>
      read.id === bundle.selected
        ? {
            ...fields,
            read: {
              tool: documentTool,
              input: { id: read.artifact_id, version: read.expected_version },
            },
          }
        : fields,
  });
}

function assertFactoredOrientation(markdown: string, bundle: OrientationBundle, split = false) {
  const previous = previousRoamOrientation(bundle);
  assert.ok(
    markdown.length < previous.markdown.length * 0.95,
    "many topics yield material savings over compact JSON",
  );
  const index = markdown.slice(
    markdown.indexOf("## Document index"),
    markdown.indexOf("\n\n## Direct-source grounding"),
  );
  const json = (text: string) =>
    [...text.matchAll(/^(`{3,})json\n([^\n]+)\n\1$/gm)].map(([, , value]) => JSON.parse(value));
  const [legend, ...indexRecords] = json(index);
  const { document_defaults, document_read } = legend;
  assert.equal(document_read.tool, documentTool);
  assert.equal(
    markdown.split(documentTool).length,
    split ? 3 : 2,
    "one index mapping and, in split orientation only, one standalone Brief read hint",
  );
  function readInput(record: Record<string, unknown>) {
    return Object.fromEntries(
      Object.entries<string>(document_read.input_fields).map(([arg, field]) => [
        arg,
        record[field],
      ]),
    );
  }
  const docs = indexRecords.map((record) => ({ ...document_defaults, ...record }));
  const expected = bundle.document_index.map(({ title, description, read: _, ...fields }) => {
    assert.ok(
      index.includes(`Title\n\n${literalBlock(title)}\n\nPurpose\n\n${literalBlock(description)}`),
    );
    return fields;
  });
  assert.deepEqual(docs, expected, "all descriptor fields, exceptions and order round-trip");
  for (const doc of json(markdown).filter((record) => record.artifact_id && record.version)) {
    if (split && doc.artifact_id === bundle.brief.artifact_id) {
      assert.deepEqual(doc.read, { tool: documentTool, input: readInput(doc) });
    } else assert.equal(doc.read, undefined, "including foreign descriptors");
    if ((doc.source_owner_id ?? document_defaults.source_owner_id) === bundle.selected)
      assert.deepEqual(readInput(doc), { id: doc.artifact_id, version: doc.version });
  }
  const contexts = json(markdown).filter((record) => record.context_refs);
  const ownerRefs = contexts[0].context_refs.map(
    ({ from_document, ...ref }: { from_document?: number }) => {
      if (from_document === undefined) return ref;
      const { reference_id, source_owner_id, artifact_id, reason, origin } =
        docs[from_document - 1];
      return {
        ...ref,
        id: reference_id,
        source_owner_id,
        artifact_id,
        reason,
        ...(origin ? { origin } : {}),
      };
    },
  );
  assert.ok(contexts[0].context_refs.some((ref: object) => "from_document" in ref));
  assert.deepEqual(
    ownerRefs,
    bundle.project.context.context_refs,
    "linked, hidden and grounding refs retain every field and their order",
  );
  for (const [n, source] of bundle.grounding.entries())
    assert.deepEqual(contexts[n + 1].context_refs, source.context.context_refs);
  return {
    indexChars: index.length,
    tool: document_read.tool as string,
    inputFor: (id: string) => {
      const record = indexRecords.find(({ artifact_id }) => artifact_id === id);
      assert.ok(record);
      return readInput(record);
    },
  };
}

test("Code Mode distills only rendered orientation and leaves the store and selection unchanged", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-context-distill-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "roam-fixture.sqlite");
  process.env.CONTEXT_STORE_PATH = process.env.PI_CONTEXT_ROAM_FIXTURE = path;
  const {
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
  } = await distillationFixture(path);
  const small = await orientationBundle(path, other.todo.id);
  assert.equal(small.document_index.length, 1);
  const foreignOnly = renderRoamOrientation(small).text;
  assert.ok(foreignOnly.length <= previousRoamOrientation(small).markdown.length);
  assert.doesNotMatch(foreignOnly, /Topic capacity:/);
  const unindexed = renderRoamOrientation({ ...small, document_index: [] }).text;
  const briefRecord = [...unindexed.matchAll(/^(`{3,})json\n([^\n]+)\n\1$/gm)]
    .map(([, , value]) => JSON.parse(value))
    .find(({ artifact_id }) => artifact_id === small.brief.artifact_id);
  assert.deepEqual(briefRecord?.read, {
    tool: documentTool,
    input: { id: small.brief.artifact_id, version: small.brief.version },
  });
  const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
  try {
    const h = await testHarness(server, { plugins: [root] }, ctx);
    try {
      const principal = await owner(server, ctx);
      const { thing } = await server.host.root(
        async (c) =>
          (await c.get(Workspace, { workspace: h.workspace })).makeThing!(
            { kind: Memory.name, name: "Synthetic", input: { allowMaintenanceAndCreation: true } },
            c,
          ),
        ctx,
        { principal },
      );
      const held = (await h.held(
        thing,
        (held) => held.granted.has("use"),
        ctx,
      )) as unknown as HeldThing<typeof Memory>;
      const runNative = async (tool: string, args: object) => {
        h.respond([
          fauxAssistantMessage(
            [
              fauxToolCall("codemode", {
                code: `return await tools[${JSON.stringify(tool)}](${JSON.stringify(args)})`,
              }),
            ],
            { stopReason: "toolUse" },
          ),
          fauxAssistantMessage([fauxText("ok")]),
        ]);
        assert.equal((await h.ask("Inspect synthetic memory", ctx)).status, "done");
        return h.results().at(-1)!.text;
      };
      const run = (tool: string, args: object) =>
        runNative(`seongju__pi_context__memory__${tool}`, args);
      const result = (raw: string) => {
        assert.ok(raw.includes("{"), raw);
        return JSON.parse(raw.slice(raw.indexOf("{")));
      };
      const json = async (tool: string, args: object) => result(await run(tool, args));
      const inspect = () => json("distill", { action: "inspect" });
      assert.match(await run("distill", { action: "inspect" }), /Attach a project first/);
      const searchEvidence = () => json("search", { query: hiddenBody });
      await json("session", { action: "attach", id: other.todo.id });
      assert.equal((await searchEvidence()).results[0].owner_id, project);
      const attached = await json("session", { action: "attach", id: project });
      assert.equal((await searchEvidence()).results[0].artifact_id, drop.artifact_id);
      const snapshot = readFileSync(path);
      const before = await inspect();
      assert.equal(before.project, project);
      assert.equal(before.revision, revision);
      assert.equal(before.footprint.brief_body_chars, originalBody.length + 1);
      assert.equal(
        before.footprint.direct_source_brief_body_chars,
        (await orientationBundle(path, other.todo.id)).brief.body.length,
      );
      assert.ok(before.footprint.review_cue_chars > 0);
      const injected = () =>
        [
          untagMemory(h, "identity").slice(untagMemory(h, "identity").indexOf("# Context brief")),
          untagMemory(h, "brief"),
          untagMemory(h, "catalog"),
        ].join("");
      const prompt = injected();
      const cueStart = prompt.indexOf("\n\n## Context maintenance review");
      assert.equal(before.footprint.orientation_chars, cueStart);
      assert.equal(before.footprint.review_cue_chars, prompt.length - cueStart);
      assert.equal(before.footprint.total_chars, prompt.length);
      const original = await orientationBundle(path, project);
      const catalogCapacity = untagMemory(h, "catalog").match(/^Topic capacity:.*$/gm);
      assert.equal(catalogCapacity?.length, 1);
      assert.match(
        catalogCapacity[0],
        /^Topic capacity: Document 1, Document 3, Document 5 \(\+1 more\)\./,
      );
      assert.ok(catalogCapacity[0].length < 300, "near-capacity catalogs get one bounded note");
      assert.match(
        catalogCapacity[0],
        /prefer revising in place; propose distilling or splitting only for a clear reason/,
      );
      assert.doesNotMatch(prompt, /Topic body secret marker|Original evidence behind the cleanup/);
      const stableBrief = h.sections().get(memorySections.brief)!;
      assert.doesNotMatch(stableBrief, /Topic capacity:/);
      const { durable } = await h.harness(ctx);
      const conversation = await durable.root(ctx);
      const entries = async () => (await conversation.context(ctx)).entries;
      const tail = async () => (await entries()).at(-1)!.id;
      const unchanged = await tail();
      h.respond([fauxAssistantMessage([fauxText("ok")])]);
      assert.equal((await h.ask("No change to synthetic memory", ctx)).status, "done");
      assert.deepEqual(memoryPatches(await entries(), unchanged), []);
      const cli = distill(original, { action: "inspect" }, piOrientationPresentation);
      assert.ok(cli.action === "inspect");
      const { footprint: cliFootprint, ...cliInspect } = cli;
      const { footprint: roamFootprint, ...roamInspect } = before;
      assert.deepEqual(cliInspect, roamInspect, "same project, pins, ranking and protected counts");
      assert.equal(cliFootprint.brief_body_chars, roamFootprint.brief_body_chars);
      assert.equal(
        cliFootprint.direct_source_brief_body_chars,
        roamFootprint.direct_source_brief_body_chars,
      );
      assert.notEqual(
        cliFootprint.total_chars,
        roamFootprint.total_chars,
        "host-specific presentation",
      );
      const { tool, inputFor, indexChars } = assertFactoredOrientation(
        prompt.slice(0, cueStart),
        original,
        true,
      );
      const legacy = await held.ref.prompt!({ project }, ctx);
      assert.equal(
        legacy,
        renderRoamOrientation(original).text,
        "legacy RPC still returns one string",
      );
      assertFactoredOrientation(legacy, original);
      assert.equal(
        renderRoamSections({ ...original, document_index: [] }).sections[1],
        untagMemory(h, "brief"),
        "removing enough entries to turn off index factoring cannot change the Brief section",
      );
      assert.equal(before.footprint.document_index_chars, indexChars);
      const excerptLimit = hiddenBody.length + 1;
      assert.equal(
        result(await runNative(tool, { ...inputFor(drop.artifact_id), limit: excerptLimit })).body,
        `${hiddenBody}\n`,
      );

      // A single owner entry stays plain. Both boundary sizes use the committed descriptor
      // and inline pin; at 95,000 only the index note changes the baseline rendering.
      for (const [pin, chars] of [
        [bodyOnly, 94_999],
        [drop, 95_000],
      ] as const) {
        const entry = original.document_index.find(
          ({ artifact_id }) => artifact_id === pin.artifact_id,
        )!;
        assert.equal(entry.chars, chars);
        const oneTopic = { ...original, document_index: [entry], grounding: [] };
        const plain = renderRoamSections(oneTopic);
        const baseline = previousRoamOrientation(oneTopic);
        const catalog = plain.sections[2];
        assert.doesNotMatch(catalog, /"document_defaults"/, "one entry renders without factoring");
        const note = catalog.match(/^Topic capacity:.*\n\n/m)?.[0];
        if (chars === 95_000) assert.match(note ?? "", /^Topic capacity: Document 1\./);
        else assert.equal(note, undefined);
        assert.equal(
          plain.footprint.document_index_chars,
          baseline.documentIndexChars + (note?.length ?? 0),
        );
        const descriptor = catalog.slice(catalog.indexOf("### Document 1\n"));
        assert.ok(
          descriptor.includes(
            JSON.stringify({
              tool: documentTool,
              input: { id: pin.artifact_id, version: pin.expected_version },
            }),
          ),
        );
      }

      // The review cue uses the compact result including the capacity note.
      const charsAtThreshold = original.brief.body.length + 48_000 - cueStart;
      for (const chars of [charsAtThreshold - 1, charsAtThreshold]) {
        const body = "a".repeat(chars - 1) + "\n";
        const adjusted = { ...original, brief: { ...original.brief, body, chars } };
        assert.ok(previousRoamOrientation(adjusted).markdown.length >= 48_000);
        const { footprint } = renderRoamSections(adjusted);
        assert.equal(footprint.orientation_chars, 48_000 + chars - charsAtThreshold);
        assert.equal(footprint.review_cue_chars > 0, chars === charsAtThreshold);
      }
      assert.equal(before.optional_topic_count, 15);
      assert.equal(before.optional_topics.length, 12);
      assert.equal(before.optional_topics[0].artifact_id, drop.artifact_id);
      assert.equal(before.optional_topics[1].artifact_id, shorten.artifact_id);
      assert.deepEqual(before.protected_index_entries, {
        required_owner: 1,
        external: 1,
        archive: 1,
      });
      for (const excluded of [bodyOnly, required, archive, external, hidden, retired])
        assert.ok(
          !before.optional_topics.some(
            (entry: { artifact_id: string }) => entry.artifact_id === excluded.artifact_id,
          ),
        );
      assert.doesNotMatch(
        JSON.stringify(before),
        /Original decision marker|Topic body secret marker|Large but redundant descriptor/,
      );

      const body = `\n  Replacement draft marker. Read retained evidence in artifact ${drop.artifact_id} (reviewed version ${drop.expected_version}).\n\`\`\`\`\`\n  `;
      const description = "Canonical decision and rationale";
      const replacement = { action: "replace_brief", ...before.brief, body };
      const compact = { action: "shorten_description", ...shorten, description };
      const onDemand = { action: "on_demand", ...drop };
      const proposal = {
        action: "preview",
        project,
        revision,
        changes: [replacement, compact, onDemand],
      };
      const estimate = await json("distill", proposal);
      assert.deepEqual(estimate.before, before.footprint);
      assert.match(estimate.estimate_limits, /only the attached project's orientation/);
      assert.match(
        estimate.estimate_limits,
        /active index and ordinary Roam search here and in referencing projects/,
      );
      assert.match(estimate.estimate_limits, /full artifact ID in the discoverable Brief/);
      assert.match(estimate.estimate_limits, /version is provenance and can go stale/);
      assert.equal(estimate.after.brief_body_chars, body.trim().length + 1);
      assert.equal(estimate.after.review_cue_chars, 0);
      assert.equal(
        estimate.savings_chars,
        estimate.before.total_chars - estimate.after.total_chars,
      );
      assert.doesNotMatch(
        JSON.stringify(estimate),
        /Replacement draft marker|Canonical decision and rationale|Original decision marker/,
      );
      const bigger = await json("distill", {
        ...proposal,
        changes: [{ ...replacement, body: "🧪".repeat(30_000) }],
      });
      assert.ok(bigger.savings_chars < 0);
      assert.doesNotMatch(bigger.estimate_limits, /Hiding removes/);
      for (const [bad, error] of [
        [{ project: other.todo.id }, /attached project ID/],
        [{ revision: revision - 1 }, /Stale project revision/],
        [{ changes: [{ ...onDemand, expected_version: "stale" }] }, /Stale document version/],
        [{ changes: [onDemand, onDemand] }, /at most one change/],
        [{ changes: [{ ...replacement, body: " \n " }] }, /nonblank replacement/],
        [
          { changes: [{ ...compact, description: "Long".repeat(200) }] },
          /shorter than the current/,
        ],
        [{ changes: [{ ...onDemand, ...required }] }, /Required topics/],
        ...[archive, external, hidden, retired].map(
          (target) =>
            [{ changes: [{ ...onDemand, ...target }] }, /currently indexed owner topic/] as const,
        ),
        [{ action: "apply", changes: [] }, /action: expected one of \["inspect","preview"\]/],
        [{ changes: Array(13).fill(onDemand) }, /changes:.*12/],
      ] as const)
        assert.match(await run("distill", { ...proposal, ...bad }), error);
      assert.deepEqual(await json("session", { action: "status" }), attached);
      assert.deepEqual(await inspect(), before);
      assert.deepEqual(readFileSync(path), snapshot);

      // Apply separately in the fixture using the existing adapter, then measure actual injection.
      const beforeTopic = await tail();
      const first = await json("maintain", { ...compact, action: "save", project, revision });
      assert.equal(first.saved, true);
      const catalog = h.sections().get(memorySections.catalog)!;
      assert.deepEqual(memoryPatches(await entries(), beforeTopic), [
        { [memorySections.catalog]: catalog },
      ]);
      assert.equal(h.sections().get(memorySections.brief), stableBrief);
      assert.ok(catalog.includes(first.version), "topic patch carries the new pin");
      const legacyUpdated = renderRoamOrientation(await orientationBundle(path, project)).text;
      const legacyPrefix = untagMemory(h, "identity").indexOf("# Context brief");
      const legacyTopicChars =
        legacyUpdated.length + legacyPrefix + "<project-memory>\n\n</project-memory>".length;
      const baselineChars = Object.values(shownMemory(h)).reduce(
        (sum, value) => sum + value.length,
        0,
      );
      t.diagnostic(
        `Synthetic topic-only save: ${catalog.length} native patch chars vs ${legacyTopicChars} legacy monolith chars; ${baselineChars} chars for all current native memory sections (UTF-16, with tags/guidance).`,
      );

      const beforeBrief = await tail();
      const second = await json("maintain", {
        ...replacement,
        action: "save",
        project,
        revision: first.revision,
      });
      const updatedBrief = h.sections().get(memorySections.brief)!;
      assert.notEqual(updatedBrief, stableBrief);
      assert.ok(updatedBrief.includes(second.version));
      assert.ok(updatedBrief.includes(body.trim()));
      assert.deepEqual(memoryPatches(await entries(), beforeBrief), [
        {
          [memorySections.brief]: updatedBrief,
          [memorySections.catalog]: h.sections().get(memorySections.catalog)!,
        },
      ]);
      const beforeHide = await tail();
      const third = await json("maintain", {
        action: "set_context_state",
        project,
        revision: second.revision,
        hide: [drop.artifact_id],
        reason: "Synthetic approved cleanup; owning evidence is retained",
      });
      assert.equal(third.saved, true);
      const after = await inspect();
      assert.deepEqual(after.footprint, estimate.after);
      assert.equal(injected().length, estimate.after.total_chars);
      assert.match(
        untagMemory(h, "catalog"),
        /^Topic capacity: Document 2, Document 4, Document 15\./m,
      );
      assert.deepEqual(memoryPatches(await entries(), beforeHide), [
        { [memorySections.catalog]: h.sections().get(memorySections.catalog)! },
      ]);
      assert.equal(h.sections().get(memorySections.brief), updatedBrief);
      assert.ok(
        !after.optional_topics.some(
          (entry: { artifact_id: string }) => entry.artifact_id === drop.artifact_id,
        ),
      );
      assert.deepEqual((await searchEvidence()).results, []);
      const pointer = (await json("search", { query: "Read retained evidence" })).results[0];
      assert.equal(pointer.artifact_id, brief.id);
      const [, id, version] = pointer.excerpt.match(/artifact (\S+) \(reviewed version ([^)]+)\)/);
      assert.equal(
        (await json("document", { id, version, limit: excerptLimit })).body,
        `${hiddenBody}\n`,
      );
      assert.match(await run("distill", proposal), /Stale project revision/);
      await json("session", { action: "attach", id: other.todo.id });
      assert.deepEqual((await searchEvidence()).results, []);
      await json("session", { action: "attach", id: project });
      rmSync(path);
      const missing = await run("distill", { action: "inspect" });
      assert.match(missing, /Cannot inspect project memory/);
      assert.doesNotMatch(missing, /roam-fixture\.sqlite/);
      assert.equal(existsSync(path), false);
    } finally {
      await h.close(ctx);
    }
  } finally {
    await server.close(ctx);
  }
});
