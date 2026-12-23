import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { Indicator } from "./src/roam/indicator.tsx";
import { useState } from "react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
  CheckRow,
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
function EnableMemory({ blocked, onState }: MakeProps<{ allowLocalReads: true }>) {
  const { t } = useMessages(messages);
  const [enabled, setEnabled] = useState(false);
  const missing = t("missing");
  useMakeState(
    onState,
    () =>
      enabled
        ? { kind: "ready", input: { allowLocalReads: true as const } }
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

export default defineFacet((_host, self) => {
  composerPart(self, {
    slot: "below",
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
  });
  self.contribute(Translations, messages.translations);
});
