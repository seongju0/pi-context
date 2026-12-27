import type { DatabaseSync } from "node:sqlite";
import { fail, object, pageOutput, uuid } from "./evidence.ts";
import type { Native } from "./evidence.ts";
import { openRoamStore, entries, entryReader } from "./roam-store.ts";
import {
  decisionRecoveryPreamble,
  memorySections,
  memorySectionOpenings,
  splitMemoryNotice,
} from "../roam/prompt-format.ts";

export const roamLimits = {
  "max-records": 50_000,
  "max-record-bytes": 4 * 1024 * 1024,
  "max-bytes": 64 * 1024 * 1024,
  "max-output-bytes": 65_536,
};

type Scope = {
  store: string;
  project: string;
  conversation: number;
  through?: number;
  offset: number;
  limit: number;
  limits: typeof roamLimits;
};
const contextTools = new Set([
  "seongju__pi_context__memory__project",
  "seongju__pi_context__memory__create_project",
  "seongju__pi_context__memory__session",
  "seongju__pi_context__memory__document",
  "seongju__pi_context__memory__search",
  "seongju__pi_context__memory__maintain",
  "seongju__pi_context__memory__distill",
]);
const nonPersonAuthors = new Set(["agent", "subagent", "conversation", "plugin"]);
const approvalOpening = "Remember what changes decisions. ";
const approvalEnd =
  "\nUse maintain only for the attached project within current authorization. Do not edit a read-only archive.\n\n";
type MemoryPart = keyof typeof memorySections;

function natural(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function readMemorySection(section: string, part: MemoryPart) {
  const key = memorySections[part];
  const tag = `<${key}>\n`;
  if (section.startsWith(tag)) {
    const end = `\n</${key}>`;
    if (!section.endsWith(end)) return;
    section = section.slice(tag.length, -end.length);
  }
  let pos = 0;
  const take = (prefix: string) => {
    if (!section.startsWith(prefix, pos)) return false;
    pos += prefix.length;
    return true;
  };
  // Follow the generated Owner prefix. Literal blocks can contain any heading or
  // fake metadata; advance past them only via their own exact delimiter.
  function fence(language: "json" | "text") {
    const start = section.indexOf("\n", pos);
    if (start < 0) return;
    const opening = section.slice(pos, start);
    if (!opening.endsWith(language)) return;
    const ticks = opening.slice(0, -language.length);
    if (!/^`{3,}$/.test(ticks)) return;
    const close = section.indexOf(`\n${ticks}\n\n`, start);
    if (close < 0) return;
    pos = close + ticks.length + 3;
    return section.slice(start + 1, close);
  }
  const metadata = () => {
    const json = fence("json");
    if (json === undefined) return;
    try {
      const parsed: unknown = JSON.parse(json);
      if (object(parsed)) return parsed;
    } catch {
      // No raw parser errors or alternate lookup in prose.
    }
  };
  if (part === "identity" && take(decisionRecoveryPreamble.open)) {
    const close = section.indexOf(decisionRecoveryPreamble.close, pos);
    if (close < 0) return;
    pos = close + decisionRecoveryPreamble.close.length;
  }
  if (part === "identity" && take(approvalOpening)) {
    // The guidance body changes between releases. Only the first Brief heading
    // can end the generated preamble; never try again later in saved prose.
    const brief = section.indexOf("\n# Context brief", pos) + 1;
    if (
      brief < pos + approvalEnd.length ||
      !section.startsWith(approvalEnd, brief - approvalEnd.length)
    )
      return;
    pos = brief;
  }
  if (!take(memorySectionOpenings[part])) return;
  const owner = metadata();
  if (owner?.context_model !== 3 || !uuid(owner.selected)) return;
  const legacy = part === "identity" && section.slice(pos) !== splitMemoryNotice;
  const revision = () => {
    if (
      !take("Title\n\n") ||
      fence("text") === undefined ||
      !take("Outcome\n\n") ||
      fence("text") === undefined ||
      !take("## Open questions\n\n")
    )
      return null;
    if (!take("No unresolved questions supplied.\n\n")) {
      let questions = 0;
      while (take(`### Question ${questions + 1}\n\n`)) {
        if (fence("json") === undefined || fence("text") === undefined) return null;
        questions++;
      }
      if (!questions) return null;
    }
    const facts = metadata();
    return facts &&
      facts.id === owner.selected &&
      natural(facts.revision) &&
      take(legacy ? "## Project Brief\n\n" : "## Document index\n\n")
      ? facts.revision
      : null;
  };
  return {
    owner: owner.selected,
    legacy,
    revision: legacy || part === "catalog" ? revision() : undefined,
  };
}

