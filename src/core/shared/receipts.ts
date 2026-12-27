/**
 * Tool-receipt formatting, artifact-upsert validation, and DB-backed link metadata
 * enrichment for the Pi adapter to prevent response-shape drift.
 */
import { externalLinkId } from "../projects/external-links.ts";
import { withRead } from "./database.ts";
import { projectLinks, projectLinkSummary } from "../links/links.ts";
import type { Changes, Todo } from "../projects/state.ts";
import type { Located } from "../projects/storage.ts";
import type { effects } from "../projects/dependencies.ts";

type ProjectEffects = ReturnType<typeof effects>;

function dependencyReceipt(dependency: ProjectEffects["dependency"]) {
  return {
    dependencies_satisfied: dependency.dependencies_satisfied,
    waiting_on: dependency.waiting_on.map(({ id, status }) => ({ id, status })),
    review_required: dependency.review_required,
    dependents: dependency.dependents,
  };
}

export function createReceipt(created: ProjectEffects) {
  return {
    saved: true as const,
    id: created.todo.id,
    revision: created.todo.revision,
    ...(created.todo.depends_on.length
      ? { dependency: dependencyReceipt(created.dependency) }
      : {}),
  };
}

export function projectMetadata<T extends { todo: Todo }>(root: string, data: T) {
  return { ...data, links: withRead(root, (db) => projectLinks(db, data.todo.id)) };
}

export function discoveryMetadata<T extends { id: string }>(root: string, rows: T[]) {
  return withRead(root, (db) =>
    rows.map((row) => ({ ...row, links: projectLinkSummary(db, row.id) })),
  );
}

export function checkpointReceipt(
  id: string,
  beforeTodo: Todo,
  updated: ProjectEffects,
  changes: Changes,
) {
  const base = updated.todo.last_checkpoint?.base_revision;
  const createdQuestions = changes.questions?.filter((question) => !question.id).length ?? 0;
  const questionIds = createdQuestions
    ? updated.todo.open_questions.slice(-createdQuestions).map((question) => question.id)
    : [];
  const linkIds =
    base === undefined
      ? []
      : (changes.external_links?.add ?? []).map((_, ordinal) => externalLinkId(id, base, ordinal));
  const ids = {
    ...(questionIds.length ? { question_ids: questionIds } : {}),
    ...(linkIds.length ? { external_link_ids: linkIds } : {}),
  };
  const changedDependencies =
    updated.todo.status !== beforeTodo.status ||
    JSON.stringify(updated.todo.depends_on) !== JSON.stringify(beforeTodo.depends_on);
  return {
    saved: true,
    revision: updated.todo.revision,
    ...ids,
    ...(updated.todo.status !== beforeTodo.status ? { status: updated.todo.status } : {}),
    ...(changedDependencies &&
    (updated.todo.depends_on.length ||
      updated.affected_dependents.length ||
      changes.depends_on !== undefined)
      ? {
          dependency: dependencyReceipt(updated.dependency),
          affected_dependents: updated.affected_dependents.map((row) => ({
            id: row.id,
            status: row.status,
            revision: row.revision,
            dependencies_satisfied: row.dependencies_satisfied,
            waiting_on: row.waiting_on.map(({ id, status }) => ({ id, status })),
            review_required: row.review_required,
          })),
        }
      : {}),
  };
}
export function tightenReceipt(updated: Located) {
  return { saved: true, revision: updated.todo.revision, context_refreshed: false };
}
export function validateArtifactUpsertParams(params: Record<string, any>): void {
  if (["start_line", "end_line", "offset", "limit"].some((key) => params[key] !== undefined))
    throw new Error("Read fields are not valid on document save");
  if (params.body !== undefined && params.body_edits !== undefined)
    throw new Error("body and body_edits cannot be combined");
  const required = params.artifact_id
    ? ["revision", "expected_version"]
    : ["revision", "title", "kind", "description", "lifecycle", "required", "body"];
  const missing = required.filter((field) => params[field] === undefined);
  if (missing.length)
    throw new Error("document save missing required fields: " + missing.join(", "));
  if (!params.artifact_id && params.body_edits !== undefined)
    throw new Error("body_edits requires an existing artifact_id");
}
export function artifactUpsertReceipt<
  T extends Located & { artifact_id: string; before_status?: Todo["status"] },
>(params: Record<string, any>, updated: T, beforeTodo?: Todo) {
  const document = updated.documents.find((row) => row.id === updated.artifact_id);
  if (!document) throw new Error("Updated artifact is missing from the committed catalog");
  const beforeStatus = updated.before_status ?? beforeTodo?.status;
  return {
    saved: true,
    revision: updated.todo.revision,
    ...(!params.artifact_id ? { artifact_id: updated.artifact_id } : {}),
    version: document.current_version,
    ...(beforeStatus !== undefined && beforeStatus !== updated.todo.status
      ? { status: updated.todo.status }
      : {}),
  };
}
