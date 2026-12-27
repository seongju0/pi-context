import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, Workspace } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import {
  owner,
  TEST_MODEL_PROVIDER,
  testHarness,
  testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { list, create } from "../../src/core/projects/storage.ts";
import { orientationBundle, projectReadView } from "../../src/core/projects/session.ts";
import { Memory } from "../../src/roam/contract.ts";
import { createProject } from "../../src/roam/writes.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("Roam creates in the existing CLI store without selecting or starting projects", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi create #"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "roam-fixture.sqlite");
  process.env.CONTEXT_STORE_PATH = process.env.PI_CONTEXT_ROAM_FIXTURE = path;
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
      const respond = (name: string, args: object) => {
        h.respond([
          fauxAssistantMessage(
            [
              fauxToolCall("codemode", {
                code: `return await tools.seongju__pi_context__memory__${name}(${JSON.stringify(args)})`,
              }),
            ],
            { stopReason: "toolUse" },
          ),
          fauxAssistantMessage([fauxText("Done")]),
        ]);
      };
      const run = async (name: string, args: object) => {
        respond(name, args);
        assert.equal((await h.ask("Use synthetic project memory", ctx)).status, "done");
        return h.results().at(-1)!.text;
      };
      const call = async (name: string, args: object) => {
        const raw = await run(name, args);
        assert.ok(raw.includes("{"), raw);
        return JSON.parse(raw.slice(raw.indexOf("{")));
      };
      const make = { title: "Fixture greenhouse", outcome: "Compare synthetic seed yields" };
      const createTool = "create_project";
      const checkStoreError = async () => {
        const error = await run(createTool, make);
        assert.match(error, /Cannot create project in the existing store.*Check project search/);
        assert.doesNotMatch(error, /roam-fixture\.sqlite|Fixture greenhouse|synthetic seed yields/);
      };
      await checkStoreError();
      assert.equal(existsSync(path), false);
      const unsupported = new DatabaseSync(path);
      unsupported.exec("PRAGMA user_version=99");
      unsupported.close();
      const original = readFileSync(path);
      await checkStoreError();
      assert.deepEqual(readFileSync(path), original);
      rmSync(path);

      await create(path, "project", "Existing fixture", "Keep existing work intact");
      const baseline = await list(path);
      const [prior] = baseline;
      const search = (query: string) => call("project", { query });
      const status = () => call("session", { action: "status" });
      assert.equal((await search("Existing fixture")).items[0].id, prior.todo.id);
      assert.deepEqual((await search(make.title)).items, []);
      const detached = await status();
      assert.equal(detached.selected, null);

      for (const input of [
        { title: make.title },
        { ...make, title: " \t\n" },
        { ...make, outcome: "x".repeat(3001) },
        { ...make, title: "a".repeat(301) },
        { ...make, outcome: 5 },
        ...Object.entries({
          parent: prior.todo.id,
          depends_on: [prior.todo.id],
          approval_evidence: "Synthetic approval value",
          type: "project",
          path,
          owner: prior.todo.id,
          user_confirmed: true,
        }).map(([key, value]) => ({ ...make, [key]: value })),
      ]) {
        const error = await run(createTool, input);
        assert.match(error, /Provide only a nonblank project title and outcome/);
        assert.doesNotMatch(
          error,
          /Received arguments|roam-fixture\.sqlite|Fixture greenhouse|synthetic seed yields|Synthetic approval value/,
        );
      }
      assert.throws(() => createProject(make, AbortSignal.abort()), { name: "AbortError" });

      // The allowed setting does not offer creation to a separate conversation.
      const durable = (await h.harness(ctx)).durable;
      const secondary = await durable.createConversation({ ownership: { kind: "ownerless" } }, ctx);
      respond(createTool, make);
      const reply = await secondary.submit(
        { type: "input", content: "Try from outside the main conversation" },
        ctx,
      );
      assert.equal((await reply.wait(ctx)).status, "done");
      assert.ok(
        (await secondary.context(ctx)).messages.some((message) => message.role === "toolResult"),
      );

      const device = await server.host.root(
        async (c) => (await c.get(OneThing, { kind: ThisDevice.name })).thing.value,
        ctx,
      );
      assert.ok(device);
      const showDevice = (shown: boolean) =>
        server.host.root(
          async (c) => {
            await (
              await c.get(Workspace, { workspace: h.workspace })
            ).hideThing!({ thing: device, shown }, c);
          },
          ctx,
          { principal },
        );
      await showDevice(false);
      assert.match(await run(createTool, make), /requires access to This device/);
      await showDevice(true);
      assert.deepEqual(await list(path), baseline);
      assert.deepEqual(await status(), detached);

      const receipt = await call(createTool, make);
      const rows = await list(path);
      assert.equal(rows.length, 2);
      assert.deepEqual(
        rows.find(({ todo }) => todo.id === prior.todo.id),
        prior,
      );
      const created = rows.find(({ todo }) => todo.id !== prior.todo.id)!;
      assert.deepEqual(receipt, { saved: true, id: created.todo.id, revision: 1 });
      assert.equal(existsSync(created.directory), false);
      const view = projectReadView(rows, created, "full");
      const {
        id,
        revision,
        status: projectStatus,
        title,
        outcome,
        depends_on,
        outcome_approval,
      } = view.todo;
      assert.deepEqual(
        { id, title, outcome, revision, status: projectStatus },
        { id: receipt.id, ...make, revision: 1, status: "todo" },
      );
      assert.deepEqual(depends_on, []);
      assert.equal(outcome_approval, undefined);
      assert.deepEqual(
        view.documents.map(({ role }) => role),
        ["brief"],
      );
      const { brief } = await orientationBundle(path, receipt.id);
      assert.equal(brief.body, "No preserved understanding yet\n");
      assert.deepEqual((await search(make.title)).items, [
        { id, ...make, revision: 1, status: "todo" },
      ]);
      assert.deepEqual(await status(), detached);
      const selected = await call("session", { action: "attach", id: receipt.id });
      assert.equal(selected.selected, receipt.id);
      const briefRead = await call("document", { id: brief.artifact_id });
      assert.equal(briefRead.body, brief.body);
      const second = await call(createTool, {
        title: "Fixture orchard",
        outcome: "Compare synthetic fruit yields",
      });
      assert.notEqual(second.id, receipt.id);
      assert.deepEqual(await status(), selected);
    } finally {
      await h.close(ctx);
    }
  } finally {
    await server.close(ctx);
  }
});