function projectMemory(
  sections: Record<string, unknown> | undefined,
  project: string,
  baseline: boolean,
) {
  let recorded = 0;
  let sectionChars = 0;
  let owner: string | undefined;
  let revision: number | null | undefined;
  let legacy = false;
  let present = 0;
  for (const part of Object.keys(memorySections) as MemoryPart[]) {
    const value = sections?.[memorySections[part]];
    if (value === undefined) continue;
    recorded++;
    if (value === null) continue;
    if (typeof value !== "string") return { observation: "owner_unknown" } as const;
    const fact = readMemorySection(value, part);
    if (!fact || (owner && owner !== fact.owner.toLowerCase()))
      return { observation: "owner_unknown" } as const;
    owner = fact.owner.toLowerCase();
    present++;
    sectionChars += value.length;
    legacy ||= fact.legacy;
    if (fact.revision !== undefined) revision = fact.revision;
  }
  if (!recorded) return { observation: baseline ? "baseline_absent" : "not_recorded" } as const;
  if (!present) return { observation: "section_cleared" } as const;
  if (owner !== project.toLowerCase()) return { observation: "other_owner" } as const;
  if (legacy ? present === 1 : present === 3) {
    return {
      observation: "matched",
      section_chars: sectionChars,
      owner_revision: revision ?? null,
    } as const;
  }
  return {
    observation: "section_patch",
    section_chars: sectionChars,
    ...(revision === undefined ? {} : { owner_revision: revision }),
  } as const;
}

