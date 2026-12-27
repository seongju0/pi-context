import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { Indicator } from "./src/roam/indicator.tsx";
import { useState } from "react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
  CheckRow,
  type ThingSettingsProps,
  useAction,
  useWatch,
  ErrorLine,
  HistoryIcon,
  type MakeProps,
  RowList,
  RowNote,
  thingPage,
  useMakeState,
  useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { Memory, messages } from "./contract.ts";

// Never prefill consent: a copied or retried form must ask again.
function EnableMemory({ blocked, onState }: MakeProps<{ allowMaintenanceAndCreation: true }>) {
  const { t } = useMessages(messages);
  const [enabled, setEnabled] = useState(false);
  const missing = t("missing");
  useMakeState(
    onState,
    () =>
      enabled
        ? { kind: "ready", input: { allowMaintenanceAndCreation: true as const } }
        : { kind: "missing", line: missing },
    [enabled, missing],
  );
  return (
    <>
      <RowNote>{t("note")}</RowNote>
      <RowList>
        <CheckRow checked={enabled} disabled={blocked} onChange={setEnabled} label={t("consent")} />
      </RowList>
    </>
  );
}

function MemorySettings({ held, readOnly }: ThingSettingsProps<typeof Memory>) {
  const { t } = useMessages(messages);
  const upgrade = held.can.upgrade;
  const approved = useWatch(upgrade?.approved);
  const creationApproved = useWatch(upgrade?.creationApproved);
  const action = useAction(held);
  if (approved === undefined || creationApproved === undefined) return null;
  if (creationApproved) return <RowNote>{t("enabled")}</RowNote>;
  return (
    <>
      <RowNote>{t(approved ? "maintenanceOnly" : "readOnly")}</RowNote>
      {!readOnly && upgrade && (
        <>
          <RowNote>{t("note")}</RowNote>
          <RowList>
            <CheckRow
              label={t("consent")}
              checked={false}
              disabled={action.pending}
              onChange={(on) => {
                if (on)
                  void action.run((ctx) =>
                    upgrade.confirmMaintenanceAndCreation(
                      { allowMaintenanceAndCreation: true },
                      ctx,
                    ),
                  );
              }}
            />
          </RowList>
        </>
      )}
      {action.error && <ErrorLine text={action.error} />}
    </>
  );
}
export default defineFacet((_host, self) => {
  composerPart(self, {
    slot: "controls",
    part: "seongju.pi-context.indicator",
    component: Indicator,
  });
  thingPage(self, Memory, {
    title: messages.message("title"),
    icon: HistoryIcon,
    configuration: true,
    views: [],
    face: { share: false, manage: ["delete"] },
    make: { component: EnableMemory },
    settings: { component: MemorySettings },
  });
  self.contribute(Translations, messages.translations);
});
