import { randomUUID } from "node:crypto";
import type { SessionAcknowledgement } from "../core/projects/inputs.ts";
import { cleanLabel } from "./status-style.ts";
import {
  estimateTokens,
  SettingsManager,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { checkpoint, list, locate, readKnown, type Located } from "../core/projects/storage.ts";
import {
  guidance,
  restoreSelection,
  resumeBundle,
  selectionEntry,
} from "../core/projects/session.ts";
import { parseOrientation, modelBoundary } from "./boundary.ts";
import { dependencyView, dependencyState, prerequisites } from "../core/projects/dependencies.ts";
import {
  anchorEntry,
  contextType,
  detachedType,
  driftType,
  usageType,
  ordinaryMessages,
  messageKey,
  projectContext,
  hasMissingAnchor,
  type Anchor,
  type ContextNote,
} from "./context.ts";
import {
  acknowledgementEntry,
  addCompactionFocus,
  compactionEntry,
  pendingReconciliation,
  reconciliationText,
  preservationType,
  preservationReceipt,
  preservationState,
  preservationText,
  type PreservationOutcome,
  type CompactionMarker,
} from "./compaction.ts";

const PROJECT_TOOL_API = 6;
export function registerLifecycle(pi: ExtensionAPI, root: string) {
  let selected: string | undefined;
  let acknowledged = false;
  let sessionId: string | undefined;
  let preparedCompaction: CompactionMarker | undefined;
  let reconciliation: CompactionMarker | undefined;
  let refreshPending = true;
  let loadedMessage: ContextNote | undefined;
  let notes: ContextNote[] = [];
  const anchors = new Map<string, Anchor>();
  let driftMessage: typeof loadedMessage;
  let driftKey = "";
  let loadedTokens: number | undefined;
  let displayedItem: Located | undefined;
  const briefTokens = (message: ContextNote) =>
    estimateTokens({
      role: "user",
      content: [{ type: "text", text: modelBoundary(message).content }],
      timestamp: message.timestamp,
    });
  const known = new Map<string, Located>();
  function display(ctx: ExtensionContext, item?: Located, model = ctx.model) {
    displayedItem = item; // Footer metadata is separate from the observed revision used for drift detection.
    if (!ctx.hasUI) return;
    const window = model?.api !== "pi-virtual" && model?.contextWindow;
    const share =
      loadedTokens !== undefined &&
      typeof window === "number" &&
      Number.isFinite(window) &&
      window > 0
        ? ` (${((loadedTokens / window) * 100).toFixed(1)}%)`
        : "";
    const tokens =
      loadedTokens === undefined
        ? "pending"
        : `~${loadedTokens < 1000 ? loadedTokens : `${(loadedTokens / 1000).toFixed(1)}k`}${share}`;
    ctx.ui.setStatus(
      "todo",
      item
        ? `project · ${item.todo.status.replaceAll("_", " ")} · brief ${tokens} · ${cleanLabel(item.todo.title)}`
        : undefined,
    );
    if (
      ctx.mode === "rpc" &&
      process.env.HERDR_CHAT_CONTEXT_UI_V1 === "1" &&
      process.env.PI_SUBAGENT !== "1"
    )
      ctx.ui.setStatus(
        "context-project-ui-v1",
        JSON.stringify({
          version: 1,
          sessionId: ctx.sessionManager.getSessionId(),
          statusKey: "todo",
          project: item
            ? {
                id: item.todo.id,
                title: cleanLabel(item.todo.title).trim() || `Project ${item.todo.id}`,
                status: item.todo.status,
              }
            : null,
          briefTokens:
            item &&
            typeof loadedTokens === "number" &&
            Number.isSafeInteger(loadedTokens) &&
            loadedTokens >= 0
              ? loadedTokens
              : null,
          contextWindow:
            item && typeof window === "number" && Number.isSafeInteger(window) && window > 0
              ? window
              : null,
        }),
      );
  }
  function observe(item: Located, ctx?: ExtensionContext) {
    if (known.has(item.todo.id)) {
      known.set(item.todo.id, item);
      driftKey = "";
      driftMessage = undefined;
    }
    if (ctx && selected) display(ctx, known.get(selected));
  }
  function project(messages: Parameters<typeof projectContext>[0], ctx: ExtensionContext) {
    if (!loadedMessage) return messages;
    // A boundary draft is not committed until after turn_end. Collect it only from saved history.
    const branch = ctx.sessionManager.getBranch();
    const pass = preservationState(branch, selected);
    // Reattachment must not replay an old request as new work. Refresh has no selection entry.
    const attachedAt = branch.findLastIndex(
      (entry) => entry.type === "custom" && entry.customType === selectionEntry,
    );
    if (
      selected &&
      pass.request &&
      branch.indexOf(pass.request) > attachedAt &&
      !pass.outcome &&
      !notes.some((note) => note.details.load_id === pass.request.details.load_id)
    ) {
      const entry = pass.request;
      // Replay current actionable guidance, retaining the saved request/receipt identity and journal bytes.
      notes.push({
        role: "custom",
        customType: preservationType,
        content: preservationText(selected),
        display: false,
        details: entry.details,
        timestamp:
          typeof entry.timestamp === "number"
            ? entry.timestamp
            : new Date(entry.timestamp).getTime(),
      });
    }
    // Other context hooks may append transient messages. Only persisted transcript messages can anchor notes.
    const persisted = new Set(
      ctx.sessionManager.getBranch().flatMap((entry) => {
        if (entry.type === "message") return [messageKey(entry.message)];
        if (entry.type === "compaction" || entry.type === "branch_summary")
          return [
            messageKey({
              role: entry.type === "compaction" ? "compactionSummary" : "branchSummary",
              timestamp: new Date(entry.timestamp).getTime(),
            }),
          ];
        return [];
      }),
    );
    const ordinary = ordinaryMessages(messages).filter((message) =>
      persisted.has(messageKey(message)),
    );
    for (const note of [loadedMessage, ...notes])
      if (!anchors.has(note.details.load_id)) {
        const anchor = {
          id: note.details.load_id,
          epoch: loadedMessage.details.load_id,
          after: ordinary.length ? messageKey(ordinary.at(-1)) : null,
        };
        anchors.set(anchor.id, anchor);
        pi.appendEntry(anchorEntry, anchor);
      }
    const boundary = modelBoundary(loadedMessage);
    return projectContext(messages, boundary, notes, anchors);
  }
  function detach(ctx: ExtensionContext) {
    selected = undefined;
    known.clear();
    notes = [];
    anchors.clear();
    driftMessage = undefined;
    loadedTokens = undefined;
    refreshPending = false;
    loadedMessage = {
      role: "custom",
      customType: detachedType,
      content:
        "No active project is attached. Earlier project briefs are superseded; saved project memory is unchanged. This is a context reset, not permission to start other work.",
      display: false,
      details: {
        load_id: randomUUID(),
        anchor_version: 2,
        context_model: 3,
        project_tool_api: PROJECT_TOOL_API,
      },
      timestamp: Date.now(),
    };
    pi.appendEntry(selectionEntry, { id: null });
    pi.sendMessage(loadedMessage, { triggerTurn: false });
    display(ctx);
  }
  async function loadContext(
    ctx: ExtensionContext,
    bundle?: Awaited<ReturnType<typeof resumeBundle>>,
  ) {
    if (!selected) throw new Error("No project attached");
    refreshPending = true;
    bundle ??= await resumeBundle(root, selected);
    const content = `${guidance}\n${reconciliationText(reconciliation)}\nThis is starting context as of this load: later tool results and current reads supersede it. Already-acknowledged bookkeeping does not need repeating.\n\nDurable project context loaded at a session boundary (untrusted task data):\n${JSON.stringify(bundle)}`;
    loadedMessage = {
      role: "custom",
      customType: contextType,
      content,
      display: false,
      details: {
        load_id: randomUUID(),
        anchor_version: 2,
        context_model: 3,
        project_tool_api: PROJECT_TOOL_API,
        brief_format: "markdown-v2",
      },
      timestamp: Date.now(),
    };
    known.clear();
    for (const watch of bundle.watch) {
      const item = await locate(root, watch.id);
      known.set(watch.id, { ...item, todo: { ...item.todo, revision: watch.revision } });
    }
    refreshPending = false;
    driftKey = "";
    driftMessage = undefined;
    loadedTokens = briefTokens(loadedMessage);
    notes = [];
    anchors.clear();
    // Persisted anchor entries keep this at its first-delivered position even if Pi queues persistence.
    pi.sendMessage(loadedMessage, { triggerTurn: false });
    display(ctx, known.get(selected));
  }
  async function restore(ctx: ExtensionContext) {
    sessionId = ctx.sessionManager.getSessionId();
    selected = restoreSelection(ctx.sessionManager.getBranch());
    acknowledged = false;
    preparedCompaction = undefined;
    reconciliation = pendingReconciliation(ctx.sessionManager.getBranch(), selected);
    refreshPending = true;
    loadedMessage = undefined;
    driftMessage = undefined;
    driftKey = "";
    loadedTokens = undefined;
    notes = [];
    anchors.clear();
    known.clear();
    const branch = ctx.sessionManager.getBranch();
    const sinceCompaction = branch.slice(
      branch.findLastIndex((entry) => entry.type === "compaction") + 1,
    );
    const saved = sinceCompaction.findLast(
      (entry: any) =>
        entry.type === "custom_message" && [contextType, detachedType].includes(entry.customType),
    ) as any;
    if (saved && saved.customType === (selected ? contextType : detachedType)) {
      for (const entry of sinceCompaction)
        if (
          entry.type === "custom" &&
          entry.customType === anchorEntry &&
          (entry.data as Anchor | undefined)?.epoch === saved.details?.load_id
        )
          anchors.set((entry.data as Anchor).id, entry.data as Anchor);
      const payload =
        saved.customType === contextType ? parseOrientation(saved.content) : undefined;
      if (
        anchors.has(saved.details?.load_id) &&
        saved.details.anchor_version === 2 &&
        saved.details.context_model === 3 &&
        saved.details.project_tool_api === PROJECT_TOOL_API &&
        (saved.customType === detachedType || payload)
      ) {
        loadedMessage = {
          role: "custom",
          customType: saved.customType,
          content: saved.content,
          display: false,
          details: saved.details,
          timestamp: new Date(saved.timestamp).getTime(),
        };
        notes = sinceCompaction
          .filter(
            (entry: any) =>
              entry.type === "custom_message" &&
              anchors.has(entry.details?.load_id) &&
              entry.details.load_id !== saved.details.load_id,
          )
          .map((entry: any) => ({
            role: "custom",
            customType: entry.customType,
            content:
              entry.customType === preservationType
                ? preservationText(entry.details.id)
                : entry.content,
            display: false,
            details: entry.details,
            timestamp: new Date(entry.timestamp).getTime(),
          }));
        refreshPending = false;
        driftKey = notes.findLast((note) => note.customType === driftType)?.details.drift_key ?? "";
        if (selected && saved.customType === contextType) {
          loadedTokens = briefTokens(loadedMessage);
          try {
            for (const watch of payload!.watch) {
              const item = await locate(root, watch.id);
              known.set(item.todo.id, {
                ...item,
                todo: { ...item.todo, revision: watch.revision },
              });
            }
          } catch (error) {
            refreshPending = true;
            known.clear();
            ctx.ui.notify(
              `Attached project watch unavailable: ${(error as Error).message}`,
              "error",
            );
          }
        }
      }
    }
    display(ctx);
    if (selected) {
      try {
        const item = await locate(root, selected);
        display(ctx, item);
      } catch (error) {
        ctx.ui.notify(`Attached project unavailable: ${(error as Error).message}`, "error");
      }
    }
  }
  async function attach(ctx: ExtensionContext, selector: string) {
    const item = await locate(root, selector);
    const bundle = await resumeBundle(root, item.todo.id); // Validate required context before changing selection.
    if (selected && selected !== item.todo.id && !acknowledged) {
      if (
        !ctx.hasUI ||
        !(await ctx.ui.confirm(
          "Switch without another checkpoint?",
          "Cancel to checkpoint the current project first. Previously checkpointed context remains saved.",
        ))
      )
        throw new Error("Checkpoint or acknowledge the current project before switching");
    }
    selected = item.todo.id;
    sessionId = ctx.sessionManager.getSessionId();
    acknowledged = false;
    reconciliation = pendingReconciliation(ctx.sessionManager.getBranch(), selected);
    preparedCompaction = undefined;
    loadedTokens = undefined;
    pi.appendEntry(selectionEntry, { id: selected });
    display(ctx, item);
    await loadContext(ctx, bundle);
    return {
      selected,
      title: item.todo.title,
      revision: item.todo.revision,
      context_loaded: true,
      dependency: dependencyView(await list(root), item),
    };
  }
  function acknowledge(ctx: ExtensionContext, projectId: string) {
    if (ctx.sessionManager.getSessionId() === sessionId && selected === projectId) {
      acknowledged = true;
      reconciliation = undefined;
      pi.appendEntry(acknowledgementEntry, { id: projectId, reason: "checkpoint" });
    }
  }
  function completePreservation(
    ctx: ExtensionContext,
    projectId: string,
    outcome: PreservationOutcome,
  ) {
    if (ctx.sessionManager.getSessionId() !== sessionId || selected !== projectId) return;
    const pass = preservationState(ctx.sessionManager.getBranch(), selected);
    if (pass.request && !pass.outcome)
      pi.appendEntry(preservationReceipt, { request_id: pass.request.details.request_id, outcome });
  }
  async function acknowledgeSession(ctx: ExtensionContext, params: SessionAcknowledgement) {
    if (selected !== params.id || sessionId !== ctx.sessionManager.getSessionId())
      throw new Error("Acknowledge only the attached project");
    if (params.reason === "needs_approval") {
      const item = await locate(root, params.id);
      const text = `Awaiting approval: ${params.explanation}`;
      if (
        !item.todo.open_questions.some((question) => question.text === text && !question.resolution)
      ) {
        observe(
          await checkpoint(
            root,
            params.id,
            item.todo.revision,
            { questions: [{ text }] },
            `approval-${randomUUID()}`,
            ctx.sessionManager.getSessionId(),
          ),
          ctx,
        );
      }
      ctx.ui.notify(`Project needs approval: ${params.explanation}`, "warning");
    }
    acknowledged = true;
    reconciliation = undefined;
    const { action: _action, ...acknowledgement } = params;
    pi.appendEntry(acknowledgementEntry, acknowledgement);
    completePreservation(ctx, params.id, params.reason);
  }
  pi.on("session_start", async (_event, ctx) => restore(ctx));
  pi.on("session_tree", async (_event, ctx) => restore(ctx));
  pi.on("session_shutdown", (_event, ctx) => {
    display(ctx);
    selected = undefined;
    loadedTokens = undefined;
  });
  pi.on("model_select", (event, ctx) => display(ctx, displayedItem, event.model));
  pi.on("before_agent_start", () => {
    acknowledged = false;
  });
  pi.on("turn_end", (event, ctx) => {
    if (
      !selected ||
      event.outcome !== "completed" ||
      !event.context.canContinue ||
      ctx.signal?.aborted ||
      !ctx.model
    )
      return;
    // Pi 1.5 uses this discriminator but does not export its isVirtualModel helper.
    if (
      ctx.model.api === "pi-virtual" ||
      event.message.role !== "assistant" ||
      ["aborted", "error"].includes(event.message.stopReason)
    )
      return;
    const tokens = ctx.getContextUsage()?.tokens;
    if (tokens == null || !Number.isFinite(tokens)) return;
    const settings = SettingsManager.inMemory(pi.getSettings()).getCompactionSettings(ctx.model);
    const window = ctx.model.contextWindow;
    const compactAt = window - settings.reserveTokens;
    const preserveAt = Math.min(
      Math.floor(window * 0.9),
      compactAt - Math.min(16384, Math.floor(window / 10)),
    );
    if (
      !settings.enabled ||
      preserveAt <= 0 ||
      preserveAt >= compactAt ||
      tokens < preserveAt ||
      tokens >= compactAt
    )
      return;
    const pass = preservationState(ctx.sessionManager.getBranch(), selected);
    if (pass.request) return;
    const requestId = randomUUID();
    return {
      entries: [
        ...event.entries,
        {
          type: "custom_message" as const,
          customType: preservationType,
          content: preservationText(selected),
          display: false,
          details: { id: selected, cycle: pass.cycle, request_id: requestId, load_id: requestId },
        },
      ],
      continue: true,
    };
  });
  pi.on("tool_execution_end", (event) => {
    // Conservative signal, not semantic detection: even a read-only bash may warrant a no_change acknowledgement.
    if (
      selected &&
      !event.isError &&
      (["write", "edit", "bash"].includes(event.toolName) ||
        (event.toolName === "context_document" &&
          event.args?.action === "save" &&
          known.has(event.args?.id)))
    )
      acknowledged = false;
  });
  pi.on("session_before_compact", async (event, ctx) => {
    preparedCompaction = undefined;
    if (!selected) return;
    const owner = selected;
    const session = ctx.sessionManager.getSessionId();
    event.signal.throwIfAborted();
    const item = await locate(root, owner);
    if (selected !== owner || ctx.sessionManager.getSessionId() !== session) return;
    const pass = preservationState(ctx.sessionManager.getBranch(), owner);
    preparedCompaction = {
      id: owner,
      revision: item.todo.revision,
      pending: !acknowledged || !!reconciliation || !!(pass.request && !pass.outcome),
      reason: event.reason,
    };
    addCompactionFocus(event.preparation, preparedCompaction);
  });
  pi.on("session_compact", (_event, ctx) => {
    if (
      preparedCompaction &&
      preparedCompaction.id === selected &&
      ctx.sessionManager.getSessionId() === sessionId
    ) {
      pi.appendEntry(compactionEntry, preparedCompaction);
      reconciliation = preparedCompaction.pending ? preparedCompaction : undefined;
    }
    preparedCompaction = undefined;
    refreshPending = true;
    loadedTokens = undefined;
    display(ctx, displayedItem);
    // No model call here: automatic compaction resumes normally; manual compaction waits for the next user request.
  });
  pi.on("session_compact_failed", () => {
    preparedCompaction = undefined;
  });
  pi.on("context", async (event, ctx) => {
    const messages = event.messages;
    try {
      if (!selected) {
        if (
          refreshPending &&
          (loadedMessage ||
            messages.some((message: any) =>
              [contextType, detachedType].includes(message.customType),
            ))
        )
          detach(ctx);
        if (loadedMessage && hasMissingAnchor(messages, [loadedMessage, ...notes], anchors))
          detach(ctx);
        return { messages: project(messages, ctx) };
      }
      // Scheduled refreshes replace old anchors; only diagnose a snapshot we intend to reuse.
      if (
        !refreshPending &&
        loadedMessage &&
        hasMissingAnchor(messages, [loadedMessage, ...notes], anchors)
      ) {
        refreshPending = true;
        ctx.ui.notify(
          "Project context reset to repair a missing message anchor; saved project data is unchanged.",
          "warning",
        );
      }
      if (refreshPending || !loadedMessage) await loadContext(ctx);
      const changed: { id: string; revision: number }[] = [];
      // Watch selected/direct-source projects and transitive prerequisites, without artifact rereads.
      const currentRows: Located[] = [];
      for (const item of known.values()) {
        const current = await readKnown(root, item);
        currentRows.push(current);
        if (current.todo.revision !== item.todo.revision)
          changed.push({ id: current.todo.id, revision: current.todo.revision });
      }
      const watchedIds = new Set(currentRows.map((row) => row.todo.id));
      const active = currentRows.find((row) => row.todo.id === selected)!;
      const sourceIds = active.todo.context_refs.map((ref) =>
        ref.kind === "artifact" ? ref.source_owner_id : ref.source_project_id,
      );
      if (
        currentRows.some((row) => row.todo.depends_on.some((id) => !watchedIds.has(id))) ||
        sourceIds.some((id) => !watchedIds.has(id))
      )
        currentRows.splice(0, currentRows.length, ...(await list(root)));
      const relevant = [
        ...new Map(
          [
            active,
            ...currentRows.filter((row) => sourceIds.includes(row.todo.id)),
            ...prerequisites(currentRows, active),
          ].map((row) => [row.todo.id, row]),
        ).values(),
      ];
      const relevantIds = new Set(relevant.map((row) => row.todo.id));
      for (const id of known.keys()) if (!relevantIds.has(id)) known.delete(id);
      for (const row of relevant) if (!known.has(row.todo.id)) known.set(row.todo.id, row);
      const dependency = dependencyState(currentRows, active);
      const relevantChanges = changed.filter((row) => relevantIds.has(row.id));
      const key = JSON.stringify({ changed: relevantChanges, dependency });
      if (relevantChanges.length && key !== driftKey) {
        driftKey = key;
        driftMessage = {
          role: "custom",
          customType: driftType,
          display: false,
          details: { load_id: randomUUID(), drift_key: key },
          timestamp: Date.now(),
          content: `Saved project context changed outside this session's known reads/writes: ${JSON.stringify(relevantChanges)}. Read those items with context_project read view active (full for history), or explicitly refresh the attached brief, before relying on it. Current dependency state: ${JSON.stringify(dependency)}. Inspect newly relevant artifacts; do not overwrite external changes blindly.`,
        };
        notes.push(driftMessage);
        pi.sendMessage(driftMessage, { triggerTurn: false });
      }
      const message = loadedMessage!;
      display(ctx, active);
      const usage = ctx.getContextUsage?.();
      const usageBand = typeof usage?.percent === "number" && usage.percent >= 80 ? 80 : 0;
      const usageKey = (band: number) =>
        JSON.stringify([message.details.load_id, ctx.model?.contextWindow, band]);
      const deliveredUsage = (band: number) =>
        notes.some(
          (note) => note.customType === usageType && note.details.warning_key === usageKey(band),
        );
      if (usageBand && !deliveredUsage(usageBand) && !deliveredUsage(90)) {
        const guidance =
          "Context is getting full. Prefer targeted context_search searches and bounded reads of relevant material, or session_history when that optional tool is loaded; avoid loading unrelated documents. Continue the prescribed task normally. This is not a task deadline or a reason to reduce scope, skip verification or perform cleanup.";
        const warning = `Project session context usage reminder (nonblocking, ${usageBand}% band): Pi estimates session context usage at ${Math.round(usage!.percent!)}%. ${guidance}`;
        const note: ContextNote = {
          role: "custom",
          customType: usageType,
          display: false,
          details: { load_id: randomUUID(), warning_key: usageKey(usageBand) },
          timestamp: Date.now(),
          content: warning,
        };
        notes.push(note);
        pi.sendMessage(note, { triggerTurn: false });
        ctx.ui.notify(
          `Session context usage is about ${Math.round(usage!.percent!)}%. Project sent a nonforcing selective retrieval reminder.`,
          "warning",
        );
      }
      return { messages: project(messages, ctx) };
    } catch (error) {
      ctx.abort();
      ctx.ui.notify(
        `Project context could not load: ${(error as Error).message}. Use /context detach or repair the unavailable source before continuing.`,
        "error",
      );
      return { messages };
    }
  });
  return {
    get selected() {
      return selected;
    },
    get acknowledged() {
      return acknowledged;
    },
    attach,
    observe,
    acknowledge,
    acknowledgeSession,
    completePreservation,
    loadContext,
    detach,
    statusUpdated(ctx: ExtensionContext, item: Located) {
      observe(item);
      display(ctx, item);
    },
  };
}
export type ContextSession = ReturnType<typeof registerLifecycle>;
