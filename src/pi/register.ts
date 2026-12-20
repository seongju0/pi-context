import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { configuredRoot } from "../core/projects/storage.ts";
import { registerLifecycle } from "./lifecycle.ts";
import { registerTools } from "./tools.ts";
import { registerContextCommand } from "./command.ts";

export function registerContext(pi: ExtensionAPI) {
  const root = configuredRoot();
  const session = registerLifecycle(pi, root);
  registerTools(pi, root, session);
  registerContextCommand(pi, root, session);
}
