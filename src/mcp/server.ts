#!/usr/bin/env node
/**
 * Stdio MCP server exposing the 7 host-agnostic Context tools via `@modelcontextprotocol/sdk`.
 * Validates raw arguments against advertised schemas (including `_session_id`) before dispatch.
 */
import { randomUUID } from "node:crypto";
import {
  validateProjectInput,
  validateDocumentInput,
  validateSessionInput,
} from "../core/projects/inputs.ts";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  applyChanges,
  needsApproval,
  rejectRetiredProject4Changes,
  type Changes,
  type Todo,
} from "../core/projects/state.ts";
import {
  checkpoint,
  configuredRoot,
  create,
  list,
  locate,
  type Located,
} from "../core/projects/storage.ts";
import { readArtifactLines, readArtifactPage, saveArtifact } from "../core/projects/artifacts.ts";

import { readRecordPage } from "../core/projects/records.ts";
import { tighten, type TighteningInput } from "../core/projects/tightening.ts";
import {
  projectReadView,
  resumeBundle,
  summary,
  type OrientationBundle,
} from "../core/projects/session.ts";
import {
  literalBlock,
  renderOrientationMarkdown,
  renderRecapMarkdown,
} from "../core/projects/brief.ts";
import {
  guidanceFor,
  projectSetupGuidance,
  projectActionFieldGuidance,
  projectReceiptGuidance,
  sessionGuidance,
  knowledgeGuidance,
  linkGuidance,
  documentActionFieldGuidance,
  searchGuidance,
  type GuidanceHost,
} from "../core/shared/guidance.ts";
import { dependencyView } from "../core/projects/dependencies.ts";
import { searchContext } from "../core/discovery/discovery.ts";
import { validateKnowledgeInput, knowledgeOperation } from "../core/knowledge/library.ts";
import {
  writeLink,
  writeReference,
  listLinks,
  linkHistory,
  validateLinkInput,
} from "../core/links/links.ts";
import { toolSchemas, validateSchema } from "../core/shared/schemas.ts";
import {
  artifactUpsertReceipt,
  checkpointReceipt,
  createReceipt,
  discoveryMetadata,
  projectMetadata,
  tightenReceipt,
  validateArtifactUpsertParams,
} from "../core/shared/receipts.ts";
import { discoverySummary, search } from "../core/projects/search.ts";
import { preflightOperation, type Authority } from "../core/shared/operations.ts";
import {
  loadSession,
  resolveActiveSessionId,
  saveSession,
  type SelectedProjectMeta,
  type SessionState,
} from "./session-store.ts";
import { mcpRecap, recapFormat } from "./recap.ts";

const hostKind: GuidanceHost = process.env.CONTEXT_HOST === "antigravity" ? "antigravity" : "mcp";
const processFallbackSessionId = `mcp-${randomUUID()}`;

function jsonResult(data: unknown) {
  const encoded = receiptResult(data);
  const text = encoded.content[0].text;
  if (text.length > 45000)
    encoded.content[0].text =
      text.slice(0, 45000) + "\n[Display truncated; narrow the query or read in bounded pages.]";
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
    structuredContent:
      typeof data === "object" && data !== null && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : { result: data },
  };
}

// Orientation has no narrowing or continuation input; keep its text recoverable in full.
function orientationResult(data: unknown, text: string) {
  return {
    content: [{ type: "text" as const, text }],
    structuredContent:
      typeof data === "object" && data !== null && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : { result: data },
  };
}

function envelopeResult(data: { brief: OrientationBundle; guidance: string }) {
  const { brief, guidance, ...metadata } = data;
  return orientationResult(
    data,
    [
      "# Host guidance",
      guidance,
      "## Host metadata",
      literalBlock(JSON.stringify(metadata, null, 2), "json"),
      renderOrientationMarkdown(brief),
    ].join("\n\n"),
  );
}

function pageMcpResult<T extends object>(data: T, text: string) {
  const metadata = { ...data } as Record<string, unknown>;
  delete metadata.body;
  delete metadata.text;
  return {
    content: [{ type: "text" as const, text: `${JSON.stringify(metadata)}\n\n${text}` }],
    structuredContent: data as Record<string, unknown>,
  };
}

function withInternalSessionField(schema: Record<string, unknown>): Record<string, unknown> {
  const properties = (schema.properties ?? {}) as Record<string, unknown>;
  return {
    ...schema,
    properties: {
      ...properties,
      _session_id: {
        type: "string",
        minLength: 1,
        maxLength: 200,
        description:
          "Internal host conversation ID injected by Antigravity PreToolUse hook; omit manually.",
      },
    },
  };
}

