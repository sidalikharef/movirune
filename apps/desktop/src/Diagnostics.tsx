import React, { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Details } from "@movirune/ui";
import { capabilities } from "@movirune/player";

export { Library } from "./Library";

export function Diagnostics() {
  const [system, setSystem] = useState<Record<string, string>>({
    Runtime: "Browser preview",
  });
  useEffect(() => {
    if (isTauri())
      invoke<{ version: string; os: string; arch: string }>("diagnostics")
        .then(({ version, os, arch }) =>
          setSystem({
            Version: version,
            "Operating system": os,
            Architecture: arch,
          }),
        )
        .catch(() => setSystem({ Runtime: "Diagnostics unavailable" }));
  }, []);
  return (
    <>
      <Details
        values={{ ...system, ...capabilities(document.createElement("video")) }}
      />
      <p>WebView codec hints only. Linux Library reports the active mpv backend.</p>
    </>
  );
}
