// Reject retired requests before approval and replay. This is not a decoder:
// old writes must never be translated into current project mutations.
export function rejectRetiredLinear(changes: unknown) {
  if (changes && typeof changes === "object" && Object.hasOwn(changes, "linear"))
    throw new Error(
      "changes.linear is retired, including retries; read the project and use external_links",
    );
}
export function rejectRetiredProject4Changes(input: unknown) {
  if (
    input &&
    typeof input === "object" &&
    [
      "current_state",
      "evidence",
      "decisions",
      "references",
      "consult_on_demand_decisions",
      "restore_decisions",
    ].some((key) => Object.hasOwn(input, key))
  )
    throw new Error(
      "Project4 findings, decisions and references are retired; read and update the Brief or owning topic with context_document. Read the source archive for historical provenance; use questions for unresolved approval needs.",
    );
}

// Preserve the exported failure contract without putting nesting back into storage.
export type MoveInput = { id: string; parent: string; revision: number };
export async function prepareMove(_root: string, _input: MoveInput): Promise<never> {
  throw new Error(
    "Project nesting/move is retired; use context_link to associate independent projects",
  );
}
export async function move(
  _root: string,
  _input: MoveInput,
  _signal?: AbortSignal,
): Promise<never> {
  throw new Error(
    "Project nesting/move is retired; use context_link to associate independent projects",
  );
}
