import type { DatabaseSync } from "node:sqlite";
import { agentTool, type Static } from "@earendil-works/pi-roam/v1";
import { artifactPageInRead, artifactLinesInRead } from "../core/projects/artifacts.ts";
import {
  renderCompactOrientation,
  renderCompactSections,
  type OrientationPresentation,
} from "../core/projects/orientation-presentation.ts";
import { searchInRead } from "../core/projects/project-search.ts";
import { search } from "../core/projects/search.ts";
import { orientationInRead, type OrientationBundle } from "../core/projects/session.ts";
import { configuredRoot } from "../core/projects/storage.ts";
import { readRows, withExistingRead } from "../core/shared/database.ts";
import { cursorPage } from "../core/shared/retrieval.ts";
import { Memory, type Characters, type Lines, type Project, type Search } from "./contract.ts";
import { roamSections } from "./prompt-format.ts";

export function storePath() {
  const path = configuredRoot();
  // A misconfigured test must never fall through to the user store.
  if (
    process.env.NODE_TEST_CONTEXT &&
    (path !== process.env.PI_CONTEXT_ROAM_FIXTURE || !path.endsWith("/roam-fixture.sqlite"))
  )
    throw new Error("Fixture required");
  return path;
}
export function documentLines(project: string, input: Static<typeof Lines>, signal?: AbortSignal) {
  return read(signal, (db, root) =>
    artifactLinesInRead(db, root, project, input.id, {
      start_line: input.start_line,
      end_line: input.end_line,
      expected_version: input.version,
    }),
  );
}
// The host resolves the store; neither the model nor a workspace supplies a path.
function read<T>(
  signal: AbortSignal | undefined,
  operation: (db: DatabaseSync, root: string) => T,
) {
  return withExistingRead(storePath(), operation, signal);
}
export function discover(input: Static<typeof Project>, signal?: AbortSignal) {
  return read(signal, (db, root) => {
    const matches = search(readRows(db, root), input.query);
    const page = cursorPage(matches, input, input.query, (row) => row.id, 20);
    return {
      ...page,
      items: page.items.map(({ id, title, status, outcome, revision }) => ({
        id,
        title,
        status,
        outcome,
        revision,
      })),
    };
  });
}
export function orientation(project: string, signal?: AbortSignal) {
  return read(signal, (db, root) => orientationInRead(db, root, project));
}
const documentTool = agentTool(Memory.name, "document");
const onDemandWarning =
  "Hiding removes the topic from the active index and ordinary Roam search here and in referencing projects.";
const roamOrientationPresentation: OrientationPresentation = {
  omitDirectory: true,
  inlineDocumentRead: (read, selected) =>
    read.id === selected
      ? {
          read: {
            tool: documentTool,
            input: { id: read.artifact_id, version: read.expected_version },
          },
        }
      : {},
  documentRead: { tool: documentTool, input_fields: { id: "artifact_id", version: "version" } },
  documentReadGuidance:
    "To read a selected-owner document, use document_read.tool with input_fields mapping each argument to its descriptor field. This mapping does not apply to foreign documents.",
  reviewGuidance:
    "Review once when relevant to the work, not on every turn. Use distill to inspect, then read pinned evidence via document/search. Propose exact before/after lessons with rationale, scope and uncertainty. Hiding removes a topic from the active index and ordinary Roam search here and in referencing projects. Keep its full artifact ID in the discoverable Brief before hiding; a recorded version is provenance and can go stale. Preview and show estimated savings for this orientation only. Ask before cleanup: require explicit approval of the specific changes. Size or age alone is not a reason to cut. Only then use maintain if allowed, with fresh pins and receipts/readback. Stop on drift or a partial save.",
  onDemandWarning,
  excludedFromEstimate: "worker guidance",
};

export function renderRoamOrientation(bundle: OrientationBundle) {
  return renderCompactOrientation(bundle, roamOrientationPresentation);
}
export function prompt(project: string, signal?: AbortSignal) {
  return renderRoamOrientation(orientation(project, signal)).text;
}

export const roamSectionPresentation = { ...roamOrientationPresentation, sections: roamSections };

export function renderRoamSections(bundle: OrientationBundle) {
  return renderCompactSections(bundle, roamSectionPresentation);
}

export function promptSections(project: string, signal?: AbortSignal) {
  const {
    sections: [identity, brief, catalog],
  } = renderRoamSections(orientation(project, signal));
  return { identity, brief, catalog };
}
export function documentPage(
  project: string,
  input: Static<typeof Characters>,
  signal?: AbortSignal,
) {
  return read(signal, (db, root) =>
    artifactPageInRead(db, root, project, input.id, input.offset, input.limit, input.version),
  );
}
export function passages(project: string, input: Static<typeof Search>, signal?: AbortSignal) {
  return read(signal, (db, root) => {
    const { results, next_cursor } = searchInRead(
      db,
      root,
      { ...input, selector: project },
      signal,
    );
    return {
      next_cursor,
      results: results.map(
        ({ owner_id, source_kind, excerpt, artifact_id, artifact_version, match_offset }) => ({
          owner_id,
          source_kind,
          excerpt,
          ...(artifact_id && owner_id === project
            ? {
                artifact_id,
                version: artifact_version,
                offset: Math.max(0, (match_offset ?? 0) - 80),
              }
            : {}),
        }),
      ),
    };
  });
}
