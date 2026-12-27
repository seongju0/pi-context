import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  mkdtempSync,
  symlinkSync,
  rmSync,
  existsSync,
  writeFileSync,
  readFileSync,
  cpSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, Workspace, until } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
  testHarness,
  testServer,
  owner,
  person,
  TEST_MODEL_PROVIDER,
  type TestHarness,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import type { HeldThing } from "@earendil-works/pi-roam/v1/worker/harness";
import { Memory, MemoryV4 } from "../../src/roam/contract.ts";
import { memorySections } from "../../src/roam/prompt-format.ts";
import { create, list } from "../../src/core/projects/storage.ts";
import { orientationBundle } from "../../src/core/projects/session.ts";
import { saveArtifact, readArtifact } from "../../src/core/projects/artifacts.ts";
import { withExistingWrite } from "../../src/core/shared/database.ts";
import { memoryGuidance } from "../../src/core/shared/guidance.ts";
import { maintain } from "../../src/roam/writes.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "pi maintenance #"));
  const path = join(dir, "roam-fixture.sqlite");
  process.env.CONTEXT_STORE_PATH = process.env.PI_CONTEXT_ROAM_FIXTURE = path;
  return { dir, path };
}

test("Roam edits use the CLI store, refuse stale pins, and never retarget", async (t) => {
  const { dir, path } = fixture();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const row = await create(path, "project", "Shared", "Verify writes");
  const other = await create(path, "project", "Other", "Separate owner");
  const project = row.todo.id;
  const brief = row.documents[0];
  const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
  try {
    const h = await testHarness(server, { plugins: [root] }, ctx);
    try {
      const principal = await owner(server, ctx);
      const { thing } = await server.host.root(
        async (c) =>
          (await c.get(Workspace, { workspace: h.workspace })).makeThing!(
            { kind: Memory.name, name: "Fixture", input: { allowMaintenanceAndCreation: true } },
            c,
          ),
        ctx,
        { principal },
      );
      await h.held(thing, (held) => held.granted.has("use"), ctx);
      const script = async (code: string) => {
        h.respond([
          fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
          fauxAssistantMessage([fauxText("ok")]),
        ]);
        assert.equal((await h.ask("memory", ctx)).status, "done");
        return h.results().at(-1)!.text;
      };
      const run = (name: string, args: object) =>
        script(`return await tools.seongju__pi_context__memory__${name}(${JSON.stringify(args)})`);
      const json = (raw: string) => {
        assert.ok(raw.includes("{"), raw);
        return JSON.parse(raw.slice(raw.indexOf("{")));
      };
      const call = async (name: string, args: object) => json(await run(name, args));
      const attached = await call("session", { action: "attach", id: project });
      const status = () => call("session", { action: "status" });
      const ready = await status();
      assert.deepEqual(ready, {
        selected: project,
        generation: attached.generation,
        revision: row.todo.revision,
      });
      const save = { action: "save", project: ready.selected, revision: ready.revision };
      const pin = { artifact_id: brief.id, expected_version: brief.current_version };
      for (const [args, diagnostic] of [
        [{ ...pin, title: "x".repeat(301) }, /input\.title must be at most 300 characters/],
        [
          { ...pin, body_edits: Array(21).fill({ start: "1:0000000000000000", new_text: "x" }) },
          /input\.body_edits must have at most 20 items/,
        ],
        [{ title: "New" }, /missing required fields: kind, description, lifecycle, required, body/],
        [{ artifact_id: brief.id, body: "No pin" }, /missing required fields: expected_version/],
        [pin, /Specify at least one document change/],
      ] as const)
        assert.match(await run("maintain", { ...save, ...args }), diagnostic);
      const initial = await call("maintain", { ...save, ...pin, body: "First line\nKeep this" });
      assert.equal(initial.revision, row.todo.revision + 1);
      assert.equal(initial.status, "in_progress");
      assert.equal((await orientationBundle(path, project)).project.context.status, "in_progress");
      const version = initial.version;
      const lines = await call("document", { id: brief.id, version, start_line: 1, end_line: 1 });
      assert.match(lines.body, /^1:[a-f0-9]{16}\|First line/);
      const update = {
        action: "save" as const,
        project,
        revision: initial.revision,
        artifact_id: brief.id,
        expected_version: version,
        body_edits: [{ start: lines.body.split("|")[0], new_text: "From Roam" }],
      };
      assert.match(
        await run("maintain", { ...update, project: other.todo.id }),
        /attached project ID/,
      );
      assert.match(
        await run("maintain", {
          ...update,
          body_edits: [{ start: "1:0000000000000000", new_text: "bad" }],
        }),
        /anchor/,
      );
      const receipt = await call("maintain", update);
      assert.equal(receipt.revision, initial.revision + 1);
      assert.equal(receipt.saved, true);
      assert.equal(Object.hasOwn(receipt, "status"), false);
      assert.equal((await orientationBundle(path, project)).brief.body, "From Roam\nKeep this\n");
      assert.match(h.sections().get(memorySections.brief)!, /From Roam/);
      const concurrent = await saveArtifact(path, project, receipt.revision, {
        id: brief.id,
        expected_version: receipt.version,
        body: "New CLI decision",
      });
      assert.match(
        await run("maintain", {
          ...update,
          revision: receipt.revision,
          expected_version: receipt.version,
        }),
        /Stale revision/,
      );
      assert.match(
        await run("maintain", { ...update, revision: concurrent.todo.revision }),
        /Stale revision/,
      );
      assert.equal((await orientationBundle(path, project)).brief.body, "New CLI decision\n");
      const current = await status();
      assert.deepEqual(current, { ...ready, revision: concurrent.todo.revision });
      const body = `The reasoning\n${"a".repeat(6100)}\n${"b".repeat(6100)}`;
      const topic = await call("maintain", {
        action: "save",
        project: current.selected,
        revision: current.revision,
        title: "Design",
        kind: "design",
        description: "Scope",
        lifecycle: "current",
        required: false,
        body,
      });
      assert.equal(await readArtifact(path, row, topic.artifact_id, topic.version), `${body}\n`);
      const lineTarget = { id: topic.artifact_id, version: topic.version };
      const firstLines = await call("document", { ...lineTarget, start_line: 1, end_line: 3 });
      assert.equal(firstLines.total_lines, 3);
      assert.equal(firstLines.next_line, 3);
      const lastLines = await call("document", {
        ...lineTarget,
        start_line: firstLines.next_line,
        end_line: firstLines.total_lines,
      });
      assert.match(lastLines.body, /^3:[a-f0-9]{16}\|b+\n$/);
      assert.equal(lastLines.next_line, null);
      const policy = {
        action: "set_context_state",
        project,
        reason: "Information needed only on demand",
      };
      assert.match(
        await run("maintain", { ...policy, revision: topic.revision }),
        /Specify at least one topic ID in hide, restore or retire/,
      );
      const hidden = await call("maintain", {
        ...policy,
        revision: topic.revision,
        hide: [topic.artifact_id],
      });
      assert.equal((await orientationBundle(path, project)).document_index.length, 0);
      const restored = await call("maintain", {
        ...policy,
        revision: hidden.revision,
        restore: [topic.artifact_id],
      });
      assert.equal(
        (await orientationBundle(path, project)).document_index[0].artifact_id,
        topic.artifact_id,
      );
      const retire = { ...policy, revision: restored.revision, retire: [topic.artifact_id] };
      const { calls } = json(
        await script(`const m=tools.seongju__pi_context__memory;
        const results=await Promise.allSettled([
          m.maintain(${JSON.stringify(retire)}),
          m.session({action:'attach',id:'${other.todo.id}'}),
          m.session({action:'status'}),
        ]);
        return {calls:results.map(r=>r.status==='fulfilled'?r.value:{error:String(r.reason)})}`),
      );
      const losers = calls.slice(0, 2).filter((call: { error?: string }) => call.error);
      assert.equal(losers.length, 1);
      assert.match(losers[0].error, /Project memory is busy/);
      const final = await status();
      const during = calls[2];
      if (during.error) {
        assert.equal(final.selected, other.todo.id);
        assert.match(during.error, /Selection changed/);
      } else if (during.selected === project && during.revision === restored.revision) {
        assert.deepEqual(during, { ...ready, revision: restored.revision });
      } else {
        assert.deepEqual(during, final);
      }
      const after = await orientationBundle(path, project);
      assert.equal(
        (await orientationBundle(path, other.todo.id)).project.context.revision,
        other.todo.revision,
      );
      if (final.selected === project) {
        assert.equal(after.project.context.revision, restored.revision + 1);
        assert.deepEqual(final, { ...ready, revision: after.project.context.revision });
      } else {
        assert.deepEqual(final, {
          selected: other.todo.id,
          generation: attached.generation + 1,
          revision: other.todo.revision,
        });
        assert.equal(after.project.context.revision, restored.revision);
        assert.match(await run("maintain", retire), /attached project ID/);
      }
    } finally {
      await h.close(ctx);
    }
  } finally {
    await server.close(ctx);
  }
});

