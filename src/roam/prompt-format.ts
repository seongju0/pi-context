import { snapshotEvidence } from "../core/projects/brief.ts";
import type { OrientationPresentation } from "../core/projects/orientation-presentation.ts";

// Worker guidance is separate from the rendered orientation measured by distill.
export const decisionRecoveryPreamble = {
  open: "<decision-recovery>\n",
  close: "\n</decision-recovery>\n\n",
} as const;

export const memorySections = {
  identity: "project-memory",
  brief: "project-memory-brief",
  catalog: "project-memory-catalog",
} as const;

export const memorySectionOpenings = {
  identity: `# Context brief\n\n${snapshotEvidence}\n\n## Owner\n\n`,
  brief: `## Project Brief\n\n${snapshotEvidence}\n\n`,
  catalog: `## Project catalog\n\n${snapshotEvidence}\n\n`,
};

export const splitMemoryNotice =
  "Project memory for this selection is split into a Project Brief and Project catalog. Use only sections for the current selection.";

export const roamSections: NonNullable<OrientationPresentation["sections"]> = ({
  owner,
  ownerContext,
  selectedBrief,
  catalog,
}) => [
  `${memorySectionOpenings.identity}${owner}\n\n${splitMemoryNotice}`,
  `${memorySectionOpenings.brief}${owner}\n\n${selectedBrief}`,
  `${memorySectionOpenings.catalog}${owner}\n\n${ownerContext}\n\n${catalog}`,
];
