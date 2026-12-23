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

export const messages = memory.messages({
  en: {
    title: "Project memory",
    use: "Read project memory",
    consent: "Allow access to all local pi-context projects",
    note: "Sessions here and below that inherit this setting can search and attach any local project. Each session selects its own project. Anyone who can read a session may see its results. Detaching does not revoke access.",
    missing: "Confirm read access to continue.",
  },
  de: {
    title: "Projektgedächtnis",
    use: "Projektspeicher lesen",
    consent: "Lesezugriff auf alle lokalen pi-context-Projekte erlauben",
    note: "Sitzungen hier und darunter, die diese Einstellung erben, können alle lokalen Projekte durchsuchen und jeweils eines auswählen. Wer die Sitzung lesen kann, sieht auch die Ergebnisse. Trennen entzieht den Zugriff nicht.",
    missing: "Lesezugriff bestätigen, um fortzufahren.",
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
export const Document = obj({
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
export const Memory = memory.thing("memory", {
  version: 1,
  override: true,
  make: { atLeast: admin, for: "people" },
  input: obj({ allowLocalReads: lit(true) }),
  state: {},
  methods: {
    project: method(Project, Projects),
    revision: method(obj({ project: id }), Summary),
    document: method(obj({ project: id, input: Document }), Page),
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