test("existing-only writes reject missing, empty and wrong-owner stores", async (t) => {
  const { dir, path } = fixture();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = "12345678-1234-4123-8123-123456789abc";
  const input = {
    action: "save" as const,
    project,
    revision: 1,
    title: "New",
    kind: "design" as const,
    description: "Test",
    lifecycle: "current" as const,
    required: false,
    body: "Wrong owner",
  };
  await assert.rejects(maintain(input), {
    message:
      /^Cannot maintain project memory\. Check the store, project ID, revision, version and change fields\. Verify before retrying\.$/,
  });
  assert.equal(existsSync(path), false);
  writeFileSync(path, "");
  await assert.rejects(maintain(input));
  assert.equal(readFileSync(path).length, 0);
  const unsupported = new DatabaseSync(path);
  unsupported.exec("PRAGMA user_version=99");
  unsupported.close();
  const original = readFileSync(path);
  await assert.rejects(maintain(input));
  assert.deepEqual(readFileSync(path), original);
  rmSync(path);
  const collision = await create(path, "project", project, "Not the requested owner");
  await assert.rejects(maintain({ ...input, revision: collision.todo.revision }));
  const real = { ...input, project: collision.todo.id, revision: collision.todo.revision };
  await assert.rejects(maintain(real, AbortSignal.abort()), { name: "AbortError" });
  const alias = join(dir, "alias.sqlite");
  symlinkSync(path, alias);
  assert.throws(() => withExistingWrite(alias, () => assert.fail()), /Unsafe/);
  const controller = new AbortController();
  assert.throws(
    () =>
      withExistingWrite(
        path,
        (db) => {
          db.exec("PRAGMA user_version=99");
          controller.abort();
        },
        controller.signal,
      ),
    { name: "AbortError" },
  );
  const lock = new DatabaseSync(path);
  try {
    lock.exec("BEGIN IMMEDIATE");
    await assert.rejects(maintain(real), /Project store is busy/);
  } finally {
    lock.close();
  }
  assert.equal((await orientationBundle(path, collision.todo.id)).document_index.length, 0);
});

