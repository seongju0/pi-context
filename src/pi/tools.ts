import { renderTodoResult } from "./render.ts";
import { type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { toolSchemas } from "../core/shared/schemas.ts";
import {
  projectSetupGuidance,
  projectActionFieldGuidance,
  projectReceiptGuidance,
  sessionGuidance,
  knowledgeGuidance,
  linkGuidance,
  documentActionFieldGuidance,
  searchGuidance,
} from "../core/shared/guidance.ts";
import {
  validateProjectInput,
  validateDocumentInput,
  validateSessionInput,
} from "../core/projects/inputs.ts";
import {
  applyChanges,
  needsApproval,
  rejectRetiredProject4Changes,
  type Changes,
  type Todo,
} from "../core/projects/state.ts";
import { checkpoint, create, list, locate } from "../core/projects/storage.ts";
import { readArtifactLines, readArtifactPage, saveArtifact } from "../core/projects/artifacts.ts";
import { pageResult } from "../core/shared/retrieval.ts";
import { readRecordPage } from "../core/projects/records.ts";
import { tighten } from "../core/projects/tightening.ts";
import { orientationInRead, projectReadView, summary } from "../core/projects/session.ts";
import { recap, recapFormat } from "./recap.ts";
import { renderRecapMarkdown } from "../core/projects/brief.ts";
import { distill } from "../core/projects/distill.ts";
import { piOrientationPresentation } from "./orientation.ts";
import { dependencyView } from "../core/projects/dependencies.ts";
import { searchContext, contextOperation } from "../core/discovery/discovery.ts";
import { validateKnowledgeInput, knowledgeOperation } from "../core/knowledge/library.ts";
import {
  writeLink,
  writeReference,
  listLinks,
  linkHistory,
  readLink,
  validateLinkInput,
} from "../core/links/links.ts";
import { withExistingRead, withRead } from "../core/shared/database.ts";
import {
  artifactUpsertReceipt,
  checkpointReceipt,
  createReceipt,
  discoveryMetadata,
  projectMetadata,
  tightenReceipt,
  validateArtifactUpsertParams,
} from "../core/shared/receipts.ts";
import { preflightOperation, type Authority } from "../core/shared/operations.ts";
import { discoverySummary, search } from "../core/projects/search.ts";
import type { ContextSession } from "./lifecycle.ts";

const annotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
function result(data: unknown) {
  const encoded = receiptResult(data);
  const text = encoded.content[0].text;
  if (text.length > 45000)
    encoded.content[0].text =
      text.slice(0, 45000) +
      "\n[Display truncated; full structured result is available programmatically.]";
  return encoded;
}

// Write receipts must remain complete JSON, including unbounded graph effects.
function receiptResult(data: unknown) {
  const text = JSON.stringify(data, null, 2);
  return {
    content: [
      {
        type: "text" as const,
        text,
      },
    ],
    details: data,
    structuredContent: data,
  };
}
async function approve(ctx: ExtensionContext, todo: Todo, changes: Changes) {
  applyChanges(todo, changes); // Validate before asking for approval.
  if (!needsApproval(todo, changes)) return;
  if (
    !ctx.hasUI ||
    !(await ctx.ui.confirm(
      "Approve project direction change?",
      JSON.stringify({ project: todo.title, outcome: changes.outcome }, null, 2),
    ))
  )
    throw new Error("Changed outcome requires explicit user approval or native confirmation.");
  return { session_id: ctx.sessionManager.getSessionId() };
}
export function registerTools(pi: ExtensionAPI, root: string, session: ContextSession) {
  const { observe, acknowledge, completePreservation, attach, loadContext, detach } = session;
  const withProjectLinks = <T extends { todo: Todo }>(data: T) => projectMetadata(root, data);
  const withDiscoveryLinks = <T extends { id: string }>(rows: T[]) => discoveryMetadata(root, rows);
  pi.registerTool({
    renderResult: renderTodoResult,
    name: "context_session",
    label: "Context session",
    description: sessionGuidance,
    promptSnippet: "Check attachment, attach, refresh, reconcile or detach a project.",
    parameters: Type.Unsafe<any>(toolSchemas.context_session),
    outputSchema: Type.Unknown(),
    executionMode: "sequential",
    annotations,
    async execute(_callId, params, signal, _onUpdate, ctx) {
      signal?.throwIfAborted();
      validateSessionInput(params);
      switch (params.action) {
        case "status":
          return result({
            selected: session.selected ? summary(await locate(root, session.selected)) : null,
          });
        case "attach":
          return result(await attach(ctx, params.selector));
        case "refresh":
          await loadContext(ctx);
          return result({ selected: session.selected, context_loaded: true });
        case "detach":
          if (session.selected && !session.acknowledged)
            throw new Error("Checkpoint or acknowledge no_change/needs_approval before leaving");
          detach(ctx);
          return result({ detached: true });
        case "acknowledge": {
          await session.acknowledgeSession(ctx, params);
          return receiptResult({ acknowledged: true });
        }
      }
    },
  });

  async function mutationAuthority(
    ctx: ExtensionContext,
    input: any,
    preview: () => Promise<unknown>,
  ): Promise<Authority | undefined> {
    const authority: Authority = {
      session_id: ctx.sessionManager.getSessionId(),
      ...(input.approval_evidence !== undefined
        ? { approval_evidence: input.approval_evidence }
        : {}),
    };
    // Accepted retry wins before another dialog; the domain rechecks under its write lock.
    if (
      preflightOperation(root, input.action, input, authority, input.key) ||
      input.approval_evidence
    )
      return authority;
    if (!ctx.hasUI)
      throw new Error("Explicit current-request approval_evidence or native confirmation required");
    if (
      !(await ctx.ui.confirm("Approve Context change?", JSON.stringify(await preview(), null, 2)))
    )
      return;
    return { ...authority, confirmed: true };
  }
  async function endpointPreview(endpoint: { kind: string; id: string }) {
    return endpoint.kind === "project"
      ? { kind: "project", ...summary(await locate(root, endpoint.id)) }
      : await contextOperation(root, {
          action: "read",
          kind: "knowledge",
          id: endpoint.id,
          section: "summary",
        } as any);
  }
  pi.registerTool({
    name: "context_knowledge",
    label: "Context knowledge",
    description: knowledgeGuidance,
    promptSnippet: "Read or explicitly maintain reusable knowledge across projects.",
    parameters: Type.Unsafe<any>(toolSchemas.context_knowledge),
    outputSchema: Type.Unknown(),
    executionMode: "sequential",
    annotations,
    async execute(_callId, params, signal, _onUpdate, ctx) {
      signal?.throwIfAborted();
      validateKnowledgeInput(params);
      if (["list", "read", "history"].includes(params.action))
        return result(await knowledgeOperation(root, params as any));
      const authority = await mutationAuthority(ctx, params, async () => ({
        affected: params.id
          ? await endpointPreview({ kind: "knowledge", id: params.id })
          : { kind: "knowledge", title: params.fields?.title, new_entry: true },
        ...(params.replacement_id
          ? { replacement: await endpointPreview({ kind: "knowledge", id: params.replacement_id }) }
          : {}),
        ...(params.origin
          ? { source: await endpointPreview({ kind: "project", id: params.origin.project_id }) }
          : {}),
        change: params,
        context_refreshed: false,
      }));
      if (!authority) return result({ saved: false, canceled: true });
      signal?.throwIfAborted();
      return receiptResult(
        await knowledgeOperation(
          root,
          params as any,
          { ...authority, ...(session.selected ? { session_project_id: session.selected } : {}) },
          signal,
        ),
      );
    },
  });
  pi.registerTool({
    name: "context_link",
    label: "Context links",
    description: linkGuidance,
    promptSnippet: "Manage associations and the sources a project loads.",
    parameters: Type.Unsafe<any>(toolSchemas.context_link),
    outputSchema: Type.Unknown(),
    executionMode: "sequential",
    annotations,
    async execute(_callId, params, signal, _onUpdate, ctx) {
      signal?.throwIfAborted();
      validateLinkInput(params);
      const { action, approval_evidence, ...args } = params;
      if (action === "list") return result(listLinks(root, args as any));
      if (action === "history") return result(linkHistory(root, args as any));
      const authority = await mutationAuthority(ctx, params, async () => {
        const link = params.id ? withRead(root, (db) => readLink(db, params.id!)) : undefined;
        const endpoints = link
          ? [
              { kind: link.from_kind, id: link.from_id },
              { kind: link.to_kind, id: link.to_id },
            ]
          : [
              params.from,
              params.to,
              ...(params.project_id ? [{ kind: "project", id: params.project_id }] : []),
              ...(params.reference
                ? [
                    {
                      kind: "project",
                      id: params.reference.source_project_id ?? params.reference.source_owner_id!,
                    },
                  ]
                : []),
            ].filter(Boolean);
        return {
          affected: await Promise.all(endpoints.map((endpoint) => endpointPreview(endpoint!))),
          link,
          change: params,
          context_refreshed: false,
        };
      });
      if (!authority) return result({ saved: false, canceled: true });
      signal?.throwIfAborted();
      const data = action.startsWith("reference_")
        ? writeReference(root, { action, ...args } as any, authority, signal)
        : writeLink(root, { action, ...args } as any, authority, signal);
      if (action.startsWith("reference_")) observe(await locate(root, params.project_id!), ctx);
      return receiptResult(data);
    },
  });

  pi.registerTool({
    renderResult: renderTodoResult,
    name: "context_project",
    label: "Context project",
    description: `Find a project by title or outcome and manage metadata. Use context_search for content and context_document for the Brief and topics.
- list defaults to open projects; include_done includes terminal projects. search matches title/outcome terms with optional status/type filters. Neither attaches.
- read returns todo and documents (catalog, not bodies). Default full; active excludes inactive topics and resolved questions. read_question pages up to 12000 characters; resolved questions require full view.
- create requires explicit intent, title and outcome. No attachment or start. update changes metadata only: title/outcome/status/depends_on/questions/external_links (no provider dispatch or authority). ${projectReceiptGuidance}
Changed outcome requires explicit current-request approval_evidence or native confirmation. Exact session-key/payload replay precedes stale checks and UI; completion requires transitive prerequisites done. No live finding/decision register.
${projectActionFieldGuidance}`,
    promptSnippet: "Locate projects by title or outcome and manage project metadata.",
    promptGuidelines: [projectSetupGuidance],
    parameters: Type.Unsafe<any>(toolSchemas.context_project),
    outputSchema: Type.Unknown(),
    executionMode: "sequential",
    annotations,
    async execute(_callId, params, signal, _onUpdate, ctx) {
      signal?.throwIfAborted();
      validateProjectInput(params);
      switch (params.action) {
        case "list": {
          const rows = await list(root);
          return result(
            withDiscoveryLinks(
              rows
                .filter(
                  (row) => params.include_done || !["done", "canceled"].includes(row.todo.status),
                )
                .map((row) => ({
                  ...discoverySummary(row),
                  dependency: dependencyView(rows, row),
                })),
            ),
          );
        }
        case "search": {
          return result(
            withDiscoveryLinks(
              search(
                await list(root),
                params.query,
                params.status as Todo["status"] | undefined,
                params.type as Todo["type"] | undefined,
              ),
            ),
          );
        }
        case "read": {
          const item = await locate(root, params.selector);
          observe(item);
          return result(
            withProjectLinks(projectReadView(await list(root), item, params.view ?? "full")),
          );
        }
        case "create": {
          const created = await create(
            root,
            (params.type ?? "project") as Todo["type"],
            params.title,
            params.outcome,
            params.parent,
            signal,
            params.depends_on,
          );
          return receiptResult(createReceipt(created));
        }
        case "update": {
          rejectRetiredProject4Changes(params.changes);
          const item = await locate(root, params.id);
          // Core owns exact digest/session replay, before preview and UI.
          let nativeConfirmation: { session_id: string } | undefined;
          if (item.todo.last_checkpoint?.key !== params.key) {
            if (item.todo.revision !== params.revision)
              throw new Error("Stale revision; read the project before retrying");
            nativeConfirmation = await approve(ctx, item.todo, params.changes as Changes);
          }
          const updated = await checkpoint(
            root,
            params.id,
            params.revision,
            params.changes as Changes,
            params.key,
            ctx.sessionManager.getSessionId(),
            signal,
            nativeConfirmation,
          );
          observe(updated, ctx);
          acknowledge(ctx, params.id);
          completePreservation(ctx, params.id, "checkpoint");
          return receiptResult(
            checkpointReceipt(params.id, item.todo, updated, params.changes as Changes),
          );
        }
        case "read_question": {
          const { action: _action, ...input } = params;
          const page = await readRecordPage(root, { ...input, source_kind: "question" }, signal);
          return pageResult(page, page.body);
        }
      }
    },
  });
  pi.registerTool({
    name: "context_recap",
    label: "Project recap",
    description:
      "Recap the attached project's status and progress. Returns saved project and direct-source grounding, prerequisites, links, read targets and bounded active-branch journal excerpts with provenance. Synthesize the card from evidence and conversation. No attachment returns an unattached result. No topic reads, external verification, refresh, observation, acknowledgement or writes.",
    promptSnippet: "Ground a project progress recap in saved sources and recent conversation.",
    promptGuidelines: [
      "For conversational requests about the attached project's status, what has been done or recap, call context_recap and render its shared status-card format using relevant conversation and evidence. Do not reroute generic service or Git status questions to context_recap. context_session action status and /context status are lightweight read-only attachment metadata; /context set-status changes local progress.",
      `After context_recap, ${recapFormat}`,
    ],
    parameters: Type.Unsafe<any>(toolSchemas.context_recap),
    outputSchema: Type.Unknown(),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async execute(_callId, _params, signal, _onUpdate, ctx) {
      signal?.throwIfAborted();
      const data = await recap(root, session.selected, ctx);
      return {
        content: [{ type: "text" as const, text: renderRecapMarkdown(data) }],
        details: data,
        structuredContent: data,
      };
    },
  });
  pi.registerTool({
    name: "context_search",
    label: "Context search",
    description: searchGuidance,
    promptSnippet: "Find project passages or matching projects and knowledge entries.",
    parameters: Type.Unsafe<any>(toolSchemas.context_search),
    outputSchema: Type.Unknown(),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async execute(_callId, params, signal) {
      return result(await searchContext(root, params, signal));
    },
  });
  pi.registerTool({
    name: "context_document",
    label: "Context document",
    description: documentActionFieldGuidance,
    promptSnippet:
      "Read pinned sources, inspect or preview project memory cleanup, or save the Brief or topics.",
    parameters: Type.Unsafe<any>(toolSchemas.context_document),
    outputSchema: Type.Unknown(),
    executionMode: "sequential",
    annotations,
    async execute(_callId, params, signal, _onUpdate, ctx) {
      validateDocumentInput(params);
      switch (params.action) {
        case "inspect":
        case "preview": {
          const selected = session.selected;
          if (!selected) throw new Error("Attach a project first");
          const bundle = withExistingRead(
            root,
            (db, root) => orientationInRead(db, root, selected),
            signal,
          );
          return result(
            distill(
              bundle,
              params.action === "inspect"
                ? { action: "inspect" }
                : {
                    action: "preview",
                    project: params.id,
                    revision: params.revision,
                    changes: params.changes,
                  },
              piOrientationPresentation,
            ),
          );
        }
        case "set_context_state": {
          const { id: projectId, revision: expected, reason, hide, restore, retire } = params;
          const input = {
            reason,
            consult_on_demand_artifacts: hide,
            restore_artifacts: restore,
            retire_artifacts: retire,
          };
          const updated = await tighten(root, projectId, expected, input, signal);
          observe(updated, ctx);
          acknowledge(ctx, projectId);
          return receiptResult(tightenReceipt(updated));
        }
        case "read": {
          const item = await locate(root, params.id);
          const page =
            params.start_line !== undefined || params.end_line !== undefined
              ? await readArtifactLines(root, item, params.artifact_id, params)
              : await readArtifactPage(
                  root,
                  item,
                  params.artifact_id,
                  params.offset,
                  params.limit,
                  params.expected_version,
                );
          signal?.throwIfAborted();
          return pageResult(page, page.body);
        }
        case "save": {
          validateArtifactUpsertParams(params);
          const updated = await saveArtifact(
            root,
            params.id,
            params.revision!,
            {
              id: params.artifact_id,
              title: params.title!,
              kind: params.kind!,
              description: params.description!,
              lifecycle: params.lifecycle as any,
              required: params.required!,
              applies_to: params.applies_to!,
              body: params.body,
              body_edits: params.body_edits,
              expected_version: params.expected_version,
            },
            signal,
          );
          observe(updated, ctx);
          return receiptResult(artifactUpsertReceipt(params, updated));
        }
      }
    },
  });
}
