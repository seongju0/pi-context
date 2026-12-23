import { useState, useEffect } from "react";
import type { Static, SessionId } from "@earendil-works/pi-roam/v1";
import { type Access, useHeld, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages, Panel, type PanelState } from "./contract.ts";

export function Indicator({ where }: ComposerButtonProps) {
  if (!where.session || !where.conversation) return null;
  return (
    <SessionIndicator
      key={where.session}
      session={where.session}
      conversation={where.conversation}
    />
  );
}
function SessionIndicator({ session, conversation }: { session: SessionId; conversation: string }) {
  const agent = useSessionAgent(session, ["main"]);
  const hold = useHeld(Panel, { session }, ["setting"]);
  if (
    agent.kind !== "ready" ||
    agent.held.data.main !== conversation ||
    hold.kind !== "ready" ||
    !hold.held.data.setting ||
    !hold.held.can.configure
  )
    return null;
  return <Selection session={session} setting={hold.held.data.setting} />;
}
function Selection({ session, setting }: { session: SessionId; setting: string }) {
  const hold = useHeld(Panel, { session }, ["attachment"]);
  if (
    hold.kind !== "ready" ||
    !hold.held.can.configure ||
    hold.held.data.attachment.setting !== setting
  )
    return null;
  const state = hold.held.data.attachment;
  return (
    <ProjectLabel
      key={`${setting}:${state.generation}`}
      state={state}
      api={hold.held.can.configure}
    />
  );
}
function ProjectLabel({
  api,
  state,
}: {
  api: Access<typeof Panel, "configure">;
  state: Static<typeof PanelState>;
}) {
  const { t } = useMessages(messages);
  const { setting, generation, project } = state;
  const [title, setTitle] = useState<string>();
  const { overlap } = useAction(api);
  useEffect(() => {
    if (!project) return;
    let current = true;
    void overlap((ctx) => api.inspect({ setting, generation }, ctx)).then((result) => {
      if (current && result.kind === "done") setTitle(result.value);
    });
    return () => {
      current = false;
    };
  }, [api, overlap, setting, generation, project]);
  const label = project ? title || project.slice(0, 8) : t("noneAttached");
  return (
    <div
      role="status"
      title={label}
      style={{
        flex: "1 1 auto",
        minWidth: 0,
        font: "var(--semantic-typography-ui-secondary, inherit)",
        color: "var(--semantic-color-text-secondary, inherit)",
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
      }}
    >
      {t("contextLabel")} <bdi>{label}</bdi>
    </div>
  );
}
