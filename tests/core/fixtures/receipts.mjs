import assert from "node:assert/strict";

/** The same successful-write contract applies to both model-visible hosts. */
export function assertWriteReceipt(name, params, response, { details = false } = {}) {
  const contract = {
    context_project: {
      create: [["saved", "id", "revision"], ["dependency"]],
      update: [
        ["saved", "revision"],
        ["question_ids", "external_link_ids", "status", "dependency", "affected_dependents"],
      ],
    },
    context_document: {
      save: [
        ["saved", "revision", "version", ...(!params.artifact_id ? ["artifact_id"] : [])],
        ["status"],
      ],
      set_context_state: [["saved", "revision", "context_refreshed"], []],
    },
    context_session: { acknowledge: [["acknowledged"], []] },
  }[name]?.[params.action];
  if (!contract || response.isError) return;
  const data = response.structuredContent;
  const [required, optional] = contract;
  assert.deepEqual(
    Object.keys(data)
      .filter((key) => !optional.includes(key))
      .sort(),
    required.sort(),
  );
  assert.deepEqual(JSON.parse(response.content[0].text), data);
  if (details) assert.deepEqual(response.details, data);
  else assert.equal(response.details, undefined);
  if (data.dependency) {
    assert.deepEqual(Object.keys(data.dependency).sort(), [
      "dependencies_satisfied",
      "dependents",
      "review_required",
      "waiting_on",
    ]);
    for (const row of data.dependency.waiting_on)
      assert.deepEqual(Object.keys(row).sort(), ["id", "status"]);
  }
  for (const row of data.affected_dependents ?? []) {
    assert.deepEqual(Object.keys(row).sort(), [
      "dependencies_satisfied",
      "id",
      "review_required",
      "revision",
      "status",
      "waiting_on",
    ]);
    for (const waiting of row.waiting_on)
      assert.deepEqual(Object.keys(waiting).sort(), ["id", "status"]);
  }
}