const toolDefinitions = Object.entries(toolSchemas).map(([name, schema]) => ({
  name,
  annotations: {
    readOnlyHint: ["context_search", "context_recap"].includes(name),
    destructiveHint: false,
    openWorldHint: false,
  },
  description: (
    {
      context_session: sessionGuidance,
      context_knowledge: knowledgeGuidance("mcp"),
      context_link: linkGuidance("mcp"),
      context_project: `Find a project by title or outcome and manage metadata. Use context_search for content. Project list/search/read/create/update/read_question:
- list defaults to open projects; include_done includes done/canceled. search requires query across all statuses, optional status/type filters. All terms must match across title/goal, ignoring case and punctuation; ranks title exact/phrase/all terms, then mixed, then goal-only. No fuzzy or document-body search.
- read defaults full; active excludes inactive topics and resolved questions. read includes todo.id/revision and the documents catalog, not bodies. ${projectReceiptGuidance} Read one saved question (max 12000 characters); record_id and expected_revision are required on every page. Follow pinned targets; reread stale sources.
- create requires title and outcome. update owns metadata only: title, outcome, status, depends_on, questions and external_links. Questions by ID; omit ID for additions (returns question_ids). Changed outcome requires explicit current-request approval_evidence quoting user approval.
- Update with current revision and unique key. After lost response retry identical key/payload/session. Accepted retries precede stale checks. Retired findings/evidence/decisions/references/current_state are rejected before replay. Retired evidence/reference/decision records: consult the owning document or immutable archive.
- external_links: add/update/remove (max 30; adds return external_link_ids). Preserve omissions. Tracking links require whole/partial coverage; references forbid coverage. Observation replaces the whole object; null clears. A changed canonical URL clears old observations unless replaced. No provider calls, status sync or rollups; links grant no external authority.
- Meaningful saves start only their not-started project; completion requires transitive prerequisites done. Saved sign-off never grants execution authority.
${projectActionFieldGuidance}
${projectSetupGuidance}`,
      context_document: documentActionFieldGuidance,
      context_search: searchGuidance,
      context_recap: `Read-only saved grounding for attached-project recap; no refresh/write/live verification. ${recapFormat}`,
    } as Record<string, string>
  )[name],
  inputSchema: withInternalSessionField(schema),
}));

