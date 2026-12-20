import type { Fact, Native } from "./evidence.ts";

function inProject(row: Fact, project: string) {
  if (row.context_operation)
    return row.attribution === "explicit_project" || row.attribution === "selected_project";
  if (row.left_project) return true;
  return (
    row.selected_owner === project &&
    ["selection_change", "saved_load", "compaction", "user_message", "assistant_message"].includes(
      row.unit,
    )
  );
}

function count(totals: Record<string, number>, key: string) {
  totals[key] = (totals[key] ?? 0) + 1;
}

// Rows arrive in ancestry order, grouped by pinned snapshot. Never join sessions
// by session ID or infer execution order inside a recorded batch.
export function continuity(events: Fact[], project: string) {
  const timeline: Fact[] = [];
  const segments: Native[] = [];
  const reads = new Map<string, Fact>();
  const saves = new Map<string, Fact>();
  let source: string | undefined;
  let segment: Native | undefined;
  const summary = {
    basis: "observed_in_window_including_inherited_and_unresolved",
    project_sources: 0,
    segments: 0,
    selected_compactions: 0,
    operations: 0,
    operation_mix: {} as Record<string, number>,
    errors: 0,
    unknown_or_unfinished: 0,
    document_reads: 0,
    document_saves: 0,
    reads_after_prior_segment_save: 0,
    repeated_pinned_ranges: 0,
  };
  for (const row of events) {
    const { unit, evidence: ref, compactions_before_or_at: depth } = row;
    if (source !== ref.source.path) {
      source = ref.source.path;
      segment = undefined;
      reads.clear();
      saves.clear();
    }

    if (!inProject(row, project)) continue;

    if (!segment || segment.depth !== depth) {
      if (!segment) summary.project_sources++;
      segment = {
        source: ref.source,
        depth,
        timeline_offset: timeline.length,
        first_entry: ref.entry,
        last_entry: ref.entry,
        origins: {},
        operation_mix: {},
        user_messages: 0,
        assistant_messages: 0,
        saved_loads: 0,
        direct_calls: 0,
        nested_executions: 0,
        errors: 0,
        unknown_or_unfinished: 0,
        document_reads: 0,
        document_saves: 0,
        reads_after_prior_segment_save: 0,
        repeated_pinned_ranges: 0,
      };
      segments.push(segment);
    }
    timeline.push(row);
    segment.last_entry = ref.entry;
    count(segment.origins, row.origin_bucket);
    if (unit === "compaction") {
      segment.boundary = ref.entry;
      summary.selected_compactions++;
    }
    if (unit === "user_message") segment.user_messages++;
    if (unit === "assistant_message") segment.assistant_messages++;
    if (unit === "saved_load") {
      segment.saved_loads++;
      segment.first_load ??= ref.entry;
      if (row.brief_chars !== undefined) segment.last_recorded_brief_chars = row.brief_chars;
      if (row.index_entries !== undefined) segment.last_recorded_index_entries = row.index_entries;
      if (row.saved_revision !== undefined)
        segment.last_recorded_load_revision = row.saved_revision;
    }
    if (!row.context_operation) continue;
    summary.operations++;
    const operation = row.action ? row.tool + "." + row.action : row.tool;
    count(segment.operation_mix, operation);
    count(summary.operation_mix, operation);
    if (unit === "direct_call") segment.direct_calls++;
    else segment.nested_executions++;
    segment.first_operation ??= ref.entry;
    if (row.outcome === "error") {
      summary.errors++;
      segment.errors++;
      segment.first_error ??= ref.entry;
    } else if (row.outcome !== "ok") {
      summary.unknown_or_unfinished++;
      segment.unknown_or_unfinished++;
    }
    // Selection alone doesn't identify a document's owner.
    if (row.tool !== "context_document" || row.requested_owner !== project) continue;
    const id = row.artifact_id;
    if (row.action === "save") {
      summary.document_saves++;
      segment.document_saves++;
      segment.last_save = ref.entry;
      // Only link across distinct segments, never within a batch.
      if (id && row.outcome === "ok") saves.set(id, row);
    }
    if (row.action !== "read") continue;
    summary.document_reads++;
    segment.document_reads++;
    segment.first_read ??= ref.entry;
    if (!id) continue;
    const prior = saves.get(id);
    if (prior && prior.compactions_before_or_at < depth) {
      row.prior_save_entry = prior.evidence.entry;
      summary.reads_after_prior_segment_save++;
      segment.reads_after_prior_segment_save++;
    }
    if (!row.expected_version) continue;
    const key = JSON.stringify([
      id,
      row.expected_version,
      row.start_line,
      row.end_line,
      row.offset ?? 0,
      row.limit,
    ]);
    const previous = reads.get(key);
    if (previous && previous.evidence.entry !== ref.entry) {
      row.previous_range_entry = previous.evidence.entry;
      summary.repeated_pinned_ranges++;
      segment.repeated_pinned_ranges++;
    }
    reads.set(key, row);
  }
  summary.segments = segments.length;
  return { summary, segments, timeline };
}
