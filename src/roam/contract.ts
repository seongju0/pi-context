import {
  Session as WorkerAddress,
  SessionId,
  whileFollowed,
  admin,
  arr,
  bool,
  participant,
  int,
  lit,
  method,
  nul,
  obj,
  oneOf,
  opt,
  str,
  union,
} from "@earendil-works/pi-roam/v1";
import { memory } from "../../plugin.ts";
import { projectTextLimits } from "../core/projects/limits.ts";

export const messages = memory.messages({
  en: {
    title: "Project memory",
    use: "Read project memory",
    maintenance: "Use project memory",
    upgrade: "Confirm project memory access",
    enabled: "Reading, editing Briefs and topics, and creating projects are enabled.",
    readOnly: "This setting is read-only until an admin confirms access where it was added.",
    maintenanceOnly:
      "Reading and editing remain enabled. An admin must confirm access where this setting was added to allow project creation.",
    consent: "Allow project reads, Brief and topic edits, and project creation",
    note: "This grants agents in sessions here and below access to all local pi-context projects and lets them create projects in the shared Pi CLI store. Session readers may see results. Detaching does not revoke access.",
    missing: "Confirm project memory access to continue.",
    contextLabel: "Context:",
    noneAttached: "None attached",
  },
  de: {
    title: "Projektgedächtnis",
    use: "Projektspeicher lesen",
    maintenance: "Projektspeicher nutzen",
    upgrade: "Zugriff auf den Projektspeicher bestätigen",
    enabled:
      "Lesen, Bearbeiten von Übersichten und Themen sowie Anlegen von Projekten sind erlaubt.",
    readOnly: "Nur Lesezugriff, bis ein Administrator den Zugriff am ursprünglichen Ort bestätigt.",
    maintenanceOnly:
      "Lesen und Bearbeiten bleiben erlaubt. Um Projekte anzulegen, muss ein Administrator den Zugriff am ursprünglichen Ort bestätigen.",
    consent: "Projekte lesen, Übersichten und Themen bearbeiten und Projekte anlegen",
    note: "Agenten in Sitzungen hier und darunter erhalten Zugriff auf alle lokalen pi-context-Projekte und dürfen Projekte im gemeinsamen Speicher von Pi CLI anlegen. Wer die Sitzung lesen kann, kann Ergebnisse sehen. Trennen entzieht den Zugriff nicht.",
    missing: "Zugriff auf den Projektspeicher bestätigen, um fortzufahren.",
    contextLabel: "Kontext:",
    noneAttached: "Kein Projekt verknüpft",
  },
});
const id = str({ min: 36, max: 36 });
const query = str({ min: 1, max: 500 });
const cursor = opt(str({ min: 1, max: 10000 }));
const next_cursor = union([str(), nul()]);
export const Project = obj({ query, cursor });
export const Projects = obj({
  items: arr(obj({ id, title: str(), status: str(), outcome: str(), revision: int() })),
  next_cursor,
});
export const Session = obj({ action: oneOf("status", "attach", "refresh", "detach"), id: opt(id) });
export const Status = obj({
  selected: union([id, nul()]),
  generation: int(),
  revision: opt(int()),
});
export const Characters = obj({
  id,
  version: opt(str({ min: 1, max: 256 })),
  offset: opt(int({ min: 0 })),
  limit: opt(int({ min: 1, max: 12000 })),
});
export const Page = obj({
  id,
  artifact_id: id,
  version: str(),
  role: str(),
  format: str(),
  read_only: bool(),
  body: str(),
  offset: int(),
  next_offset: union([int(), nul()]),
  total_chars: int(),
  complete: bool(),
});
export const Search = obj({ query, cursor, limit: opt(int({ min: 1, max: 20 })) });
export const Matches = obj({
  results: arr(
    obj({
      owner_id: id,
      source_kind: str(),
      excerpt: str(),
      artifact_id: opt(id),
      version: opt(str()),
      offset: opt(int()),
    }),
  ),
  next_cursor,
});
const Summary = obj({ title: str(), revision: int() });
const Target = obj({ setting: str(), generation: int() });
export const PanelState = obj({ setting: str(), project: union([id, nul()]), generation: int() });
export const Panel = memory.remote("panel", {
  version: 1,
  params: { session: SessionId },
  hostAddress: ({ session }) => WorkerAddress({ session }),
  admission: obj({}),
  state: { setting: whileFollowed(union([str(), nul()])), attachment: whileFollowed(PanelState) },
  methods: {
    inspect: method(Target, str()),
  },
  ticks: { configure: { gives: ["setting", "attachment", "inspect"] } },
});
export const MemoryV1 = memory.thing("memory", {
  version: 1,
  override: true,
  make: { atLeast: admin, for: "people" },
  input: obj({ allowLocalReads: lit(true) }),
  state: {},
  methods: {
    project: method(Project, Projects),
    revision: method(obj({ project: id }), Summary),
    document: method(obj({ project: id, input: Characters }), Page),
    search: method(obj({ project: id, input: Search }), Matches),
    prompt: method(obj({ project: id }), str()),
  },
  ticks: {
    use: {
      label: messages.message("use"),
      for: "agents",
      gives: ["project", "revision", "document", "search", "prompt"],
      atLeast: participant,
    },
  },
});