function analyze(db: DatabaseSync, scope: Scope) {
  const rows = entries(db, scope.conversation, scope.through, scope.limits["max-records"]);
  const ids = new Set(rows.map((row) => row.id));
  const timeline: Native[] = [];
  const gaps = new Set<string>();
  const heads = new Set<number>();
  const summary = {
    entries: rows.length,
    human_inputs: 0,
    compaction_records: 0,
    distinct_compaction_heads: 0,
    reset_records: 0,
    project_memory: {
      matched: 0,
      section_patch: 0,
      other_owner: 0,
      owner_unknown: 0,
      baseline_absent: 0,
      not_recorded: 0,
      section_cleared: 0,
    },
    first_project_memory: null as Native | null,
    last_project_memory: null as Native | null,
    codemode_results: 0,
    codemode_call_lists_unknown: 0,
    context_calls_by_tool: {} as Record<string, number>,
    context_call_outcomes: { ok: 0, error: 0, cancelled: 0, unknown: 0 },
  };
  const read = entryReader(db, scope.conversation);
  let bytes = 0;
  let baselinePending = false;
  for (const row of rows) {
    bytes += row.bytes;
    if (row.bytes > scope.limits["max-record-bytes"] || bytes > scope.limits["max-bytes"])
      fail("roam_record_budget_exceeded");
    const record = read(row.id);
    const emit = (unit: string, detail: Native = {}) => {
      if (timeline.length >= roamLimits["max-records"]) fail("roam_timeline_budget_exceeded");
      timeline.push({
        entry_id: row.id,
        segment: summary.compaction_records + summary.reset_records,
        unit,
        ...detail,
      });
    };
    if (record.kind === "pi.harness.input" || record.data?.harness === "drawn") {
      const author = record.data?.author?.kind;
      if (author === "person") {
        summary.human_inputs++;
        emit("human_input");
      } else if (!nonPersonAuthors.has(author)) gaps.add("input_author_unknown");
      continue;
    }
    const model = Array.isArray(record.model) && object(record.model[0]) ? record.model[0] : null;
    switch (record.kind) {
      case "pi.compaction": {
        summary.compaction_records++;
        baselinePending = natural(record.head) && record.head <= row.id;
        if (!baselinePending) {
          gaps.add("compaction_head_unknown");
          emit("compaction", { first_observed_head: null });
          break;
        }
        const first = !heads.has(record.head);
        heads.add(record.head);
        emit("compaction", {
          first_observed_head: first,
          // A cut may point outside the selected conversation. Keep that ID private.
          ...(ids.has(record.head) ? { head_entry_id: record.head } : {}),
        });
        break;
      }
      case "pi.reset":
        summary.reset_records++;
        // Durable replaces the write-time `head: "self"` with this entry's ID.
        baselinePending = record.head === row.id;
        if (!baselinePending) gaps.add("reset_head_unknown");
        emit("reset");
        break;
      case "pi.system": {
        const baseline = baselinePending;
        baselinePending = false;
        const observation =
          !model || (model.sections !== undefined && !object(model.sections))
            ? ({ observation: "owner_unknown" } as const)
            : projectMemory(model.sections, scope.project, baseline);
        const kind = observation.observation;
        summary.project_memory[kind]++;
        if (kind === "owner_unknown") gaps.add("project_memory_owner_unknown");
        if ("owner_revision" in observation && observation.owner_revision === null)
          gaps.add("project_memory_revision_unknown");
        if (kind === "matched") {
          const fact = { entry_id: row.id, ...observation };
          summary.first_project_memory ??= fact;
          summary.last_project_memory = fact;
        }
        emit("project_memory", { baseline, ...observation });
        break;
      }
      case "pi.tool-result": {
        if (!model || typeof model.toolName !== "string") gaps.add("tool_result_name_unknown");
        if (model?.toolName !== "codemode") break;
        summary.codemode_results++;
        const batch = model.isError === false ? "ok" : model.isError === true ? "error" : "unknown";
        const calls: unknown = model.details?.calls;
        if (batch === "unknown") gaps.add("codemode_result_outcome_unknown");
        if (
          !Array.isArray(calls) ||
          calls.some((call) => !object(call) || typeof call.name !== "string")
        ) {
          summary.codemode_call_lists_unknown++;
          gaps.add("codemode_call_capture_unknown");
          emit("codemode_capture_unknown", { batch_outcome: batch });
        }
        if (!Array.isArray(calls)) break;
        for (const [index, call] of calls.entries()) {
          if (!object(call) || !contextTools.has(call.name)) continue;
          const status: unknown = call.status;
          const outcome =
            status === "ok" || status === "error" || status === "cancelled" ? status : "unknown";
          if (outcome === "unknown") gaps.add("context_call_outcome_unknown");
          summary.context_call_outcomes[outcome]++;
          summary.context_calls_by_tool[call.name] =
            (summary.context_calls_by_tool[call.name] ?? 0) + 1;
          emit("context_call", {
            call_index: index,
            tool: call.name,
            outcome,
            batch_outcome: batch,
          });
        }
        break;
      }
    }
  }
  summary.distinct_compaction_heads = heads.size;
  return pageOutput(
    {
      schema_version: 1,
      status: gaps.size ? "partial" : "complete",
      scope: {
        command: "roam",
        host: "roam",
        project: scope.project,
        conversation_id: scope.conversation,
        context_call_attribution: "conversation_only",
        requested_through_entry_id: scope.through ?? null,
      },
      snapshot: {
        first_entry_id: rows[0].id,
        through_entry_id: rows.at(-1)!.id,
      },
      coverage: { reasons: [...gaps], consumed: { records: rows.length, record_bytes: bytes } },
      summary,
    },
    "timeline",
    timeline,
    scope.offset,
    scope.limit,
    scope.limits["max-output-bytes"],
  );
}

export function analyzeRoam(scope: Scope): string {
  if (
    scope.limit > 200 ||
    Object.entries(roamLimits).some(
      ([key, max]) => scope.limits[key as keyof typeof roamLimits] > max,
    )
  )
    fail("invalid_limit");
  const db = openRoamStore(scope.store);
  try {
    db.exec(
      "PRAGMA query_only = ON; PRAGMA trusted_schema = OFF; PRAGMA temp_store = MEMORY; BEGIN",
    );
    return analyze(db, scope);
  } finally {
    db.close();
  }
}
