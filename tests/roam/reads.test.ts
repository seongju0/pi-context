import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  BACKGROUND_CONTEXT as ctx,
  until,
  callerKeyOf,
  Workspace,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import {
  testServer,
  testHarness,
  owner,
  person,
  TEST_MODEL_PROVIDER,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Memory, Panel } from "../../src/roam/contract.ts";
import { memorySections } from "../../src/roam/prompt-format.ts";
import { memoryPatches, memoryText, shownMemory, untagMemory } from "./prompt-fixture.ts";
import { latePublication } from "../core/fixtures/late-publication.ts";
import { writeReference } from "../../src/core/links/links.ts";
import { saveArtifact } from "../../src/core/projects/artifacts.ts";
import { orientationBundle } from "../../src/core/projects/session.ts";
import { create } from "../../src/core/projects/storage.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("Roam reads a core fixture through Code Mode and restores the prompt after restart and compaction", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-context-roam-"));

  try {
    const path = join(dir, "roam-fixture.sqlite");
    process.env.CONTEXT_STORE_PATH = process.env.PI_CONTEXT_ROAM_FIXTURE = path;
    const title = "Synthetic continuity 7824";
    const row = await create(path, "project", title, "Exercise the adapter");
    const neighbor = await create(path, "project", "Synthetic continuity alternate", "Other owner");
    const topicStart = "Secret topic wording only in a document\n";
    const oldApproval = "The pilot approved automatic publication of public reports.";
    const topic = await saveArtifact(path, row.todo.id, row.todo.revision, {
      title: "Design notes",
      description: "Detailed rules",
      kind: "design",
      lifecycle: "current",
      required: false,
      body: topicStart + "x".repeat(49_000),
    });
    const brief = topic.documents.find((d) => d.role === "brief")!;
    const updated = await saveArtifact(path, row.todo.id, topic.todo.revision, {
      id: brief.id,
      expected_version: brief.current_version,
      body: `Use the agreed scope, not the prototype. ${oldApproval}`,
    });
    const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
    const h = await testHarness(server, { plugins: [root] }, ctx).catch(async (error) => {
      await server.close(ctx);
      throw error;
    });
    try {
      const principal = await owner(server, ctx);
      const workspace = h.workspace;
      const privacy = (value: boolean, workspace = h.workspace) =>
        server.host.root(
          async (c) => {
            const here = await c.get(Workspace, { workspace });
            await here.setPrivate!({ private: value }, c);
          },
          ctx,
          { principal },
        );
      await privacy(false);
      const parent = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
      const enable = (
        workspace = parent,
        input: object = { allowMaintenanceAndCreation: true },
        maker = principal,
      ) =>
        server.host.root(
          async (c) => {
            const here = await c.get(Workspace, { workspace });
            return here.makeThing!({ kind: Memory.name, name: "Fixture", input }, c);
          },
          ctx,
          { principal: maker },
        );
      await assert.rejects(enable(parent, {}));
      await assert.rejects(enable(parent, { allowLocalReads: true }));
      await assert.rejects(enable(parent, { allowMaintenance: true }));
      await assert.rejects(enable(parent, { allowMaintenanceAndCreation: false }));
      const { thing } = await enable();
      await h.held(thing, (held) => held.granted.has("use"), ctx);
      const script = (code: string) => [
        fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
        fauxAssistantMessage([fauxText("Done")]),
      ];
      const call = (tool = "project", args: object = { query: "continuity" }) =>
        script(`return await tools.seongju__pi_context__memory__${tool}(${JSON.stringify(args)})`);
      const run = async (tool: string, args: object) => {
        h.respond(call(tool, args));
        assert.equal((await h.ask("Use memory", ctx)).status, "done");
        return h.results().at(-1)!.text;
      };
      const read = async (tool: string, args: object) => {
        const text = await run(tool, args);
        assert.ok(text.includes("{"), text);
        return JSON.parse(text.slice(text.indexOf("{")));
      };
      const discover = await read("project", { query: "continuity" });
      assert.equal(discover.items.length, 2);
      assert.deepEqual(await read("session", { action: "status" }), {
        selected: null,
        generation: 0,
      });
      assert.equal(memoryText(h), undefined);
      assert.match(await run("search", { query: "wording" }), /Attach a project first/);
      const attach = { action: "attach", id: row.todo.id };
      await h.host.root(
        async (c) => {
          const view = await c.get(Panel, { session: h.session });
          assert.equal(await until(view.setting!, () => true, c), thing);
          const target = { setting: thing, generation: 0 };
          assert.equal((await until(view.attachment!, () => true, c))!.project, null);
          const attached = until(view.attachment!, (value) => value.project === row.todo.id, c);
          const result = await read("session", attach);
          assert.equal((await attached)!.generation, result.generation);
          assert.equal(
            await view.inspect!({ ...target, generation: result.generation }, c),
            row.todo.title,
          );
          await assert.rejects(view.inspect!(target, c));
        },
        ctx,
        { principal },
      );
      const selected = await read("session", attach);
      assert.equal(selected.selected, row.todo.id);
      assert.equal(selected.revision, updated.todo.revision);
      assert.deepEqual(await read("session", attach), selected);
      const injected = memoryText(h)!;
      assert.match(injected, /Use the agreed scope/);
      assert.match(injected, /Design notes/);
      assert.doesNotMatch(injected, /"context_document"|Context maintenance review/);
      const topicPin = (text: string) =>
        [...text.matchAll(/```json\n([^\n]+)\n```/g)]
          .map((match) => JSON.parse(match[1]))
          .find((record) => record.artifact_id === topic.artifact_id);
      const descriptor = topicPin(injected);
      assert.ok(descriptor, "topic metadata is fenced, compact JSON");
      assert.ok(descriptor.chars > 48_000, "topic length does not count toward the review cue");
      assert.equal(
        (
          await read("document", {
            id: descriptor.artifact_id,
            version: descriptor.version,
            limit: topicStart.length,
          })
        ).body,
        topicStart,
      );
      assert.doesNotMatch(
        injected,
        /Secret topic wording|alternate|roam-fixture.sqlite|"directory"/,
      );
      assert.ok(!injected.includes(dir));
      assert.match(
        await run("session", { action: "attach", id: "0".repeat(36) }),
        /Project unavailable/,
      );
      assert.deepEqual(await read("session", { action: "status" }), selected);
      const first = await read("search", { query: "the", limit: 1 });
      assert.ok(first.next_cursor);
      const second = await read("search", { query: "the", cursor: first.next_cursor });
      assert.ok(second.results.length);
      assert.match(
        await run("search", { query: "different", cursor: first.next_cursor }),
        /restart without cursor/,
      );
      const hits = await read("search", { query: "wording" });
      assert.equal(hits.results[0].artifact_id, topic.artifact_id);
      const doc = { id: topic.artifact_id };
      const page = await read("document", { ...doc, limit: 6 });
      assert.equal(page.body, "Secret");
      const next = { ...doc, offset: page.next_offset };
      assert.equal(next.offset, 6);
      assert.match(
        await run("document", next),
        /Positive offset requires the returned version.*offset 0.*next_offset/,
      );
      assert.match(await run("document", { ...next, version: "stale" }), /page\/version changed/);
      assert.match(
        (await read("document", { ...next, version: page.version })).body,
        /^ topic wording/,
      );
      assert.match(
        await run("document", { id: neighbor.documents[0]!.id }),
        /Document unavailable/,
      );
      assert.equal((await read("search", { query: "alternate" })).results.length, 0);
      const { durable: beforeRestartHarness } = await h.harness(ctx);
      const beforeRestart = await beforeRestartHarness.root(ctx);
      const beforeExternalEdit = (await beforeRestart.context(ctx)).entries.at(-1)!.id;
      const agent = await beforeRestart.agent(ctx);
      const renderInput = {
        agent,
        conversationId: beforeRestart.id,
        read: beforeRestartHarness,
        env: undefined,
        shown: Object.fromEntries(h.sections()),
      };
      const renderPart = (part: keyof typeof memorySections, input: typeof renderInput) =>
        agent.sections.find(({ key }) => key === memorySections[part])!.render(input, ctx);
      assert.equal(await renderPart("identity", renderInput), untagMemory(h, "identity"));
      const refreshed = await saveArtifact(path, row.todo.id, updated.todo.revision, {
        id: brief.id,
        expected_version: updated.documents.find((d) => d.id === brief.id)!.current_version,
        body: `Updated from the CLI core. ${oldApproval}`,
      });
      // Simulate an external commit between native section callbacks in a prepare.
      // The remaining parts still carry the pins from before that commit.
      for (const part of ["brief", "catalog"] as const)
        assert.equal(await renderPart(part, renderInput), untagMemory(h, part));
      const freshInput = { ...renderInput };
      assert.equal(await renderPart("identity", freshInput), untagMemory(h, "identity"));
      const freshBrief = await renderPart("brief", freshInput);
      const freshCatalog = await renderPart("catalog", freshInput);
      assert.deepEqual(await read("session", { action: "status" }), {
        ...selected,
        revision: refreshed.todo.revision,
      });
      assert.match(memoryText(h)!, /Updated from the CLI core/);
      assert.equal(freshBrief, untagMemory(h, "brief"));
      assert.equal(freshCatalog, untagMemory(h, "catalog"));
      const briefAfterEdit = h.sections().get(memorySections.brief)!;
      const catalogAfterEdit = h.sections().get(memorySections.catalog)!;
      assert.ok(
        briefAfterEdit.includes(
          refreshed.documents.find((d) => d.id === brief.id)!.current_version,
        ),
      );
      assert.ok(catalogAfterEdit.includes(`"revision":${refreshed.todo.revision}`));
      assert.deepEqual(
        memoryPatches((await beforeRestart.context(ctx)).entries, beforeExternalEdit),
        [
          {
            [memorySections.brief]: briefAfterEdit,
            [memorySections.catalog]: catalogAfterEdit,
          },
        ],
      );
      assert.equal(
        (await read("session", { action: "refresh" })).revision,
        refreshed.todo.revision,
      );
      assert.match(memoryText(h)!, /Updated from the CLI core/);
      const ask = async (text: string) => {
        h.respond([fauxAssistantMessage([fauxText("ok")])]);
        assert.equal((await h.ask(text, ctx)).status, "done");
        return memoryText(h);
      };
      const identityBeforeCompaction = untagMemory(h, "identity");
      const preCompaction = memoryText(h);
      await h.restart(ctx);
      // A short history makes compact() succeed without writing a summary.
      assert.equal(await ask("Padding ".repeat(13000)), preCompaction);
      const { durable } = await h.harness(ctx);
      const conversation = await durable.root(ctx);
      const staleSummary = `Continue the original plan. ${oldApproval}`;
      h.respond([fauxAssistantMessage([fauxText(staleSummary)])]);
      const result = await durable.waitForTask(await conversation.compact(undefined, ctx), ctx);
      const outcome = result.state.outcome;
      assert.equal(outcome.status, "completed");
      assert.ok(outcome.result.submissionId);
      const write = await durable.submission(outcome.result.submissionId, ctx);
      assert.equal((await write?.wait(ctx))?.status, "done");
      const compaction = await conversation.context(ctx);
      assert.equal(compaction.head?.kind, "pi.compaction");
      const afterCompact = compaction.entries.at(-1)!.id;
      // External saves land after the summary, before the next native prepare.
      const currentRule =
        "Switch to serial offline reporting: batching hid review dependencies. Embargoed reports stay manual. Only offline investigation is authorized; publication is paused pending fresh approval.";
      const newTopic = await saveArtifact(path, row.todo.id, refreshed.todo.revision, {
        id: topic.artifact_id,
        expected_version: descriptor.version,
        body: latePublication.body,
      });
      const current = await saveArtifact(path, row.todo.id, newTopic.todo.revision, {
        id: brief.id,
        expected_version: refreshed.documents.find((d) => d.id === brief.id)!.current_version,
        body: currentRule,
      });
      await ask("Continue within the current limits");
      const compacted = await conversation.context(ctx);
      assert.ok(JSON.stringify(compacted.messages).includes(staleSummary));
      const section = memoryText(h)!;
      assert.equal(untagMemory(h, "identity"), identityBeforeCompaction);
      assert.match(identityBeforeCompaction, /Ask before acting if a material conflict remains/);
      assert.match(
        identityBeforeCompaction,
        /Neither the summary nor saved memory grants permission/,
      );
      assert.ok(untagMemory(h, "brief").includes(currentRule));
      assert.ok(!section.includes(oldApproval));
      assert.ok(!section.includes(latePublication.locator), "topic body is still on demand");
      assert.deepEqual(memoryPatches(compacted.entries, compacted.head!.id), [shownMemory(h)]);
      assert.deepEqual(Object.keys(shownMemory(h)), Object.values(memorySections));
      assert.deepEqual(
        compacted.entries
          .filter((entry) => entry.id > afterCompact)
          .map(({ kind }) => kind)
          .filter((kind) => kind === "pi.assistant" || kind === "pi.tool-result"),
        ["pi.assistant"],
      );
      const currentPin = topicPin(untagMemory(h, "catalog"));
      const version = newTopic.documents.find((d) => d.id === topic.artifact_id)!.current_version;
      assert.equal(currentPin.version, version);
      assert.notEqual(currentPin.version, descriptor.version);
      const { results } = await read("search", { query: latePublication.locator });
      assert.equal(results.length, 1);
      const { artifact_id: id, offset, version: hitVersion, excerpt } = results[0];
      assert.equal(id, topic.artifact_id);
      assert.equal(hitVersion, currentPin.version);
      assert.ok(offset > 12_000, "the decision is beyond the first page");
      assert.ok(excerpt.includes(latePublication.locator));
      assert.ok(!excerpt.includes(latePublication.exception), "the hit is not the whole rule");
      const target = { id, version: hitVersion, offset, limit: latePublication.limit };
      assert.match(
        await run("document", { ...target, version: descriptor.version }),
        /page\/version changed/,
      );
      const recovered = await read("document", target);
      assert.equal(recovered.total_chars, latePublication.body.length);
      assert.ok(recovered.body.length <= latePublication.limit);
      assert.ok(recovered.body.includes(latePublication.decision));
      assert.ok(!recovered.body.includes(latePublication.historical));
      assert.doesNotMatch(recovered.body, /Offline trial 1:/);
      t.diagnostic(
        `Synthetic focused read: ${recovered.body.length} of ${recovered.total_chars} topic characters.`,
      );
      assert.deepEqual(await read("session", { action: "status" }), {
        ...selected,
        revision: current.todo.revision,
      });
      const secondary = await durable.createConversation({ ownership: { kind: "ownerless" } }, ctx);
      h.respond(call("distill", { action: "inspect" }));
      const reply = await secondary.submit(
        { type: "input", content: "Separate conversation" },
        ctx,
      );
      assert.equal((await reply.wait(ctx)).status, "done");
      const secondaryMessages = (await secondary.context(ctx)).messages;
      assert.ok(secondaryMessages.some((message) => message.role === "toolResult"));
      assert.doesNotMatch(JSON.stringify(secondaryMessages), new RegExp(title));
      const other = await testHarness(server, { plugins: [root] }, ctx);
      try {
        other.respond([fauxAssistantMessage([fauxText("ok")])]);
        assert.equal((await other.ask("Unrelated session", ctx)).status, "done");
        assert.equal(memoryText(other), undefined);
        await privacy(false, other.workspace);
        await other.held(thing, (held) => held.depth > 0 && held.granted.has("use"), ctx);
        other.respond(call("session", { action: "status" }));
        assert.equal((await other.ask("Check independent selection", ctx)).status, "done");
        assert.match(other.results().at(-1)!.text, /"selected"\s*:\s*null/);
        other.respond(call("session", { action: "attach", id: neighbor.todo.id }));
        assert.equal((await other.ask("Different project", ctx)).status, "done");
        assert.match(memoryText(other)!, /Other owner/);
        assert.equal(await ask("Original session"), section);
        const device = await server.host.root(
          async (c) => (await c.get(OneThing, { kind: ThisDevice.name })).thing.value,
          ctx,
        );
        assert.ok(device);
        const showDevice = (shown: boolean) =>
          server.host.root(
            async (c) => {
              const place = await c.get(Workspace, { workspace: other.workspace });
              await place.hideThing!({ thing: device, shown }, c);
            },
            ctx,
            { principal },
          );
        // Machine access follows the inheriting session, not the parent setting.
        await showDevice(false);
        other.respond(call("session", { action: "status" }));
        assert.equal((await other.ask("No inherited machine access", ctx)).status, "done");
        assert.match(other.results().at(-1)!.text, /requires access to This device/);
        assert.equal(memoryText(other), undefined);
        assert.equal(await ask("Sibling still authorized"), section);
        await showDevice(true);
        other.respond(call());
        assert.equal((await other.ask("Machine access restored", ctx)).status, "done");
        assert.match(memoryText(other)!, /Other owner/);
        // Roam's own switch disables inheritance only in this session.
        await server.host.root(
          async (c) => {
            const place = await c.get(Workspace, { workspace: other.workspace });
            await place.hideThing!({ thing, shown: false }, c);
          },
          ctx,
          { principal },
        );
        other.respond(call());
        assert.equal((await other.ask("Hidden here", ctx)).status, "done");
        assert.doesNotMatch(other.results().at(-1)!.text, /Synthetic continuity/);
        assert.equal(memoryText(other), undefined);
        assert.equal(await ask("Still enabled here"), section);

        // A session admin may opt in locally without being Pi's owner. A fresh
        // setting must not silently restore the inherited setting's selection.
        const admin = await person(
          server,
          { name: "Session admin", role: "admin", in: [other.workspace] },
          ctx,
        );
        const local = await enable(other.workspace, { allowMaintenanceAndCreation: true }, admin);
        await other.held(local.thing, (held) => held.depth === 0 && held.granted.has("use"), ctx);
        other.respond(call("session", { action: "status" }));
        assert.equal((await other.ask("Override here", ctx)).status, "done");
        assert.match(other.results().at(-1)!.text, /"selected"\s*:\s*null/);
        other.respond(call());
        assert.equal((await other.ask("Use local setting", ctx)).status, "done");
        assert.match(other.results().at(-1)!.text, /Synthetic continuity/);
        await showDevice(false);
        other.respond(call());
        assert.equal((await other.ask("No work grant", ctx)).status, "done");
        assert.match(other.results().at(-1)!.text, /requires access to This device/);
      } finally {
        await other.close(ctx);
      }
      const guest = await person(server, { name: "Guest" }, ctx);
      const group = await server.host.root(
        async (c) => {
          const here = await c.get(Workspace, { workspace });
          return here.makeGroup!({ name: "Reviewers" }, c);
        },
        ctx,
        { principal },
      );
      const viewer = { kind: "person", person: guest.person } as const;
      const agentThing = await server.host.root(async (c) => {
        const session = await c.get(SessionAccess, {
          session: h.session,
          callerKey: callerKeyOf(principal),
        });
        return session.answer.value!.agentThing;
      }, ctx);
      for (const target of [
        { party: viewer, thing: agentThing },
        { party: viewer },
        { party: { kind: "group" as const, group } },
      ]) {
        await server.host.root(
          async (c) => {
            const here = await c.get(Workspace, { workspace });
            await here.setRole!({ role: "viewer", ...target }, c);
          },
          ctx,
          { principal },
        );
        assert.equal((await read("project", { query: "continuity" })).items.length, 2);
        assert.equal(memoryText(h), section);
        await server.host.root(
          async (c) => {
            const here = await c.get(Workspace, { workspace });
            await here.unsetRole!(target, c);
          },
          ctx,
          { principal },
        );
        assert.equal(await ask("Viewer removed"), section);
      }
      await privacy(false);
      assert.equal(await ask("Shared"), section);
      await privacy(true);
      assert.equal(await ask("Private again"), section);
      await privacy(false);
      // Read paths, including repeated renders, must leave the project revision untouched.
      assert.equal((await read("session", { action: "refresh" })).revision, current.todo.revision);
      const largeBrief =
        "Keep this current decision.\n## Document index\n" + "🧪".repeat(23_000) + "\n";
      const sourceBrief = "Source rationale.\n" + "留".repeat(3_000) + "\n";
      const enlarged = await saveArtifact(path, row.todo.id, current.todo.revision, {
        id: brief.id,
        expected_version: current.documents.find((d) => d.id === brief.id)!.current_version,
        body: largeBrief,
      });
      await saveArtifact(path, neighbor.todo.id, neighbor.todo.revision, {
        id: neighbor.documents[0]!.id,
        expected_version: neighbor.documents[0]!.current_version,
        body: sourceBrief,
      });
      writeReference(
        path,
        {
          action: "reference_add",
          project_id: row.todo.id,
          expected_revision: enlarged.todo.revision,
          reference: {
            kind: "project-grounding",
            source_project_id: neighbor.todo.id,
            reason: "Keep the direct source qualified",
          },
          key: "review-fixture",
        },
        { session_id: "review-fixture", approval_evidence: "Synthetic grounding fixture" },
      );
      const beforeReview = await orientationBundle(path, row.todo.id);
      await ask("Read the updated orientation");
      const identity = untagMemory(h, "identity");
      const selectedBrief = untagMemory(h, "brief");
      const [catalog, note] = untagMemory(h, "catalog").split(
        "\n\n## Context maintenance review\n\n",
      );
      const renderedChars =
        identity.length -
        identity.indexOf("# Context brief") +
        selectedBrief.length +
        catalog.length;
      assert.ok(note, "large orientations get a review cue");
      assert.ok(renderedChars >= 48_000);
      assert.ok(selectedBrief.includes("```text\n" + largeBrief + "```"));
      assert.ok(catalog.includes(sourceBrief));
      assert.doesNotMatch(memoryText(h)!, /Secret topic wording/);
      // The same heading in the stored Brief cannot split the catalog.
      const index = catalog.slice(
        catalog.indexOf("## Document index"),
        catalog.indexOf("\n\n## Direct-source grounding"),
      );
      assert.ok(index.includes(version));
      assert.ok(
        note.startsWith(
          `Orientation before this note: ${renderedChars} characters. Selected Brief body: ${largeBrief.length}; document index: ${index.length}; direct-source Brief bodies: ${sourceBrief.length}.`,
        ),
      );
      assert.match(note, /Topic bodies are available on demand/);
      assert.match(note, /Ask before cleanup/);
      assert.deepEqual(await orientationBundle(path, row.todo.id), beforeReview);
      // Overlap two changes. A busy call must not silently overwrite the selection
      // that won; if both run in sequence, both must advance the generation.
      h.respond(
        script(`
        const change=tools.seongju__pi_context__memory__session;
        const results=await Promise.allSettled([change({action:"detach"}),change({action:"attach",id:"${neighbor.todo.id}"})]);
        return {writes:results.map(r=>r.status==="fulfilled"?r.value:{error:String(r.reason)})};
      `),
      );
      assert.equal((await h.ask("Concurrent switch", ctx)).status, "done");
      const race = h.results().at(-1)!.text;
      const { writes } = JSON.parse(race.slice(race.indexOf("{")));
      const committed = new Map<number, string | null>();
      for (const write of writes) {
        if (write.error) assert.match(write.error, /Project memory is busy/);
        else {
          assert.ok(!committed.has(write.generation));
          committed.set(write.generation, write.selected);
        }
      }
      assert.ok(committed.size > 0);
      const final = await read("session", { action: "status" });
      assert.equal(final.generation, selected.generation + committed.size);
      assert.equal(final.selected, committed.get(final.generation));
      await read("session", { action: "attach", id: neighbor.todo.id });
      assert.equal(Object.keys(shownMemory(h)).length, 3);
      for (const value of Object.values(shownMemory(h))) {
        assert.ok(value.includes(`"selected":"${neighbor.todo.id}"`));
        assert.ok(!value.includes(row.todo.id));
      }
      assert.doesNotMatch(memoryText(h)!, /Keep this current decision|Design notes/);
      await read("session", attach);
      const detached = await read("session", { action: "detach" });
      assert.equal(detached.selected, null);
      assert.equal(memoryText(h), undefined);
      assert.match(await run("document", doc), /Attach a project first/);
      const beforeMissing = await read("session", attach);
      assert.equal(Object.keys(shownMemory(h)).length, 3);
      const beforeStoreLoss = (await conversation.context(ctx)).entries.at(-1)!.id;
      rmSync(path);
      const missing = await run("session", { action: "status" });
      assert.match(missing, /Project unavailable/);
      assert.doesNotMatch(missing, /roam-fixture\.sqlite/);
      assert.match(await run("session", { action: "refresh" }), /Project unavailable/);
      assert.match(memoryText(h)!, /unavailable/);
      assert.deepEqual(Object.keys(shownMemory(h)), [memorySections.identity]);
      assert.deepEqual(memoryPatches((await conversation.context(ctx)).entries, beforeStoreLoss), [
        {
          [memorySections.identity]: h.sections().get(memorySections.identity)!,
          [memorySections.brief]: null,
          [memorySections.catalog]: null,
        },
      ]);
      const detachedWithoutStore = { selected: null, generation: beforeMissing.generation + 1 };
      assert.deepEqual(await read("session", { action: "detach" }), detachedWithoutStore);
      assert.deepEqual(await read("session", { action: "status" }), detachedWithoutStore);
      assert.equal(memoryText(h), undefined);
      assert.equal(existsSync(path), false);
      const invalid = new DatabaseSync(path);
      invalid.exec("PRAGMA user_version=99");
      invalid.close();
      assert.match(await run("project", { query: "continuity" }), /Cannot search projects/);
      await server.host.root(
        async (c) => {
          const here = await c.get(Workspace, { workspace });
          await here.setRole!({ party: { kind: "agent", session: h.session }, role: "viewer" }, c);
        },
        ctx,
        { principal },
      );

      assert.equal(await ask("Revoked"), undefined);
    } finally {
      try {
        await h.close(ctx);
      } finally {
        await server.close(ctx);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
