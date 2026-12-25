import type { TestHarness } from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { memorySections } from "../../src/roam/prompt-format.ts";

export function shownMemory(h: TestHarness) {
  return Object.fromEntries(
    Object.values(memorySections).flatMap((key) => {
      const text = h.sections().get(key);
      return text === undefined ? [] : [[key, text] as const];
    }),
  );
}

/** The emitted native patches, not the separate replayed prompt view. */
export function memoryPatches(entries: readonly EntryRecord[], after: number) {
  return entries.flatMap((entry) => {
    if (entry.id <= after || entry.kind !== "pi.system") return [];
    const message = entry.model?.[0];
    if (message?.role !== "system") return [];
    const patch = Object.fromEntries(
      Object.values(memorySections).flatMap((key) => {
        const value = message.sections?.[key];
        return value === undefined ? [] : [[key, value] as const];
      }),
    );
    return Object.keys(patch).length ? [patch] : [];
  });
}

export function memoryText(h: TestHarness) {
  return Object.values(shownMemory(h)).join("\n\n") || undefined;
}

export function untagMemory(h: TestHarness, part: keyof typeof memorySections) {
  const key = memorySections[part];
  return h
    .sections()
    .get(key)!
    .slice(`<${key}>\n`.length, `\n</${key}>`.length * -1);
}