export function createContextMcpServer(options?: { root?: string; host?: GuidanceHost }) {
  const root = options?.root ?? configuredRoot();
  const host = options?.host ?? hostKind;
  const server = new Server({ name: "context", version: "0.1.0" }, { capabilities: { tools: {} } });

  function currentSession(explicitSessionId?: string): SessionState {
    const id =
      explicitSessionId?.trim() ||
      resolveActiveSessionId(processFallbackSessionId, process.cwd(), host === "antigravity");
    return loadSession(id);
  }

  function estimateBriefTokens(bundle: OrientationBundle): number {
    return Math.max(1, Math.ceil(renderOrientationMarkdown(bundle).length / 4));
  }

  function buildSelectedMeta(
    todo: Pick<Todo, "title" | "status" | "revision">,
    brief_tokens?: number,
    has_drift = false,
  ): SelectedProjectMeta {
    return {
      title: todo.title,
      status: todo.status,
      revision: todo.revision,
      ...(brief_tokens !== undefined ? { brief_tokens } : {}),
      ...(has_drift ? { has_drift: true } : {}),
    };
  }

  function observe(state: SessionState, item: Located): SessionState {
    if (!state.watch.some((w) => w.id === item.todo.id)) return state;
    const watch = state.watch.map((w) =>
      w.id === item.todo.id ? { id: item.todo.id, revision: item.todo.revision } : w,
    );
    const selected_meta =
      state.selected === item.todo.id
        ? buildSelectedMeta(
            item.todo,
            state.selected_meta?.brief_tokens,
            state.selected_meta?.has_drift === true,
          )
        : state.selected_meta;
    return saveSession({ ...state, watch, last_drift_key: "", selected_meta });
  }

  const withProjectLinks = <T extends { todo: Todo }>(data: T) => projectMetadata(root, data);
  const withDiscoveryLinks = <T extends { id: string }>(rows: T[]) => discoveryMetadata(root, rows);

  async function attachProject(state: SessionState, selector: string) {
    const item = await locate(root, selector);
    const bundle = await resumeBundle(root, item.todo.id);
    if (state.selected && state.selected !== item.todo.id && !state.acknowledged) {
      throw new Error("Checkpoint or acknowledge the current project before switching");
    }
    const next = saveSession({
      ...state,
      selected: item.todo.id,
      selected_meta: buildSelectedMeta(item.todo, estimateBriefTokens(bundle)),
      acknowledged: false,
      watch: bundle.watch,
      load_id: randomUUID(),
      last_drift_key: "",
    });
    return {
      selected: next.selected,
      title: item.todo.title,
      revision: item.todo.revision,
      context_loaded: true,
      dependency: dependencyView(await list(root), item),
      guidance: guidanceFor(host),
      brief: bundle,
    };
  }

  async function refreshProject(state: SessionState) {
    if (!state.selected) throw new Error("No project attached");
    const item = await locate(root, state.selected);
    const bundle = await resumeBundle(root, state.selected);
    const next = saveSession({
      ...state,
      selected_meta: buildSelectedMeta(item.todo, estimateBriefTokens(bundle)),
      watch: bundle.watch,
      load_id: randomUUID(),
      last_drift_key: "",
    });
    return {
      selected: next.selected,
      context_loaded: true,
      guidance: guidanceFor(host),
      brief: bundle,
    };
  }

  function detachProject(state: SessionState) {
    if (state.selected && !state.acknowledged) {
      throw new Error("Checkpoint or acknowledge no_change/needs_approval before leaving");
    }
    const { selected_meta: _cleared, ...rest } = state;
    saveSession({
      ...rest,
      selected: null,
      acknowledged: false,
      watch: [],
      load_id: null,
      last_drift_key: "",
    });
    return { detached: true };
  }

  function mutationAuthority(state: SessionState, input: any): Authority {
    const authority: Authority = {
      session_id: state.session_id,
      ...(input.approval_evidence !== undefined
        ? { approval_evidence: input.approval_evidence }
        : {}),
    };
    if (
      preflightOperation(root, input.action, input, authority, input.key) ||
      input.approval_evidence
    ) {
      return authority;
    }
    throw new Error(
      "Explicit current-conversation approval_evidence is required for this mutation; ask the user for approval first",
    );
  }

  const advertisedSchemas = new Map(toolDefinitions.map((def) => [def.name, def.inputSchema]));

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: toolDefinitions,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const rawParams = (request.params.arguments ?? {}) as Record<string, any>;

    try {
      const schema = advertisedSchemas.get(name);
      if (!schema) throw new Error(`Unknown tool: ${name}`);
      validateSchema(schema, rawParams, name);
      if (rawParams._session_id !== undefined && !rawParams._session_id.trim()) {
        throw new Error(`${name}._session_id must be nonblank`);
      }
      const injectedSessionId =
        typeof rawParams._session_id === "string" ? rawParams._session_id : undefined;
      const { _session_id: _ignored, ...params } = rawParams;
      let state = currentSession(injectedSessionId);
      switch (name) {
        case "context_session": {
          validateSessionInput(params);
          switch (params.action) {
            case "status":
              return jsonResult({
                selected: state.selected ? summary(await locate(root, state.selected)) : null,
              });
            case "attach":
              return envelopeResult(await attachProject(state, params.selector));
            case "refresh":
              return envelopeResult(await refreshProject(state));
            case "detach":
              return jsonResult(detachProject(state));
            case "acknowledge": {
              if (state.selected !== params.id)
                throw new Error("Acknowledge only the attached project");
              if (params.reason === "needs_approval") {
                const item = await locate(root, params.id);
                const text = `Awaiting approval: ${params.explanation}`;
                if (
                  !item.todo.open_questions.some(
                    (question) => question.text === text && !question.resolution,
                  )
                ) {
                  const updated = await checkpoint(
                    root,
                    params.id,
                    item.todo.revision,
                    { questions: [{ text }] },
                    `approval-${randomUUID()}`,
                    state.session_id,
                  );
                  state = observe(state, updated);
                }
              }
              saveSession({ ...state, acknowledged: true });
              return receiptResult({ acknowledged: true });
            }
          }
          throw new Error("Invalid session action");
        }

        case "context_knowledge": {
          validateKnowledgeInput(params);
          if (["list", "read", "history"].includes(params.action))
            return jsonResult(await knowledgeOperation(root, params as any));
          const authority = mutationAuthority(state, params);
          return receiptResult(
            await knowledgeOperation(root, params as any, {
              ...authority,
              ...(state.selected ? { session_project_id: state.selected } : {}),
            }),
          );
        }

        case "context_link": {
          validateLinkInput(params);
          const { action, approval_evidence: _ae, ...args } = params;
          if (action === "list") return jsonResult(listLinks(root, args as any));
          if (action === "history") return jsonResult(linkHistory(root, args as any));
          const authority = mutationAuthority(state, params);
          const data = action.startsWith("reference_")
            ? writeReference(root, { action, ...args } as any, authority)
            : writeLink(root, { action, ...args } as any, authority);
          if (action.startsWith("reference_"))
            observe(state, await locate(root, params.project_id!));
          return receiptResult(data);
        }

        case "context_project": {
          validateProjectInput(params);
          switch (params.action) {
            case "list": {
              const rows = await list(root);
              const titles = new Map(rows.map((row) => [row.todo.id, row.todo.title]));
              return jsonResult(
                withDiscoveryLinks(
                  rows
                    .filter(
                      (row) =>
                        params.include_done || !["done", "canceled"].includes(row.todo.status),
                    )
                    .map((row) => ({
                      ...discoverySummary(row, titles),
                      dependency: dependencyView(rows, row),
                    })),
                ),
              );
            }
            case "search": {
              return jsonResult(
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
              observe(state, item);
              return jsonResult(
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
                undefined,
                params.depends_on,
              );
              return receiptResult(createReceipt(created));
            }
            case "read_question": {
              const { action: _action, ...input } = params;
              const page = await readRecordPage(root, { ...input, source_kind: "question" } as any);
              return pageMcpResult(page, page.body);
            }

            case "update": {
              rejectRetiredProject4Changes(params.changes);
              const item = await locate(root, params.id);
              if (item.todo.last_checkpoint?.key !== params.key) {
                if (item.todo.revision !== params.revision)
                  throw new Error("Stale revision; read the project before retrying");
                applyChanges(item.todo, params.changes as Changes);
                if (needsApproval(item.todo, params.changes as Changes)) {
                  throw new Error(
                    "Changed outcome requires explicit approval_evidence quoting current-conversation user approval.",
                  );
                }
              }
              const updated = await checkpoint(
                root,
                params.id,
                params.revision,
                params.changes as Changes,
                params.key,
                state.session_id,
              );
              state = observe(state, updated);
              if (state.selected === params.id) saveSession({ ...state, acknowledged: true });
              return receiptResult(
                checkpointReceipt(params.id, item.todo, updated, params.changes as Changes),
              );
            }

            default:
              throw new Error(`Invalid context_project action: ${String(params.action)}`);
          }
        }

        case "context_recap": {
          const data = await mcpRecap(
            root,
            state.selected,
            state.session_id,
            state.transcript_path,
          );
          return orientationResult(data, renderRecapMarkdown(data));
        }

        case "context_search":
          return jsonResult(await searchContext(root, params as any));

        case "context_document": {
          validateDocumentInput(params);
          switch (params.action) {
            case "set_context_state": {
              const { id: projectId, revision: expected, reason, hide, restore, retire } = params;
              const input = {
                reason,
                consult_on_demand_artifacts: hide,
                restore_artifacts: restore,
                retire_artifacts: retire,
              };
              const updated = await tighten(root, projectId, expected, input as TighteningInput);
              state = observe(state, updated);
              if (state.selected === projectId) saveSession({ ...state, acknowledged: true });
              return receiptResult(tightenReceipt(updated));
            }
            case "read": {
              const item = await locate(root, params.id);
              const page =
                params.start_line !== undefined || params.end_line !== undefined
                  ? await readArtifactLines(root, item, params.artifact_id, params as any)
                  : await readArtifactPage(
                      root,
                      item,
                      params.artifact_id,
                      params.offset,
                      params.limit,
                      params.expected_version,
                    );
              return pageMcpResult(page, page.body);
            }
            case "save": {
              validateArtifactUpsertParams(params);
              const before = (await locate(root, params.id)).todo;
              const updated = await saveArtifact(root, params.id, params.revision, {
                id: params.artifact_id,
                title: params.title,
                kind: params.kind,
                description: params.description,
                lifecycle: params.lifecycle,
                required: params.required,
                applies_to: params.applies_to,
                body: params.body,
                body_edits: params.body_edits,
                expected_version: params.expected_version,
              });
              observe(state, updated);
              return receiptResult(artifactUpsertReceipt(params, updated, before));
            }
          }
        }

        default:
          throw new Error(`Unknown tool: ${name}`);
      }
    } catch (error) {
      return {
        content: [{ type: "text" as const, text: (error as Error).message }],
        isError: true,
      };
    }
  });

  return server;
}

if (import.meta.main) {
  const server = createContextMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