const line = int({ min: 1 });
export const Lines = obj({
  id,
  version: str({ min: 1, max: 256 }),
  start_line: line,
  end_line: line,
});
export const LinePage = obj({
  id,
  artifact_id: id,
  version: str(),
  role: str(),
  format: str(),
  read_only: bool(),
  body: str(),
  start_line: line,
  end_line: line,
  next_line: union([line, nul()]),
  total_lines: line,
});
const target = { project: id, revision: int({ min: 1 }) };
export const Maintenance = union([
  obj({
    ...target,
    action: lit("save"),
    artifact_id: opt(id),
    expected_version: opt(str()),
    title: opt(str()),
    kind: opt(oneOf("design", "research")),
    description: opt(str()),
    lifecycle: opt(oneOf("current", "reference", "superseded")),
    required: opt(bool()),
    body: opt(str({ max: 100000 })),
    body_edits: opt(arr(obj({ start: str(), end: opt(str()), new_text: str({ max: 100000 }) }))),
  }),
  obj({
    ...target,
    action: lit("set_context_state"),
    reason: str(),
    hide: opt(arr(id)),
    restore: opt(arr(id)),
    retire: opt(arr(id)),
  }),
]);
export const Receipt = obj({
  saved: bool(),
  revision: int(),
  artifact_id: opt(id),
  version: opt(str()),
  status: opt(str()),
  context_refreshed: opt(bool()),
});
const Consent = obj({ allowMaintenance: lit(true) });
export const MemoryV2 = MemoryV1.evolve(
  (e) =>
    e
      .addState("approved", bool())
      .addMethod("confirm", Consent, nul())
      .addMethod("lines", obj({ project: id, input: Lines }), LinePage)
      .addMethod("maintain", Maintenance, Receipt)
      .changeTick("use", {
        label: messages.message("maintenance"),
        gives: [
          "project",
          "revision",
          "document",
          "search",
          "prompt",
          "approved",
          "lines",
          "maintain",
        ],
      })
      .addTick("upgrade", { label: messages.message("upgrade"), gives: ["approved", "confirm"] }),
  { input: Consent, for: { upgrade: "people" }, atLeast: { upgrade: admin } },
);

const pin = { artifact_id: id, expected_version: str({ min: 1, max: 256 }) };
export const Distill = union([
  obj({ action: lit("inspect") }),
  obj({
    action: lit("preview"),
    ...target,
    changes: arr(
      union([
        obj({ action: lit("replace_brief"), ...pin, body: str({ min: 1, max: 100000 }) }),
        obj({
          action: lit("shorten_description"),
          ...pin,
          description: str({ min: 1, max: 1000 }),
        }),
        obj({ action: lit("on_demand"), ...pin }),
      ]),
      { min: 1, max: 12 },
    ),
  }),
]);
const Footprint = obj({
  orientation_chars: int(),
  review_cue_chars: int(),
  total_chars: int(),
  brief_body_chars: int(),
  document_index_chars: int(),
  direct_source_brief_body_chars: int(),
});
export const DistillResult = union([
  obj({
    action: lit("inspect"),
    ...target,
    title: str(),
    footprint: Footprint,
    brief: obj(pin),
    optional_topics: arr(obj({ ...pin, title: str(), index_chars: int() })),
    optional_topic_count: int(),
    protected_index_entries: obj({ required_owner: int(), external: int(), archive: int() }),
  }),
  obj({
    action: lit("preview"),
    ...target,
    before: Footprint,
    after: Footprint,
    savings_chars: int(),
    estimate_limits: str(),
  }),
]);

const MemoryV3 = MemoryV2.evolve((e) =>
  e.addMethod("distill", obj({ project: id, input: Distill }), DistillResult).changeTick("use", {
    gives: [
      "project",
      "revision",
      "document",
      "search",
      "prompt",
      "approved",
      "lines",
      "maintain",
      "distill",
    ],
  }),
);

const PromptSections = union([
  obj({ identity: str(), brief: str(), catalog: str() }),
  obj({ warning: str() }),
]);
export const MemoryV4 = MemoryV3.evolve((e) =>
  e.addMethod("promptSections", obj({ project: id }), PromptSections).changeTick("use", {
    gives: [
      "project",
      "revision",
      "document",
      "search",
      "prompt",
      "approved",
      "lines",
      "maintain",
      "distill",
      "promptSections",
    ],
  }),
);

export const CreateProject = obj({
  title: str({ min: 1, max: projectTextLimits.title }),
  outcome: str({ min: 1, max: projectTextLimits.outcome }),
});
export const CreateReceipt = obj({ saved: lit(true), id, revision: int({ min: 1 }) });
const CombinedConsent = obj({ allowMaintenanceAndCreation: lit(true) });
export const Memory = MemoryV4.evolve(
  (e) =>
    e
      .addState("creationApproved", bool())
      .addMethod("confirmMaintenanceAndCreation", CombinedConsent, nul())
      .addMethod("createProject", CreateProject, CreateReceipt)
      .changeTick("upgrade", {
        gives: ["approved", "confirm", "creationApproved", "confirmMaintenanceAndCreation"],
      })
      .changeTick("use", {
        gives: [
          "project",
          "revision",
          "document",
          "search",
          "prompt",
          "approved",
          "lines",
          "maintain",
          "distill",
          "promptSections",
          "creationApproved",
          "createProject",
        ],
      }),
  { input: CombinedConsent },
);

export const Document = union([Characters, Lines]);
export const DocumentResult = union([Page, LinePage]);
