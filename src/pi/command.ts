import { randomUUID } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { summary } from "../core/projects/session.ts";
import { statuses, type Status } from "../core/projects/state.ts";
import { checkpoint, locate } from "../core/projects/storage.ts";
import { recapRequest } from "./recap.ts";
import type { ContextSession } from "./lifecycle.ts";

export function registerContextCommand(pi: ExtensionAPI, root: string, session: ContextSession) {
  const choices = [
    "attach",
    "refresh",
    "recap",
    "preserve",
    "document-state",
    "detach",
    "status",
    "set-status",
  ];
  const contextCommand: Parameters<ExtensionAPI["registerCommand"]>[1] = {
    description:
      "Report attachment/help or read-only status; attach, refresh, recap, preserve, document-state, detach, set-status",
    getArgumentCompletions: (prefix) =>
      choices.filter((value) => value.startsWith(prefix)).map((value) => ({ value, label: value })),
    handler: async (args, ctx) => {
      try {
        await ctx.waitForIdle();
        const command = args.trim();
        const { selected, acknowledged } = session;
        if (command === "refresh") {
          await session.loadContext(ctx);
          ctx.ui.notify("Project context refreshed; no work was started.", "info");
          return;
        }
        if (command === "recap") {
          if (!selected)
            throw new Error("No project attached; /context recap does not select an owner");
          pi.sendUserMessage(recapRequest);
          return;
        }
        if (command === "preserve") {
          if (!selected) throw new Error("No project attached");
          pi.sendUserMessage(
            "Preserve the active project now: read current pinned Brief/topics, then save consequential explanation with context_document save and metadata/questions with context_project update. Reconcile changed claims and read back affected excerpts; do not save QA receipts or every output. Do not begin further work. When no unsaved consequential understanding remains, including after document saves, explicitly call context_session acknowledge no_change; use needs_approval and ask if approval is missing.",
          );
          return;
        }
        if (command === "document-state") {
          if (!selected) throw new Error("No project attached");
          pi.sendUserMessage(
            "Propose document-state maintenance for the attached project. This command requests a proposal, not approval. Use context_document inspect, read the full project document catalog and relevant current pinned sources, and use context_document preview for supported changes. Show the exact proposed changes, rationale and effects, including estimated savings when available. Ask for explicit approval of those specific changes before any cleanup; do not write on this request. Changes to visibility or lifecycle may hide, restore or retire only eligible topics, never the Brief, archive or context refs. Restoring visibility does not promote lifecycle. If proposing a hide, show how to keep the full artifact ID discoverable in the Brief, since active search will no longer find the topic. Preserve governing rules and unresolved constraints. Propose changes to understanding in its owning Brief/topic, not retired findings/decision fields. Do not change direction or begin further work. If no meaningful maintenance is justified, explain briefly without writing.",
          );
          return;
        }
        if (command === "detach") {
          if (
            selected &&
            !acknowledged &&
            ctx.hasUI &&
            !(await ctx.ui.confirm(
              "Detach without another checkpoint?",
              "Changes already checkpointed remain saved. If recent discoveries are not saved, cancel and run /context preserve first.",
            ))
          )
            return;
          if (selected && !acknowledged && !ctx.hasUI)
            throw new Error("Acknowledge/checkpoint before leaving in noninteractive mode");
          session.detach(ctx);
          return;
        }
        if (command === "sync" || command.startsWith("sync "))
          throw new Error(
            "/context sync is retired; inspect external links with an existing authorized tool, then checkpoint useful observations.",
          );
        if (command === "status") {
          ctx.ui.notify(
            JSON.stringify({ selected: selected ? summary(await locate(root, selected)) : null }),
            "info",
          );
          return;
        }
        if (command.startsWith("status "))
          throw new Error("Use /context set-status <status> to change local progress");
        if (command === "set-status" || command.startsWith("set-status ")) {
          if (!selected) throw new Error("No project attached");
          const status =
            command.slice(10).trim() ||
            (ctx.hasUI ? await ctx.ui.select("Local project status", [...statuses]) : undefined);
          if (!status) return;
          if (!statuses.includes(status as Status)) throw new Error("Invalid status");
          if (
            (status === "done" || status === "canceled") &&
            (!ctx.hasUI ||
              !(await ctx.ui.confirm(
                "Set terminal local status?",
                `${status} is your claim about this project, not an external tracker update. Confirm required work is complete or explicitly canceled.`,
              )))
          )
            return;
          const item = await locate(root, selected);
          const updated = await checkpoint(
            root,
            selected,
            item.todo.revision,
            { status: status as Status },
            `status-${randomUUID()}`,
            ctx.sessionManager.getSessionId(),
          );
          session.statusUpdated(ctx, updated);
          pi.sendMessage(
            {
              customType: "context-status-v1",
              content: `Saved project ${selected} status is now ${status}. This does not change external tracker status or authorize further work.`,
              display: false,
            },
            { triggerTurn: false },
          );
          return;
        }
        if (command === "new" || command.startsWith("new "))
          throw new Error(
            "Create an independent project in chat with context_project action create, title and outcome; only on explicit user intent. Use context_link for associations, not nesting.",
          );
        const replacements: Record<string, string> = {
          resume: "attach",
          checkpoint: "preserve",
          tighten: "document-state",
          leave: "detach",
        };
        for (const [old, replacement] of Object.entries(replacements)) {
          if (command === old || command.startsWith(old + " "))
            throw new Error(`/context ${old} is retired; use /context ${replacement}`);
        }
        if (command === "attach") throw new Error("Usage: /context attach <selector>");
        const selector = command.startsWith("attach ") ? command.slice(7).trim() : command;
        if (!selector) {
          const attachment = selected ? summary(await locate(root, selected)) : null;
          ctx.ui.notify(
            JSON.stringify({
              selected: attachment,
              help: "Ask in chat to list projects with context_project (include_done for closed work) or knowledge with context_knowledge. Search both with context_search scope: all. Inspect candidates, then context_session attach selector (projects only), or /context attach <selector>. Reads never attach/start. Create only on explicit user intent.",
              commands: choices,
            }),
            "info",
          );
          return;
        }
        await session.attach(ctx, selector);
        ctx.ui.notify("Project attached and context loaded once; no work was started.", "info");
      } catch (error) {
        ctx.ui.notify((error as Error).message, "error");
      }
    },
  };
  pi.registerCommand("context", contextCommand);
}
