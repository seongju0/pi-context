import type { DatabaseSync } from "node:sqlite";
import { agentTool, type Static } from "@earendil-works/pi-roam/v1";
import { artifactPageInRead, artifactLinesInRead } from "../core/projects/artifacts.ts";
import { renderOrientationMarkdown } from "../core/projects/brief.ts";
import { searchInRead } from "../core/projects/project-search.ts";
import { search } from "../core/projects/search.ts";
import { orientationInRead } from "../core/projects/session.ts";
import { configuredRoot } from "../core/projects/storage.ts";
import { readRows, withExistingRead } from "../core/shared/database.ts";
import { cursorPage } from "../core/shared/retrieval.ts";
import { Memory, type Characters, type Lines, type Project, type Search } from "./contract.ts";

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
export function prompt(project: string, signal?: AbortSignal) {
  return renderOrientationMarkdown(orientation(project, signal), {
    omitDirectory: true,
    // CLI descriptors use the owner ID as `id`. Roam takes the artifact ID
    // and cannot open a direct source without switching the attachment.
    readHint: ({ id, artifact_id, expected_version }) =>
      id === project
        ? {
            tool: agentTool(Memory.name, "document"),
            input: { id: artifact_id, version: expected_version },
          }
        : undefined,
  });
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