// Seed native storage using the shipped old contract and value shape, then
// reopen it with the real plugin. Old operation bodies are not needed to seed.
async function legacySetting(dir: string, version: 1 | 4) {
  const old = join(dir, "legacy");
  mkdirSync(join(old, "src", "roam"), { recursive: true });
  mkdirSync(join(old, "src", "core", "projects"), { recursive: true });
  for (const file of [
    "plugin.json",
    "plugin.ts",
    "src/roam/contract.ts",
    "src/core/projects/limits.ts",
  ])
    cpSync(join(root, file), join(old, file));
  writeFileSync(
    join(old, "contract.ts"),
    `export {MemoryV${version} as Memory} from './src/roam/contract.ts';`,
  );
  const consentValue =
    version === 4
      ? `
    const Consent = memory.thingValue(Memory, 'consent', {
      version: 1, schema: obj({approved: bool()}), empty: {approved: false},
    });`
      : "";
  const consentHooks =
    version === 4
      ? `
    values: [Consent],
    making: ({thing}, ctx) => Consent.start(thing, {approved: true}, ctx),`
      : "";
  const extraMembers =
    version === 4
      ? `
    approved: () => self.derive([Consent.at(self,thing).value], ([state]) => state.approved),
    confirm: unused, lines: unused, maintain: unused, distill: unused, promptSections: unused,`
      : "";
  writeFileSync(
    join(old, "server.ts"),
    `import {bool, defineFacet, obj} from '@earendil-works/pi-roam/v1';
    import {thingServer} from '@earendil-works/pi-roam/v1/server';
    import {Memory} from './contract.ts';
    import {memory} from './plugin.ts';
    ${consentValue}
    export default defineFacet(host => thingServer(host, Memory, {
      ${consentHooks}
      implement: ({self, thing}) => {
        const unused = async () => { throw Error('not used'); };
        return {project: unused, document: unused, search: unused, revision: unused, prompt: unused,
          ${extraMembers}
        };
      },
    }));`,
  );
  const dataDir = join(dir, "data");
  const first = await testServer({ plugins: [old], dataDir }, ctx);
  try {
    const principal = await owner(first, ctx);
    const workspace = await first.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
    const { thing } = await first.host.root(
      async (c) =>
        (await c.get(Workspace, { workspace })).makeThing!(
          {
            kind: Memory.name,
            name: "Original",
            input: version === 1 ? { allowLocalReads: true } : { allowMaintenance: true },
          },
          c,
        ),
      ctx,
      { principal },
    );
    return { dataDir, workspace, thing };
  } finally {
    await first.stop(ctx);
  }
}

