const locator = "Embargo release review gate";
const exception = "Embargoed reports stay manual even if the general pause is lifted.";
const decision = [
  `${locator}: Automatic publication is paused; the pilot approval no longer applies.`,
  "Offline batching hid review dependencies, so the new direction is serial, not a return to unattended release.",
  exception,
  "Reopen only if independent review can be enforced and the user gives fresh approval. Review enforcement is unverified.",
  "Use amber labels for embargo review. Open question: who reviews embargo release?",
].join(" ");
const historical = "Superseded pilot: approved automatic publication of public reports.";
const history = Array.from(
  { length: 480 },
  (_, i) =>
    `- Offline trial ${i + 1}: Exported a synthetic draft locally and compared its layout against the template.`,
).join("\n");

// This decision is beyond the first page; its qualifications extend past the search excerpt.
export const latePublication = {
  locator,
  exception,
  decision,
  historical,
  body: `${historical}\n\n${history}\n\n${decision}\n`,
  limit: 600,
};
