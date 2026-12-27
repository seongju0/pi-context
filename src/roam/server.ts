import {
  defineFacet,
  callerKeyOf,
  bool,
  obj,
  forbidden,
  invalid,
  type Caller,
  type Ctx,
  type PiRoamPrincipal,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { thingServer, Things, OneThing } from "@earendil-works/pi-roam/v1/server";
import { machineAnswer, machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import {
  documentLines,
  discover,
  documentPage,
  orientation,
  passages,
  prompt,
  promptSections,
  roamSectionPresentation,
} from "./reads.ts";
import { memory } from "../../plugin.ts";
import { createProject, maintain } from "./writes.ts";
import { distill, DistillInputError } from "../core/projects/distill.ts";
import { Memory } from "./contract.ts";

// The store lives on This device, not necessarily the conversation's working machine.
// Use Roam's machine rule in addition to the kind's native Make and Use grants.
async function localAccess(workspace: WorkspaceId, caller: Caller, ctx: Ctx<PiRoamPrincipal>) {
  const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
  const answer = device
    ? await machineAnswer(await ctx.get(Things, {}), workspace, device, caller, ctx)
    : undefined;
  if (!machineAvailable(caller, answer))
    throw forbidden("Project memory requires access to This device.");
  ctx.abortSignal?.throwIfAborted();
}

const promptUnavailable = "Project memory unavailable. Do not rely on an older snapshot.";

// Storage errors can include private paths.
function checked<T>(load: () => T, message: string) {
  try {
    return load();
  } catch {
    throw invalid("args", message);
  }
}

// Earlier values approved only maintenance; v1 settings have no consent value.
const combinedConsent = { approved: true, creationApproved: true };
const Consent = memory.thingValue(Memory, "consent", {
  version: 2,
  schema: obj({ approved: bool(), creationApproved: bool() }),
  empty: { approved: false, creationApproved: false },
  migrate: (old) => ({
    approved: !!old && typeof old === "object" && !Array.isArray(old) && old.approved === true,
    creationApproved: false,
  }),
});
export default defineFacet((host) => {
  thingServer(host, Memory, {
    accepts: { 4: {} },
    values: [Consent],
    making: async ({ by, workspace, thing, input }, ctx) => {
      if (by.kind !== "person") throw forbidden("Enable project memory in Roam settings.");
      await localAccess(workspace, by, ctx);
      if (input.allowMaintenanceAndCreation !== true)
        throw forbidden("Confirm maintenance and creation first.");
      await Consent.start(thing, combinedConsent, ctx);
    },
    implement: ({ workspace, caller, thing, self }) => {
      const consent = Consent.at(self, thing);
      async function authorize(ctx: Ctx<PiRoamPrincipal>, tick: "upgrade" | "use") {
        await localAccess(workspace, caller, ctx);
        const answer = await (
          await ctx.get(Things, {})
        ).answerOf({ workspace, thing, callerKey: callerKeyOf(caller) }, ctx);
        if (!answer?.ticks.includes(tick) || (tick === "upgrade" && answer.depth !== 0))
          throw forbidden("Access denied. Confirm at the original Project memory setting.");
        ctx.abortSignal?.throwIfAborted();
      }
      return {
        approved: () => self.derive([consent.value], ([state]) => state.approved),
        confirm: async ({ allowMaintenance }, ctx) => {
          if (caller.kind !== "person" || !allowMaintenance)
            throw forbidden("An administrator must confirm maintenance.");
          await authorize(ctx, "upgrade");
          return consent.update((state) => ({ ...state, approved: true }), ctx);
        },
        creationApproved: () => self.derive([consent.value], ([state]) => state.creationApproved),
        confirmMaintenanceAndCreation: async ({ allowMaintenanceAndCreation }, ctx) => {
          if (caller.kind !== "person" || !allowMaintenanceAndCreation)
            throw forbidden("An administrator must confirm maintenance and creation.");
          await authorize(ctx, "upgrade");
          return consent.update(() => combinedConsent, ctx);
        },
        createProject: async (input, ctx) => {
          await authorize(ctx, "use");
          if (caller.kind !== "agent" || !consent.value.value.creationApproved)
            throw forbidden("Confirm maintenance and creation in Project memory settings first.");
          return createProject(input, ctx.abortSignal);
        },
        lines: async ({ project, input }, ctx) => {
          await localAccess(workspace, caller, ctx);
          return checked(
            () => documentLines(project, input, ctx.abortSignal),
            "Cannot read lines. Check range and document version.",
          );
        },
        distill: async ({ project, input }, ctx) => {
          await authorize(ctx, "use");
          if (caller.kind !== "agent") throw forbidden("Project memory unavailable");
          const bundle = checked(
            () => orientation(project, ctx.abortSignal),
            "Cannot inspect project memory. Check the attachment and store.",
          );
          try {
            return distill(bundle, input, roamSectionPresentation);
          } catch (error) {
            if (error instanceof DistillInputError) throw invalid("args", error.message);
            throw error;
          }
        },
        maintain: async (input, ctx) => {
          await authorize(ctx, "use");
          if (caller.kind !== "agent" || !consent.value.value.approved)
            throw forbidden("Confirm maintenance in Project memory settings first.");
          return maintain(input, ctx.abortSignal);
        },
        project: async (input, ctx) => {
          await localAccess(workspace, caller, ctx);
          return checked(
            () => discover(input, ctx.abortSignal),
            "Cannot search projects. Check query, cursor and store.",
          );
        },
        revision: async ({ project }, ctx) => {
          await localAccess(workspace, caller, ctx);
          return checked(() => {
            const bundle = orientation(project, ctx.abortSignal);
            const { title, revision } = bundle.project.context;
            return { title, revision };
          }, "Project unavailable. Check the full ID and store.");
        },
        document: async ({ project, input }, ctx) => {
          await localAccess(workspace, caller, ctx);
          if ((input.offset ?? 0) > 0 && !input.version)
            throw invalid(
              "args",
              "Positive offset requires the returned version. Read from offset 0 to get a version and use it with next_offset as offset.",
            );
          return checked(
            () => documentPage(project, input, ctx.abortSignal),
            "Document unavailable or page/version changed. Restart with the current document ID.",
          );
        },
        search: async ({ project, input }, ctx) => {
          await localAccess(workspace, caller, ctx);
          return checked(
            () => passages(project, input, ctx.abortSignal),
            "Cannot search attached project. Check query and restart without cursor.",
          );
        },
        prompt: async ({ project }, ctx) => {
          await localAccess(workspace, caller, ctx);
          try {
            return prompt(project, ctx.abortSignal);
          } catch {
            return promptUnavailable;
          }
        },
        promptSections: async ({ project }, ctx) => {
          await authorize(ctx, "use");
          try {
            return promptSections(project, ctx.abortSignal);
          } catch {
            return { warning: promptUnavailable };
          }
        },
      };
    },
  });
});