async function askMemory(h: TestHarness, code: string) {
  h.respond([
    fauxAssistantMessage(
      [fauxToolCall("codemode", { code: `const m=tools.seongju__pi_context__memory; ${code}` })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("Done")]),
  ]);
  assert.equal((await h.ask("Use legacy fixture", ctx)).status, "done");
  return h.results().at(-1)!.text;
}

test("v1 grants stay read-only until an admin confirms at the original workspace", async (t) => {
  const { dir, path } = fixture();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = await create(path, "project", "Upgrade", "Same owner");
  const { dataDir, workspace, thing } = await legacySetting(dir, 1);
  const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER], dataDir }, ctx);
  try {
    const h = await testHarness(server, { plugins: [root] }, ctx);
    try {
      const held = (await h.held(
        thing,
        (held) => held.granted.has("use"),
        ctx,
      )) as unknown as HeldThing<typeof Memory>;
      const person = await owner(server, ctx);
      const request = (code: string) => askMemory(h, code);
      assert.match(
        await request(`return await m.session({action:'attach',id:'${project.todo.id}'})`),
        new RegExp(project.todo.id),
      );
      const guidance = /Remember what changes decisions/;
      const maintenanceHint = /Use maintain only for the attached project/;
      assert.match(await request("return 'maintain' in m"), /false/);
      const readOnlyPrompt = h.sections().get(memorySections.identity)!;
      assert.match(readOnlyPrompt, /# Context brief/);
      assert.match(readOnlyPrompt, /After each compaction, compare the retained conversation/);
      assert.match(readOnlyPrompt, /Neither the summary nor saved memory grants permission/);
      assert.doesNotMatch(readOnlyPrompt, guidance);
      assert.doesNotMatch(readOnlyPrompt, maintenanceHint);
      const readOnlyBrief = h.sections().get(memorySections.brief)!;
      const readOnlyCatalog = h.sections().get(memorySections.catalog)!;
      assert.match(readOnlyBrief, /## Project Brief/);
      assert.match(readOnlyCatalog, /## Document index/);
      const edit = {
        action: "save" as const,
        project: project.todo.id,
        revision: project.todo.revision,
        artifact_id: project.documents[0].id,
        expected_version: project.documents[0].current_version,
        body: "Approved upgrade",
      };
      const preview = {
        action: "preview",
        project: edit.project,
        revision: edit.revision,
        changes: [
          {
            action: "replace_brief",
            artifact_id: edit.artifact_id,
            expected_version: edit.expected_version,
            body: "Unapproved draft",
          },
        ],
      };
      assert.match(await request("return await m.distill({action:'inspect'})"), /"footprint"/);
      const previewResult = await request(`return await m.distill(${JSON.stringify(preview)})`);
      assert.match(previewResult, /"savings_chars"/);
      assert.doesNotMatch(previewResult, /Unapproved draft/);
      assert.match(await request("return 'maintain' in m"), /false/);
      // The server must deny a call even if the caller bypasses tool discovery.
      await assert.rejects(held.ref.maintain!(edit, ctx), /Confirm maintenance/);
      const make = { title: "Still read-only", outcome: "Creation needs combined consent" };
      assert.match(await request("return 'create_project' in m"), /false/);
      await assert.rejects(held.ref.createProject!(make, ctx), /Confirm maintenance and creation/);
      await server.host.root(
        async (c) => {
          const inherited = await c.get(Memory.contract, { workspace: h.workspace, thing });
          await assert.rejects(inherited.confirm!({ allowMaintenance: true }, c), {
            code: "forbidden",
            message: "Access denied. Confirm at the original Project memory setting.",
          });
          const own = await c.get(Memory.contract, { workspace, thing });
          assert.equal(own.approved!.value, false);
          await own.confirm!({ allowMaintenance: true }, c);
          await until(own.approved!, (value) => value === true, c);
        },
        ctx,
        { principal: person },
      );
      // The server update and the worker's held state propagate separately.
      await until(held.ref.approved!, (value) => value === true, ctx);
      assert.match(await request("return 'maintain' in m"), /true/);
      assert.match(await request("return 'create_project' in m"), /false/);
      await assert.rejects(held.ref.createProject!(make, ctx), /Confirm maintenance and creation/);
      const approvedPrompt = h.sections().get(memorySections.identity)!;
      assert.ok(
        approvedPrompt.includes(memoryGuidance),
        "approved Roam orientation delivers the shared topic maintenance guidance",
      );
      assert.match(approvedPrompt, maintenanceHint);
      assert.equal(h.sections().get(memorySections.brief), readOnlyBrief);
      assert.equal(h.sections().get(memorySections.catalog), readOnlyCatalog);
      const machine = await server.host.root(
        async (c) => (await c.get(OneThing, { kind: ThisDevice.name })).thing.value,
        ctx,
      );
      assert.ok(machine);
      const show = (shown: boolean) =>
        server.host.root(
          async (c) =>
            (await c.get(Workspace, { workspace: h.workspace })).hideThing!(
              { thing: machine, shown },
              c,
            ),
          ctx,
          { principal: person },
        );
      await show(false);
      assert.match(
        await request("return await m.distill({action:'inspect'})"),
        /requires access to This device/,
      );
      const save = `return await m.maintain(${JSON.stringify(edit)})`;
      assert.match(await request(save), /requires access to This device/);
      assert.equal(
        (await orientationBundle(path, project.todo.id)).project.context.revision,
        edit.revision,
      );
      await show(true);
      assert.match(await request(save), /"saved"\s*:\s*true/);
      assert.equal(
        (await orientationBundle(path, project.todo.id)).brief.body,
        "Approved upgrade\n",
      );
      await h.restart(ctx);
      await h.held(thing, (held) => held.granted.has("use"), ctx);
      assert.match(await request(save), /Stale revision/);
      assert.match(
        await request('return await m.session({action:"status"})'),
        new RegExp(project.todo.id),
      );
    } finally {
      await h.close(ctx);
    }
  } finally {
    await server.close(ctx);
  }
});

test("v4 keeps maintenance but only explicit admin consent at its home grants creation", async (t) => {
  const { dir, path } = fixture();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = await create(path, "project", "Legacy memory", "Retain edit access");
  const { dataDir, workspace, thing } = await legacySetting(dir, 4);
  const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER], dataDir }, ctx);
  try {
    const h = await testHarness(server, { plugins: [root] }, ctx);
    try {
      const held = (await h.held(
        thing,
        (held) => held.granted.has("use"),
        ctx,
      )) as unknown as HeldThing<typeof Memory>;
      const request = (code: string) => askMemory(h, code);
      assert.match(await request("return 'create_project' in m"), /false/);
      const make = { title: "New memory fixture", outcome: "Verify combined admin consent" };
      await assert.rejects(held.ref.createProject!(make, ctx), /Confirm maintenance and creation/);
      await request(`return await m.session({action:'attach',id:'${project.todo.id}'})`);
      const brief = project.documents[0];
      const edit = {
        action: "save",
        project: project.todo.id,
        revision: project.todo.revision,
        artifact_id: brief.id,
        expected_version: brief.current_version,
        body: "Still editable",
      };
      assert.match(
        await request(`return await m.maintain(${JSON.stringify(edit)})`),
        /"saved"\s*:\s*true/,
      );
      assert.equal((await orientationBundle(path, project.todo.id)).brief.body, "Still editable\n");
      const selected = await request('return await m.session({action:"status"})');
      const admin = await owner(server, ctx);
      const editor = await person(
        server,
        { name: "Fixture editor", role: "editor", in: [workspace] },
        ctx,
      );
      const combined = { allowMaintenanceAndCreation: true } as const;
      await assert.rejects(
        server.host.root((c) => c.get(Memory.contract, { workspace, thing }), ctx, {
          principal: editor,
        }),
        { code: "forbidden" },
      );
      assert.equal(held.ref.confirmMaintenanceAndCreation, undefined);
      await server.host.root(
        async (c) => {
          const inherited = await c.get(Memory.contract, { workspace: h.workspace, thing });
          await assert.rejects(inherited.confirmMaintenanceAndCreation!(combined, c), {
            code: "forbidden",
          });
          const old = await c.get(MemoryV4.contract, { workspace, thing });
          await old.confirm!({ allowMaintenance: true }, c);
          const own = await c.get(Memory.contract, { workspace, thing });
          assert.equal(own.approved!.value, true);
          assert.equal(own.creationApproved!.value, false);
          assert.deepEqual(
            (await list(path)).map(({ todo }) => todo.id),
            [project.todo.id],
          );
          await own.confirmMaintenanceAndCreation!(combined, c);
          await until(own.creationApproved!, (value) => value === true, c);
        },
        ctx,
        { principal: admin },
      );
      await until(held.ref.creationApproved!, (value) => value === true, ctx);
      assert.match(
        await request(`return await m.create_project(${JSON.stringify(make)})`),
        /"saved"\s*:\s*true/,
      );
      assert.equal(await request('return await m.session({action:"status"})'), selected);
      assert.equal((await list(path)).length, 2);
    } finally {
      await h.close(ctx);
    }
  } finally {
    await server.close(ctx);
  }
});
